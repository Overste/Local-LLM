// Checks "local-llm mcp" from start to stop, with real containers and the model of the config. CI
// runs it with the fake model in fake-model.ts, which knows the two questions below by their text:
// change both together.
//
// Run it with: bun test/mcp-end-to-end.ts <the local-llm executable>
// It makes a project folder in the projects folder and removes it at the end.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "../src/config.ts";
import { TOOL_NAME } from "../src/constants.ts";
import { currentHost } from "../src/host.ts";
import { runCommand } from "../src/process-runner.ts";

const SERVER_URL = "http://127.0.0.1:8765/mcp";
const START_TIMEOUT_MS = 30_000;
const CONTAINER_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 15_000;
const QUICK_QUESTION = "Which value is in marker.txt?";
const SLOW_QUESTION = "Which question takes a minute?";

interface ToolResult {
    content: { text: string }[];
    isError: boolean;
    _meta: { "local-llm/run": { toolCalls: number; failedToolCalls: number } };
}

function check(isRight: boolean, name: string, detail: string): void {
    if (!isRight) {
        throw new Error(`${name}: ${detail}`);
    }
    console.log(`PASS  ${name}`);
}

async function request(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    const response = await fetch(SERVER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal,
    });
    const reply = (await response.json()) as { result?: unknown; error?: unknown };
    if (reply.result === undefined) {
        throw new Error(`${method} answered ${JSON.stringify(reply)}`);
    }
    return reply.result;
}

function ask(project: string, question: string, signal?: AbortSignal): Promise<unknown> {
    return request("tools/call", { name: "explore_code", arguments: { project, question } }, signal);
}

async function waitUntil(condition: () => boolean | Promise<boolean>, timeoutMs: number, name: string): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!(await condition())) {
        if (Date.now() > deadline) {
            throw new Error(`${name}: not within ${timeoutMs / 1000} seconds`);
        }
        await Bun.sleep(250);
    }
    console.log(`PASS  ${name}`);
}

async function serverAnswers(): Promise<boolean> {
    try {
        await request("ping", {});
        return true;
    } catch {
        return false;
    }
}

function questionContainers(): string {
    const listing = runCommand("docker", ["ps", "-a", "--filter", `name=${TOOL_NAME}-question-`, "--format", "{{.Names}} {{.Status}}"]);
    if (listing.status !== 0) {
        throw new Error(`docker ps failed: ${listing.stderr}`);
    }
    return listing.stdout.trim();
}

async function checkServer(project: string, server: ReturnType<typeof Bun.spawn>): Promise<void> {
    await waitUntil(serverAnswers, START_TIMEOUT_MS, "the server answers");

    const tools = JSON.stringify(await request("tools/list", {}));
    check(tools.includes('"explore_code"'), "the server lists explore_code", tools);

    const answer = (await ask(project, QUICK_QUESTION)) as ToolResult;
    const run = answer._meta["local-llm/run"];
    const isAnswered = !answer.isError && run.toolCalls === 1 && run.failedToolCalls === 0;
    check(isAnswered, "the explore agent reads a file and answers", JSON.stringify(answer));
    const foundCode = answer.content[1]?.text ?? "";
    check(foundCode.includes("marker.txt\n  1: 42"), "the code that the search found comes after the answer", JSON.stringify(answer));

    const client = new AbortController();
    const slowQuestion = ask(project, SLOW_QUESTION, client.signal).catch(() => null);
    await waitUntil(() => questionContainers().includes(" Up "), CONTAINER_TIMEOUT_MS, "a slow question runs in a container");
    client.abort();
    await slowQuestion;
    await waitUntil(() => questionContainers() === "", STOP_TIMEOUT_MS, "the container stops when the client leaves");

    const nextAnswer = (await ask(project, QUICK_QUESTION)) as ToolResult;
    check(!nextAnswer.isError, "the next question gets its answer", JSON.stringify(nextAnswer));

    const lastQuestion = ask(project, SLOW_QUESTION).catch(() => null);
    await waitUntil(() => questionContainers().includes(" Up "), CONTAINER_TIMEOUT_MS, "another slow question runs");
    // What closing the terminal window sends.
    server.kill("SIGHUP");
    await lastQuestion;
    await waitUntil(() => server.exitCode !== null, STOP_TIMEOUT_MS, "the server stops when its window closes");
    check(server.exitCode === 0, "the server ends without an error", `exit code ${server.exitCode}`);
    check(questionContainers() === "", "the server leaves no container behind", questionContainers());
}

const executable = process.argv[2];
if (executable === undefined) {
    console.error("usage: bun test/mcp-end-to-end.ts <the local-llm executable>");
    process.exit(2);
}
const project = mkdtempSync(path.join(loadConfig(currentHost()).projectsDir, "mcp-end-to-end-"));
writeFileSync(path.join(project, "marker.txt"), "42\n");
const server = Bun.spawn([executable, "mcp"], { stdout: "inherit", stderr: "inherit" });
try {
    await checkServer(project, server);
} finally {
    server.kill("SIGKILL");
    rmSync(project, { recursive: true, force: true });
}
