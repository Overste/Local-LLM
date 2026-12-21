// An MCP server over HTTP, so that an online LLM on this computer can hand a question about a
// project to the explore agent and the local model. The client does not start this server, the
// user does: the Claude desktop app, for one, gives the programs it starts their own copy of
// %APPDATA% and %LOCALAPPDATA%, which Docker does not see.

import { statSync } from "node:fs";
import { loadConfig } from "../config.ts";
import type { HarnessConfig } from "../config.ts";
import { TOOL_NAME, TOOL_VERSION } from "../constants.ts";
import { containerProjectsDir, runComposeCaptured } from "../docker.ts";
import { pathFor } from "../host.ts";
import type { HostInfo } from "../host.ts";
import { setOllamaKeepAlive } from "../model-server.ts";
import { formatError, HarnessError, info } from "../output.ts";
import { explorePrompt, listProjectFiles } from "../explore-prompt.ts";
import { parseRunAnswer, parseRunStats } from "../verify-events.ts";
import type { RunAnswer, RunStats } from "../verify-events.ts";
import type { CommandResult } from "../process-runner.ts";
import { REQUIRE_HARNESS, runInContainer } from "./opencode.ts";

const LISTEN_ADDRESS = "127.0.0.1";
const PORT = 8765;
const ENDPOINT_PATH = "/mcp";
const SERVER_URL = `http://${LISTEN_ADDRESS}:${PORT}${ENDPOINT_PATH}`;

// A web page whose DNS name points at 127.0.0.1 sends its own name as Host.
const ALLOWED_HOST_HEADERS = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];

// The longest that one question may take in the container. The client timeout in the start
// text leaves room to start the container.
const QUESTION_TIME_LIMIT_SECONDS = 240;
const CLIENT_TIMEOUT_MS = 300000;
// The exit status of "timeout" when it stopped the command.
const TIMEOUT_EXIT_STATUS = 124;
// A question is asked again only when the first try ended this soon, so that both stay well within
// the client timeout.
const ASK_AGAIN_WITHIN_SECONDS = 60;

// Ollama's keep_alive values: keep the model loaded until another request changes it, or unload it now.
// Loading a 20B model takes about a minute, which a question would otherwise lose after each pause.
const KEEP_ALIVE_FOREVER = -1;
const KEEP_ALIVE_UNLOAD = 0;

// The MCP versions this server answers to, newest first. It uses nothing that differs between them.
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

const EXPLORE_TOOL = "explore_code";

// JSON-RPC error codes.
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

const LOGGED_QUESTION_CHARACTERS = 100;
// Hints are a few names or terms. A long text would cost a small model context and attention.
const MAXIMUM_HINTS_CHARACTERS = 500;
const STDERR_TAIL_CHARACTERS = 500;

// The key in a tool result's _meta under which bin/eval-explore.sh finds how the question went.
// A client passes _meta by, so the online LLM does not spend tokens on it.
const RUN_META_KEY = "local-llm/run";

interface ToolResult {
    content: { type: "text"; text: string }[];
    isError: boolean;
    _meta?: Record<string, unknown>;
}

interface JsonRpcError {
    code: number;
    message: string;
}

type RequestOutcome = { result: unknown } | { error: JsonRpcError };

// The GPU answers one question at a time, so a question waits until the one before it is done.
let questionQueue: Promise<unknown> = Promise.resolve();

function runQueued<Result>(task: () => Promise<Result>): Promise<Result> {
    const result = questionQueue.then(task);
    // The next question waits for this one, also when it fails. The caller gets the failure from result.
    questionQueue = result.catch(() => undefined);
    return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Set at Ctrl-C. A question that ends after it must not load the model again.
let stopping = false;

// OpenCode's requests set Ollama's default keep_alive of 5 minutes again, so this runs after each
// question. A failure costs only speed, so it is reported and the answer still goes out.
async function keepModelLoaded(config: HarnessConfig): Promise<void> {
    if (stopping || config.model.serverKind !== "ollama") {
        return;
    }
    try {
        await setOllamaKeepAlive(config, KEEP_ALIVE_FOREVER);
    } catch (error) {
        if (error instanceof HarnessError) {
            info(`could not keep the model loaded: ${error.what}`);
            return;
        }
        throw error;
    }
}

async function unloadModel(config: HarnessConfig): Promise<void> {
    if (config.model.serverKind !== "ollama") {
        return;
    }
    try {
        await setOllamaKeepAlive(config, KEEP_ALIVE_UNLOAD);
        info(`unloaded the model ${config.model.name}`);
    } catch (error) {
        if (error instanceof HarnessError) {
            info(`could not unload the model: ${error.what}`);
            return;
        }
        throw error;
    }
}

function exploreToolDefinition(projectsDir: string): Record<string, unknown> {
    const description = [
        "Asks a local model on this computer to explore a project's code and answer one question about it.",
        "It runs a read-only agent that searches and reads the files itself, so the files it reads do not enter your context.",
        "Use it for questions that need many files: where something is defined or called, how a feature works across classes,",
        "which config value a piece of code uses.",
        "Ask about one thing per call: a question that asks several things at once can take more than 4 minutes, and then fails.",
        "Split a wide question into several calls, such as which classes handle an upload, and then where the upload is stored.",
        "Ask for file paths and line numbers.",
        "A question takes 1 to 4 minutes, and the model answers one question at a time.",
        "The answer can be wrong or incomplete: read the files it names before you rely on them.",
        "When it returns an error, find the answer yourself.",
        `The project must be inside ${projectsDir}.`,
    ].join(" ");
    return {
        name: EXPLORE_TOOL,
        description,
        inputSchema: {
            type: "object",
            properties: {
                project: { type: "string", description: `The absolute path of the project folder, inside ${projectsDir}.` },
                question: { type: "string", description: "One specific question about the project's code, about one thing." },
                hints: {
                    type: "string",
                    description:
                        `Optional, at most ${MAXIMUM_HINTS_CHARACTERS} characters: what you already know that helps the search, such as a file, class, method or search term. ` +
                        "Only facts you saw, no guesses: the local model starts its search there.",
                },
            },
            required: ["project", "question"],
            additionalProperties: false,
        },
    };
}

function toolText(text: string, isError: boolean): ToolResult {
    return { content: [{ type: "text", text }], isError };
}

// Without --title, OpenCode first asks the model to name the session. A local model server answers
// one request at a time, so the question waited for that name: about 6 s with gemma4:e4b.
function questionCommand(prompt: string): string[] {
    return [
        REQUIRE_HARNESS,
        "timeout",
        String(QUESTION_TIME_LIMIT_SECONDS),
        "opencode",
        "run",
        "--agent",
        "explore",
        "--format",
        "json",
        "--archived",
        "--title",
        EXPLORE_TOOL,
        prompt,
    ];
}

// The agent names files relative to the project, or by their path in the container.
function pathNote(project: string, projectsDir: string, host: HostInfo): string {
    const containerRoot = containerProjectsDir(projectsDir, host);
    let note = `(${TOOL_NAME}: paths in this answer are relative to ${project}.`;
    if (containerRoot !== projectsDir) {
        note += ` A path that starts with ${containerRoot}/ is in ${projectsDir}.`;
    }
    return `${note})`;
}

// Says what the model did, so that an empty reply can be told apart from a run that never reached it.
export function noAnswerProblem(run: CommandResult, stats: RunStats): string {
    if (stats.steps === 0) {
        return `the local model gave no answer: OpenCode got no reply from it and exited with status ${run.status}: ${run.stderr.trim().slice(-STDERR_TAIL_CHARACTERS)}`;
    }
    let lastTurn = "";
    if (stats.lastFinishReason !== "") {
        lastTurn = `, the last ended with "${stats.lastFinishReason}"`;
    }
    return `the local model wrote no answer text in ${stats.steps} turn(s) with ${stats.toolCalls} tool call(s) and ${stats.outputTokens} output tokens${lastTurn}`;
}

// A small model sometimes thinks, and then stops without an answer and without a tool call. Asked
// again, it usually answers: with gemma4:e4b this happened in 6 of 45 questions of the eval.
// A run that searched and still wrote nothing is not asked again, as it would take as long again.
export function stoppedWithoutTrying(runStatus: number, answer: RunAnswer, stats: RunStats): boolean {
    if (runStatus === TIMEOUT_EXIT_STATUS) {
        return false;
    }
    if (answer.text !== null || answer.error !== null) {
        return false;
    }
    return stats.steps > 0 && stats.toolCalls === 0;
}

interface QuestionRun {
    run: CommandResult;
    answer: RunAnswer;
    stats: RunStats;
}

async function runQuestion(host: HostInfo, project: string, prompt: string): Promise<QuestionRun> {
    const run = await runInContainer(host, questionCommand(prompt), false, project, runComposeCaptured);
    return { run, answer: parseRunAnswer(run.stdout), stats: parseRunStats(run.stdout) };
}

async function askExplore(
    host: HostInfo,
    project: string,
    question: string,
    hints: string | null,
    projectsDir: string,
): Promise<ToolResult> {
    info(`question for ${project}: ${question.slice(0, LOGGED_QUESTION_CHARACTERS)}`);
    if (hints !== null) {
        info(`hints: ${hints.slice(0, LOGGED_QUESTION_CHARACTERS)}`);
    }
    const startedAt = Date.now();
    const prompt = explorePrompt(question, listProjectFiles(project), hints);
    let attempts = 1;
    let questionRun = await runQuestion(host, project, prompt);
    const firstTrySeconds = (Date.now() - startedAt) / 1000;
    const firstTryWasShort = firstTrySeconds < ASK_AGAIN_WITHIN_SECONDS;
    if (firstTryWasShort && stoppedWithoutTrying(questionRun.run.status, questionRun.answer, questionRun.stats)) {
        info("the model stopped without an answer and without searching; asking once more");
        attempts = 2;
        questionRun = await runQuestion(host, project, prompt);
    }
    const { run, answer, stats } = questionRun;
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    const runMeta = { [RUN_META_KEY]: { seconds, attempts, ...stats } };

    let problem: string | null = null;
    if (run.status === TIMEOUT_EXIT_STATUS) {
        problem = `the local model did not finish within ${QUESTION_TIME_LIMIT_SECONDS} seconds`;
    } else if (answer.error !== null) {
        problem = `the local model stopped with an error: ${answer.error}`;
    } else if (answer.text === null) {
        problem = noAnswerProblem(run, stats);
    }
    if (problem !== null || answer.text === null) {
        info(`no answer after ${seconds} s: ${problem}`);
        return { ...toolText(`No answer: ${problem}. Find the answer yourself.`, true), _meta: runMeta };
    }

    info(`answered in ${seconds} s`);
    return { ...toolText(`${answer.text}\n\n${pathNote(project, projectsDir, host)}`, false), _meta: runMeta };
}

// Returns what is wrong with the arguments of a tool call, or null.
export function argumentProblem(args: Record<string, unknown>, host: HostInfo, projectsDir: string): string | null {
    const project = args.project;
    if (typeof project !== "string" || !pathFor(host).isAbsolute(project)) {
        return `project must be the absolute path of a project folder, inside ${projectsDir}`;
    }
    const projectStats = statSync(project, { throwIfNoEntry: false });
    if (projectStats === undefined || !projectStats.isDirectory()) {
        return `there is no folder at ${project}`;
    }
    const question = args.question;
    if (typeof question !== "string" || question.trim() === "") {
        return "question must be a text that is not empty";
    }
    // OpenCode would read it as an option, such as --auto.
    if (question.trim().startsWith("-")) {
        return "question must not start with -";
    }
    const hints = args.hints;
    if (hints !== undefined && typeof hints !== "string") {
        return "hints must be a text";
    }
    if (typeof hints === "string" && hints.length > MAXIMUM_HINTS_CHARACTERS) {
        return `hints must be at most ${MAXIMUM_HINTS_CHARACTERS} characters`;
    }
    return null;
}

// The hints of a tool call whose arguments passed argumentProblem, or null for none.
export function hintsOf(args: Record<string, unknown>): string | null {
    if (typeof args.hints !== "string") {
        return null;
    }
    const hints = args.hints.trim();
    if (hints === "") {
        return null;
    }
    return hints;
}

async function callTool(params: unknown, host: HostInfo, config: HarnessConfig): Promise<RequestOutcome> {
    const projectsDir = config.projectsDir;
    if (!isRecord(params) || params.name !== EXPLORE_TOOL) {
        return { error: { code: INVALID_PARAMS, message: `unknown tool; this server has only ${EXPLORE_TOOL}` } };
    }
    const args = isRecord(params.arguments) ? params.arguments : {};
    const problem = argumentProblem(args, host, projectsDir);
    if (problem !== null) {
        return { result: toolText(problem, true) };
    }
    const project = String(args.project);
    const question = String(args.question).trim();
    const hints = hintsOf(args);
    try {
        const result = await runQueued(async () => {
            const toolResult = await askExplore(host, project, question, hints, projectsDir);
            await keepModelLoaded(config);
            return toolResult;
        });
        return { result };
    } catch (error) {
        // Docker is not running, the project is outside the projects folder, and the like.
        if (error instanceof HarnessError) {
            info(`no answer: ${error.what}`);
            return { result: toolText(`${TOOL_NAME} could not ask the local model.\n${formatError(error)}`, true) };
        }
        throw error;
    }
}

async function handleRequest(method: string, params: unknown, host: HostInfo, config: HarnessConfig): Promise<RequestOutcome> {
    if (method === "initialize") {
        let protocolVersion = PROTOCOL_VERSIONS[0];
        if (isRecord(params) && typeof params.protocolVersion === "string" && PROTOCOL_VERSIONS.includes(params.protocolVersion)) {
            protocolVersion = params.protocolVersion;
        }
        return {
            result: {
                protocolVersion,
                capabilities: { tools: {} },
                serverInfo: { name: TOOL_NAME, version: TOOL_VERSION },
            },
        };
    }
    if (method === "ping") {
        return { result: {} };
    }
    if (method === "tools/list") {
        return { result: { tools: [exploreToolDefinition(config.projectsDir)] } };
    }
    if (method === "tools/call") {
        return callTool(params, host, config);
    }
    return { error: { code: METHOD_NOT_FOUND, message: `unknown method ${method}` } };
}

function jsonResponse(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function errorReply(id: string | number | null, code: number, message: string): unknown {
    return { jsonrpc: "2.0", id, error: { code, message } };
}

// MCP's "streamable HTTP": each message is one POST. This server answers each request with JSON
// and never opens an event stream.
async function handleHttp(request: Request, host: HostInfo, config: HarnessConfig): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== ENDPOINT_PATH) {
        return new Response("not found\n", { status: 404 });
    }
    // A browser sends Origin. A client on this computer does not.
    if (request.headers.get("origin") !== null) {
        return new Response("requests from web pages are refused\n", { status: 403 });
    }
    if (!ALLOWED_HOST_HEADERS.includes(request.headers.get("host") ?? "")) {
        return new Response(`only ${ALLOWED_HOST_HEADERS.join(" and ")} are allowed as Host\n`, { status: 403 });
    }
    if (request.method !== "POST") {
        return new Response("only POST\n", { status: 405, headers: { Allow: "POST" } });
    }

    let message: unknown;
    try {
        message = await request.json();
    } catch {
        return jsonResponse(400, errorReply(null, PARSE_ERROR, "the body is not JSON"));
    }
    if (!isRecord(message)) {
        return jsonResponse(400, errorReply(null, INVALID_REQUEST, "send one JSON-RPC message per POST; batches are not supported"));
    }
    // A notification, or a response from the client, gets no answer.
    if (typeof message.method !== "string" || !("id" in message)) {
        return new Response(null, { status: 202 });
    }
    const id = message.id;
    if (typeof id !== "string" && typeof id !== "number") {
        return jsonResponse(400, errorReply(null, INVALID_REQUEST, "the id must be a string or a number"));
    }

    try {
        const outcome = await handleRequest(message.method, message.params, host, config);
        return jsonResponse(200, { jsonrpc: "2.0", id, ...outcome });
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        process.stderr.write(`${TOOL_NAME} mcp: ${message.method} failed: ${detail}\n`);
        return jsonResponse(200, errorReply(id, INTERNAL_ERROR, `${message.method} failed: ${detail}`));
    }
}

function startServer(host: HostInfo, config: HarnessConfig): ReturnType<typeof Bun.serve> {
    try {
        return Bun.serve({
            hostname: LISTEN_ADDRESS,
            port: PORT,
            // A question takes minutes. Bun closes a connection that is quiet for 10 seconds by default.
            idleTimeout: 0,
            fetch: (request) => handleHttp(request, host, config),
        });
    } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "EADDRINUSE") {
            throw new HarnessError(`port ${PORT} on ${LISTEN_ADDRESS} is in use`, `stop the other ${TOOL_NAME} mcp, or the program that uses the port`);
        }
        throw error;
    }
}

function startText(): string {
    const entry = JSON.stringify({ type: "http", url: SERVER_URL, timeout: CLIENT_TIMEOUT_MS });
    return [
        "",
        "Claude Code, for all your projects:",
        `  claude mcp add-json --scope user ${TOOL_NAME} '${entry}'`,
        "",
        "The entry for another client's config, under its MCP servers:",
        `  "${TOOL_NAME}": ${entry}`,
        `Let a tool call take ${CLIENT_TIMEOUT_MS / 60000} minutes: many clients stop it after one minute.`,
        "",
    ].join("\n");
}

export async function runMcp(host: HostInfo): Promise<number> {
    const config = loadConfig(host);
    const server = startServer(host, config);
    info(`MCP server at ${SERVER_URL}, for the projects in ${config.projectsDir}`);
    info("the answers of the local model go to the online LLM that asks; stop with Ctrl-C");
    process.stdout.write(`${startText()}\n`);

    // Listens before the model loads, so that Ctrl-C during the load still unloads it afterwards.
    const stopRequested = new Promise<void>((resolve) => {
        process.once("SIGINT", () => {
            stopping = true;
            resolve();
        });
    });

    if (config.model.serverKind === "ollama") {
        info(`loading the model ${config.model.name}; it stays loaded until Ctrl-C`);
        try {
            await setOllamaKeepAlive(config, KEEP_ALIVE_FOREVER);
        } catch (error) {
            server.stop(true);
            throw error;
        }
        info(`the model ${config.model.name} is loaded`);
    }

    await stopRequested;
    info("stopping the MCP server");
    server.stop(true);
    await unloadModel(config);
    return 0;
}
