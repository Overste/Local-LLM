// Measures whether explore_code helps Claude Code: it asks Claude Code questions about existing
// projects without explore_code, with it, and with only the code that its search finds, and
// compares the right answers and the tokens. See bin/eval-claude-code.sh, which starts this script.
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
    claudeArguments,
    everySecond,
    MCP_SERVER_NAME,
    parseClaudeRun,
    reportRows,
    sessionKey,
    VARIANTS,
} from "../src/claude-code-eval.ts";
import type { ClaudeRun, EvalResult, Variant } from "../src/claude-code-eval.ts";
import { answerProblem } from "../src/eval-questions.ts";
import type { EvalQuestion } from "../src/eval-questions.ts";
import {
    ALL_SETS,
    checkLocalModel,
    checkSetNames,
    copyProject,
    EvalError,
    info,
    LOCAL_LLM,
    printTable,
    readCommit,
    readResults,
    readSeveralFilesQuestions,
    readSingleFileQuestions,
    REPO_ROOT,
    run,
    selectQuestions,
} from "./project-questions.ts";

const USAGE =
    "usage: bin/eval-claude-code.sh [--sets <name>,<name>] [--questions <id>,<id>] [--variants <name>,<name>]\n" +
    "                               [--repeat <n>] [--model <model>] [--report]";

// out/ is not in git: the answers quote the projects.
const RESULTS_FILE = path.join(REPO_ROOT, "out/claude-code-results.jsonl");
const RUNS_DIR = path.join(REPO_ROOT, "out/claude-code-runs");

const DEFAULT_MODEL = "sonnet";
// The address in cli/src/commands/mcp.ts.
const MCP_URL = "http://127.0.0.1:8765/mcp";
// What "local-llm mcp" prints for Claude Code.
const MCP_TOOL_TIMEOUT_MS = 300_000;
const SERVER_START_SECONDS = 60;
const MODEL_LOAD_SECONDS = 600;
const SERVER_STOP_SECONDS = 15;
const SESSION_TIME_LIMIT_MS = 15 * 60_000;
// After this many sessions in a row without an answer something is wrong, such as a usage limit.
const MAXIMUM_ERRORS_IN_A_ROW = 2;

interface Options {
    sets: string[];
    // Empty for all questions.
    questionIds: string[];
    variants: Variant[];
    repeat: number;
    model: string;
    onlyReport: boolean;
}

interface Session {
    question: EvalQuestion;
    variant: Variant;
    attempt: number;
}

interface RunningServer {
    process: Bun.Subprocess;
    logFile: string;
}

function parseVariants(text: string): Variant[] {
    const names = text.split(",");
    const variants = VARIANTS.filter((variant) => names.includes(variant));
    if (variants.length !== names.length) {
        throw new EvalError(`unknown variant in '${text}'`, `use one or more of: ${VARIANTS.join(",")}`);
    }
    return variants;
}

function parseOptions(args: string[]): Options {
    const options: Options = { sets: ALL_SETS, questionIds: [], variants: [...VARIANTS], repeat: 1, model: DEFAULT_MODEL, onlyReport: false };
    for (let index = 0; index < args.length; index++) {
        const name = args[index];
        if (name === "--report") {
            options.onlyReport = true;
            continue;
        }
        index += 1;
        const value = args[index];
        if (value === undefined) {
            throw new EvalError(`unknown option, or no value for ${name}`, USAGE);
        }
        if (name === "--sets") {
            options.sets = value.split(",");
        } else if (name === "--questions") {
            options.questionIds = value.split(",");
        } else if (name === "--variants") {
            options.variants = parseVariants(value);
        } else if (name === "--repeat") {
            options.repeat = Number(value);
        } else if (name === "--model") {
            options.model = value;
        } else {
            throw new EvalError(`unknown option ${name}`, USAGE);
        }
    }
    checkSetNames(options.sets);
    if (!Number.isInteger(options.repeat) || options.repeat < 1) {
        throw new EvalError("--repeat must be a whole number of 1 or more", USAGE);
    }
    return options;
}

function checkClaudeCode(): void {
    const installFix = "install it in this terminal: curl -fsSL https://claude.ai/install.sh | bash";
    // WSL also finds the programs of Windows. Those do not know the paths of WSL.
    const claudePath = Bun.which("claude");
    if (claudePath === null || claudePath.startsWith("/mnt/")) {
        throw new EvalError("Claude Code is not installed here", installFix);
    }
    const version = run("claude", ["--version"], "run it yourself to see what is wrong: claude --version");
    const status = spawnSync("claude", ["auth", "status"], { cwd: REPO_ROOT, encoding: "utf8" });
    let account: any = null;
    try {
        account = JSON.parse(status.stdout);
    } catch {
        // An older Claude Code has no such command. The first session then shows whether it is signed in.
    }
    if (account !== null && account.loggedIn === false) {
        throw new EvalError("Claude Code is not signed in", "run: claude auth login");
    }
    info(`Claude Code ${version}`);
    if (process.env.ANTHROPIC_API_KEY !== undefined) {
        info("ANTHROPIC_API_KEY is set, so Claude Code bills these sessions to that key instead of your subscription");
    }
}

async function serverAnswers(): Promise<boolean> {
    try {
        const response = await fetch(MCP_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
            signal: AbortSignal.timeout(2000),
        });
        return response.ok;
    } catch {
        return false;
    }
}

async function waitForServer(server: RunningServer, isReady: () => Promise<boolean>, maximumSeconds: number): Promise<void> {
    for (let second = 0; second < maximumSeconds; second++) {
        if (await isReady()) {
            return;
        }
        if (server.process.exitCode !== null) {
            const log = readFileSync(server.logFile, "utf8").trim().split("\n").slice(-3).join("\n");
            throw new EvalError(`local-llm mcp stopped: ${log}`, "run: local-llm verify");
        }
        await Bun.sleep(1000);
    }
    throw new EvalError(`local-llm mcp was not ready within ${maximumSeconds} seconds`, `see ${server.logFile}`);
}

async function startServer(variant: Variant, runDir: string, usesOllama: boolean): Promise<RunningServer> {
    const serverArguments = ["mcp"];
    if (variant === "search") {
        serverArguments.push("--search-only");
    }
    const logFile = path.join(runDir, `mcp-${variant}.log`);
    const log = openSync(logFile, "w");
    info(`Starting local-llm ${serverArguments.join(" ")}, its output in ${logFile}`);
    const server: RunningServer = {
        process: Bun.spawn([LOCAL_LLM, ...serverArguments], { cwd: REPO_ROOT, stdin: "ignore", stdout: log, stderr: log }),
        logFile,
    };
    try {
        await waitForServer(server, serverAnswers, SERVER_START_SECONDS);
        if (variant === "explore_code" && usesOllama) {
            info("Waiting until the local model is loaded");
            await waitForServer(server, async () => readFileSync(logFile, "utf8").includes("is loaded"), MODEL_LOAD_SECONDS);
        }
    } catch (error) {
        await stopServer(server);
        throw error;
    }
    return server;
}

// The way a user stops it, so it unloads the model.
async function stopServer(server: RunningServer): Promise<void> {
    server.process.kill("SIGINT");
    await Promise.race([server.process.exited, Bun.sleep(SERVER_STOP_SECONDS * 1000)]);
}

async function askClaudeCode(session: Session, options: Options, projectDir: string, mcpConfigFile: string, outputFile: string, signal: AbortSignal): Promise<ClaudeRun> {
    const claude = Bun.spawn(["claude", ...claudeArguments(session.question.question, session.variant, options.model, mcpConfigFile)], {
        cwd: projectDir,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: SESSION_TIME_LIMIT_MS,
        signal,
    });
    const [output, errorOutput] = await Promise.all([new Response(claude.stdout).text(), new Response(claude.stderr).text(), claude.exited]);
    writeFileSync(outputFile, output + errorOutput);
    const claudeRun = parseClaudeRun(output);
    if (claudeRun.error !== null && errorOutput.trim() !== "") {
        claudeRun.error += `: ${errorOutput.trim()}`;
    }
    return claudeRun;
}

function printReport(results: EvalResult[]): void {
    const groups = new Map<string, EvalResult[]>();
    for (const result of results) {
        const name = `commit ${result.commit}, --model ${result.requestedModel}`;
        groups.set(name, [...(groups.get(name) ?? []), result]);
    }
    for (const [name, groupResults] of groups) {
        const versions = new Set(groupResults.map((result) => `${result.run.model} in Claude Code ${result.run.claudeCodeVersion}`));
        console.log(`\n${name}: ${[...versions].join(", ")}`);
        printTable(reportRows(groupResults));
    }
    console.log("");
    console.log("Only questions that every variant has answered count. right: of all questions, with the 95% interval.");
    console.log("one file, several files: right answers by how many files the answer needs.");
    console.log("tokens: all tokens of all turns together, per question on average, and the difference with none.");
    console.log("fewer tokens: the questions that took fewer tokens than the same question with none.");
    console.log("dollars: what the tokens would cost through the API. A subscription does not pay this.");
}

async function askSessions(sessions: Session[], options: Options, commit: string, signal: AbortSignal): Promise<void> {
    const config = JSON.parse(run(LOCAL_LLM, ["config"], "run: local-llm setup"));
    if (sessions.some((session) => session.variant === "explore_code")) {
        checkLocalModel();
    }
    const runDir = path.join(RUNS_DIR, new Date().toISOString().replaceAll(":", "").slice(0, 17));
    mkdirSync(runDir, { recursive: true });
    const mcpConfigFile = path.join(runDir, "mcp.json");
    // alwaysLoad: the session sees the tool from the start, without a search for it first.
    const serverEntry = { type: "http", url: MCP_URL, timeout: MCP_TOOL_TIMEOUT_MS, alwaysLoad: true };
    writeFileSync(mcpConfigFile, JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: serverEntry } }));

    const copiesDir = path.join(config.projectsDir, `.local-llm-eval-claude-code.${process.pid}`);
    let server: RunningServer | null = null;
    let errorsInARow = 0;
    let asked = 0;
    try {
        for (const set of new Set(sessions.map((session) => session.question.set))) {
            copyProject(set, copiesDir);
        }
        for (const variant of options.variants) {
            const ofVariant = sessions.filter((session) => session.variant === variant);
            if (ofVariant.length === 0) {
                continue;
            }
            if (variant !== "none") {
                server = await startServer(variant, runDir, config.model.serverKind === "ollama");
            }
            for (const session of ofVariant) {
                asked += 1;
                const { question, attempt } = session;
                const outputFile = path.join(runDir, `${question.set}.${question.id}.${variant}.${attempt}.jsonl`);
                const claudeRun = await askClaudeCode(session, options, path.join(copiesDir, question.set), mcpConfigFile, outputFile, signal);
                if (signal.aborted) {
                    return;
                }
                if (claudeRun.error === null && variant !== "none" && !claudeRun.hasExploreTool) {
                    claudeRun.error = "the session did not have the tool explore_code";
                }
                const label = `${String(asked).padStart(3)}/${sessions.length}  ${variant.padEnd(12)}  ${question.id.padEnd(26)}`;
                if (claudeRun.error !== null) {
                    console.log(`${label}  ERROR  ${claudeRun.error}`);
                    errorsInARow += 1;
                    if (errorsInARow === MAXIMUM_ERRORS_IN_A_ROW) {
                        throw new EvalError(
                            `${errorsInARow} sessions in a row gave no answer`,
                            `see ${runDir}. At a usage limit, wait until it is over. The same command then goes on where it stopped`,
                        );
                    }
                    continue;
                }
                errorsInARow = 0;
                const reason = answerProblem(claudeRun.answer, question);
                const result: EvalResult = {
                    commit,
                    requestedModel: options.model,
                    set: question.set,
                    question: question.id,
                    severalFiles: question.severalFiles,
                    variant,
                    attempt,
                    isRight: reason === "",
                    reason,
                    run: claudeRun,
                };
                appendFileSync(RESULTS_FILE, `${JSON.stringify(result)}\n`);
                let verdict = "right";
                if (!result.isRight) {
                    verdict = "WRONG";
                }
                console.log(`${label}  ${verdict}  ${String(claudeRun.tokens).padStart(7)} tokens  ${claudeRun.seconds.toFixed(0).padStart(4)} s  ${reason}`);
            }
            if (server !== null) {
                await stopServer(server);
                server = null;
            }
        }
    } finally {
        if (server !== null) {
            await stopServer(server);
        }
        rmSync(copiesDir, { recursive: true, force: true });
    }
}

function planSessions(questions: EvalQuestion[], options: Options): Session[] {
    const sessions: Session[] = [];
    for (let attempt = 1; attempt <= options.repeat; attempt++) {
        for (const variant of options.variants) {
            for (const question of questions) {
                sessions.push({ question, variant, attempt });
            }
        }
    }
    return sessions;
}

async function main(): Promise<number> {
    const options = parseOptions(process.argv.slice(2));
    if (options.onlyReport) {
        printReport(readResults<EvalResult>(RESULTS_FILE));
        return 0;
    }
    const allQuestions = options.sets.flatMap((set) => [...everySecond(readSingleFileQuestions(set)), ...readSeveralFilesQuestions(set)]);
    const questions = selectQuestions(allQuestions, options.questionIds);
    checkClaudeCode();
    if (await serverAnswers()) {
        throw new EvalError(`something already answers at ${MCP_URL}`, "stop your own local-llm mcp with Ctrl-C: this starts its own");
    }
    const commit = readCommit();
    const answered = new Set(readResults<EvalResult>(RESULTS_FILE).map(sessionKey));
    const planned = planSessions(questions, options);
    const sessions = planned.filter(
        ({ question, variant, attempt }) =>
            !answered.has(sessionKey({ commit, requestedModel: options.model, set: question.set, question: question.id, variant, attempt })),
    );
    info(`${sessions.length} session(s) of Claude Code with model ${options.model}; ${planned.length - sessions.length} of ${planned.length} have an answer already`);

    // Ctrl-C ends the running session, and then the server and the copies are cleaned up.
    const stop = new AbortController();
    process.on("SIGINT", () => stop.abort());
    process.on("SIGTERM", () => stop.abort());
    if (sessions.length > 0) {
        await askSessions(sessions, options, commit, stop.signal);
    }
    if (stop.signal.aborted) {
        info("Stopped. The same command goes on where this one stopped");
        return 130;
    }
    printReport(readResults<EvalResult>(RESULTS_FILE).filter((result) => result.commit === commit && result.requestedModel === options.model));
    return 0;
}

try {
    process.exit(await main());
} catch (error) {
    if (error instanceof EvalError) {
        console.error(`error: ${error.message}\n  fix: ${error.fix}`);
        process.exit(1);
    }
    throw error;
}
