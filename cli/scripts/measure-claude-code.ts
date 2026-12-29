// Measures whether explore_code helps Claude Code: it asks Claude Code questions about existing
// projects without explore_code, with it, and with only the code that its search finds, and
// compares the right answers and the tokens. See bin/eval-claude-code.sh, which starts this script.
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
    answerProblem,
    claudeArguments,
    everySecond,
    MCP_SERVER_NAME,
    parseClaudeRun,
    reportRows,
    sessionKey,
    VARIANTS,
} from "../src/claude-code-eval.ts";
import type { ClaudeRun, EvalQuestion, EvalResult, Variant } from "../src/claude-code-eval.ts";

const USAGE =
    "usage: bin/eval-claude-code.sh [--sets <name>,<name>] [--questions <id>,<id>] [--variants <name>,<name>]\n" +
    "                               [--repeat <n>] [--model <model>] [--report]";

const REPO_ROOT = path.resolve(import.meta.dir, "../..");
const LOCAL_LLM = path.join(REPO_ROOT, "bin/local-llm");
// The questions of one file each, which bin/eval-explore.sh asks the local model too.
const SINGLE_FILE_SETS_DIR = path.join(REPO_ROOT, "eval/explore-projects");
// The questions that need several files.
const SEVERAL_FILES_SETS_DIR = path.join(REPO_ROOT, "eval/claude-code");
// out/ is not in git: the answers quote the projects.
const PROJECTS_SOURCE_DIR = path.join(REPO_ROOT, "out/explore-projects");
const RESULTS_FILE = path.join(REPO_ROOT, "out/claude-code-results.jsonl");
const RUNS_DIR = path.join(REPO_ROOT, "out/claude-code-runs");

const ALL_SETS = ["linkding", "umami"];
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

class EvalError extends Error {
    readonly fix: string;

    constructor(message: string, fix: string) {
        super(message);
        this.fix = fix;
    }
}

function info(message: string): void {
    console.log(`==> ${message}`);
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
    for (const set of options.sets) {
        if (!ALL_SETS.includes(set)) {
            throw new EvalError(`unknown question set '${set}'`, `use one or more of: ${ALL_SETS.join(",")}`);
        }
    }
    if (!Number.isInteger(options.repeat) || options.repeat < 1) {
        throw new EvalError("--repeat must be a whole number of 1 or more", USAGE);
    }
    return options;
}

function readJson(file: string): any {
    return JSON.parse(readFileSync(file, "utf8"));
}

function readQuestions(set: string): EvalQuestion[] {
    const questions: EvalQuestion[] = [];
    for (const entry of everySecond<any>(readJson(path.join(SINGLE_FILE_SETS_DIR, set, "questions.json")))) {
        questions.push({ set, id: entry.id, question: entry.question, expect: entry.expect, reject: entry.reject, severalFiles: false });
    }
    for (const entry of readJson(path.join(SEVERAL_FILES_SETS_DIR, set, "questions.json"))) {
        questions.push({ set, id: entry.id, question: entry.question, expect: entry.expect, reject: entry.reject, severalFiles: true });
    }
    return questions;
}

function selectQuestions(options: Options): EvalQuestion[] {
    const questions = options.sets.flatMap(readQuestions);
    if (options.questionIds.length === 0) {
        return questions;
    }
    for (const id of options.questionIds) {
        if (!questions.some((question) => question.id === id)) {
            throw new EvalError(`unknown question '${id}'`, `use one or more of: ${questions.map((question) => question.id).join(", ")}`);
        }
    }
    return questions.filter((question) => options.questionIds.includes(question.id));
}

// Runs a command to its end and gives what it printed. Each program that this script starts gets a
// folder of its own: in WSL, a terminal can lose track of its folder on a Windows drive, and Claude
// Code then stops with "The current working directory was deleted".
function run(command: string, args: string[], fix: string): string {
    const result = spawnSync(command, args, { cwd: REPO_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    if (result.error !== undefined) {
        throw new EvalError(`could not start ${command}: ${result.error.message}`, fix);
    }
    if (result.status !== 0) {
        throw new EvalError(`${command} ${args.join(" ")} failed: ${result.stderr.trim()}`, fix);
    }
    return result.stdout.trim();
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

function readCommit(): string {
    const commit = run("git", ["-C", REPO_ROOT, "rev-parse", "--short", "HEAD"], "run this from a git checkout of the repo");
    const changes = run("git", ["-C", REPO_ROOT, "status", "--porcelain"], "run this from a git checkout of the repo");
    if (changes !== "") {
        return `${commit}-dirty`;
    }
    return commit;
}

function readResults(): EvalResult[] {
    if (!existsSync(RESULTS_FILE)) {
        return [];
    }
    const lines = readFileSync(RESULTS_FILE, "utf8").split("\n");
    return lines.filter((line) => line !== "").map((line) => JSON.parse(line));
}

// The same start as bin/eval-explore.sh: a stopped Docker or a broken model server stops the
// measurement, instead of giving explore_code calls that fail.
function checkLocalModel(): void {
    info("Checking the setup of the local model: local-llm verify --no-agent");
    const verify = spawnSync(LOCAL_LLM, ["verify", "--no-agent"], { cwd: REPO_ROOT, stdio: ["ignore", "inherit", "inherit"] });
    if (verify.status !== 0) {
        throw new EvalError("verify found a problem, see the failed checks above", "fix it, then run: local-llm verify --no-agent");
    }
}

// Fetches the one commit that the questions are about. A checkout of an earlier run, also one of
// bin/eval-explore.sh, is used again.
function fetchProject(set: string): string {
    const repository = readJson(path.join(SINGLE_FILE_SETS_DIR, set, "set.json")).repository;
    const projectDir = path.join(PROJECTS_SOURCE_DIR, set);
    if (existsSync(path.join(projectDir, ".git"))) {
        const head = spawnSync("git", ["-C", projectDir, "rev-parse", "--verify", "--quiet", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" });
        if (head.stdout.trim() === repository.commit) {
            return projectDir;
        }
    }
    info(`Fetching ${repository.url} at ${repository.commit}`);
    const fix = "check your internet connection and the room on your disk, and run this again";
    rmSync(projectDir, { recursive: true, force: true });
    run("git", ["init", "--quiet", projectDir], fix);
    run("git", ["-C", projectDir, "fetch", "--quiet", "--depth", "1", repository.url, repository.commit], fix);
    run("git", ["-C", projectDir, "-c", "advice.detachedHead=false", "checkout", "--quiet", "FETCH_HEAD"], fix);
    return projectDir;
}

// The MCP server only answers about projects in the projects folder.
function copyProject(set: string, copiesDir: string): void {
    const source = fetchProject(set);
    info(`Copying ${set} to ${path.join(copiesDir, set)}`);
    cpSync(source, path.join(copiesDir, set), {
        recursive: true,
        filter: (file) => file !== path.join(source, ".git"),
    });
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

function printTable(rows: string[][]): void {
    const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
    for (const row of rows) {
        const cells = row.map((cell, column) => cell.padEnd(widths[column]));
        console.log(cells.join("  ").trimEnd());
    }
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
        printReport(readResults());
        return 0;
    }
    const questions = selectQuestions(options);
    checkClaudeCode();
    if (await serverAnswers()) {
        throw new EvalError(`something already answers at ${MCP_URL}`, "stop your own local-llm mcp with Ctrl-C: this starts its own");
    }
    const commit = readCommit();
    const answered = new Set(readResults().map(sessionKey));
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
    printReport(readResults().filter((result) => result.commit === commit && result.requestedModel === options.model));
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
