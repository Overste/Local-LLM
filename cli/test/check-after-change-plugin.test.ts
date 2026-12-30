// Runs the plugin opencode/config/plugins/check-after-change.ts with a stand-in for OpenCode, which
// calls its hooks and runs the review agent, and one for the test runner.
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { text as readText } from "node:stream/consumers";

// OpenCode gives its plugins this module.
mock.module("@opencode/plugin", () => ({ Plugin: { define: (plugin: unknown) => plugin } }));
// A path in a variable: the type check would look for the module, which is not installed here.
const PLUGIN_FILE = "../../opencode/config/plugins/check-after-change.ts";
const { default: plugin } = await import(PLUGIN_FILE);

type Hook = (event: Record<string, unknown>) => Promise<void> | void;

// Windows has named pipes instead of unix sockets, and the plugin runs only in a Linux container.
const testWithSocket = test.skipIf(process.platform === "win32");

let folder = "";
let server: Server;
let sessionId = "";
let sessionCount = 0;
let agent: string | undefined;
let testStatus = "failed";
let testRuns = 0;
let testedPaths: string[] = [];
let messagesToModel: { text: string }[] = [];
let reviewAnswers: string[] = [];
let reviewRequests: string[] = [];
let removedSessions: string[] = [];
let interruptedSessions: string[] = [];
// Called while the review agent works.
let duringReview: () => Promise<void> = async () => {};
let sendInterruption: (sessionID: string) => void = () => {};
const hooks = new Map<string, Hook>();

async function callHook(name: string, event: Record<string, unknown>): Promise<void> {
    await hooks.get(name)?.({ sessionID: sessionId, ...event });
}

async function changeFile(): Promise<void> {
    await callHook("execute.after", { tool: "edit", status: "completed", input: { path: "my-app/pump.php", oldString: "30", newString: "40" } });
}

async function becomeIdle(background: { sessionID: string }[] = []): Promise<void> {
    await callHook("experimental.idle", { background });
}

beforeEach(async () => {
    folder = mkdtempSync(path.join(os.tmpdir(), "test-after-change-"));
    const socketFile = path.join(folder, "runner.sock");
    server = createServer(async (request, response) => {
        const { paths } = JSON.parse(await readText(request)) as { paths: string[] };
        if (request.url === "/projects") {
            response.end(JSON.stringify([{ project: "my-app", command: "npm test" }]));
            return;
        }
        testRuns += 1;
        testedPaths = paths;
        response.end(JSON.stringify({ status: testStatus, project: "my-app", command: "npm test", output: "\u001b[31mexpected 40\u001b[0m" }));
    });
    await new Promise<void>((resolve) => server.listen(socketFile, resolve));

    // The plugin keeps what it knows per session, also between these tests.
    sessionCount += 1;
    sessionId = `ses_${sessionCount}`;
    agent = "build";
    testStatus = "failed";
    testRuns = 0;
    messagesToModel = [];
    process.env.LOCAL_LLM_TEST_SOCKET = socketFile;
    reviewAnswers = [];
    reviewRequests = [];
    removedSessions = [];
    interruptedSessions = [];
    duringReview = async () => {};
    await startPlugin();
});

async function* interruptions(): AsyncGenerator<{ data: { sessionID: string } }> {
    while (true) {
        const sessionID = await new Promise<string>((resolve) => {
            sendInterruption = resolve;
        });
        yield { data: { sessionID } };
    }
}

async function startPlugin(): Promise<void> {
    hooks.clear();
    const addHook = async (name: string, hook: Hook): Promise<void> => {
        hooks.set(name, hook);
    };
    await plugin.setup({
        location: { directory: "/projects" },
        event: { subscribe: interruptions },
        tool: { hook: addHook },
        session: {
            hook: addHook,
            async get() {
                return { agent };
            },
            async synthetic(message: { text: string }) {
                messagesToModel.push(message);
            },
            async create() {
                return { id: `review_${reviewRequests.length + 1}` };
            },
            async prompt({ text }: { text: string }) {
                reviewRequests.push(text);
            },
            async wait() {
                await duringReview();
            },
            async context() {
                const answer = reviewAnswers[reviewRequests.length - 1];
                return [{ type: "assistant", content: [{ type: "text", text: answer }] }, { type: "idle" }];
            },
            async remove({ sessionID }: { sessionID: string }) {
                removedSessions.push(sessionID);
            },
            async interrupt({ sessionID }: { sessionID: string }) {
                interruptedSessions.push(sessionID);
            },
        },
    });
}

// Without test commands, unless a test sets the socket again.
async function startPluginWithReview(settings: Record<string, unknown> = {}): Promise<void> {
    delete process.env.LOCAL_LLM_TEST_SOCKET;
    process.env.LOCAL_LLM_REVIEW = JSON.stringify({ minimumLines: 1, rounds: 2, instructions: null, ...settings });
    await startPlugin();
}

afterEach(() => {
    server.close();
    delete process.env.LOCAL_LLM_TEST_SOCKET;
    delete process.env.LOCAL_LLM_REVIEW;
    rmSync(folder, { recursive: true, force: true });
});

testWithSocket("a change whose tests fail gives the model the errors, without colors", async () => {
    await changeFile();
    await becomeIdle();
    expect(messagesToModel).toHaveLength(1);
    expect(messagesToModel[0].text).toContain("The tests of my-app fail after your change. Command: npm test");
    expect(messagesToModel[0].text).toContain("\nexpected 40\n");
});

testWithSocket("no tests run without a change, and no message comes when they pass", async () => {
    await becomeIdle();
    expect(testRuns).toBe(0);
    testStatus = "passed";
    await changeFile();
    await becomeIdle();
    expect(testRuns).toBe(1);
    expect(messagesToModel).toEqual([]);
});

testWithSocket("the tests wait for the review of the change", async () => {
    await changeFile();
    await becomeIdle([{ sessionID: sessionId }]);
    expect(testRuns).toBe(0);
    await becomeIdle();
    expect(testRuns).toBe(1);
});

testWithSocket("after three failed runs the model must stop, until the next message of the user", async () => {
    for (let round = 0; round < 5; round++) {
        await changeFile();
        await becomeIdle();
    }
    expect(testRuns).toBe(3);
    expect(messagesToModel[1].text).toContain("Repair what your change broke");
    expect(messagesToModel[2].text).toContain("Do not change anything more");
    await callHook("prompt", { prompt: { text: "Go on." } });
    await becomeIdle();
    expect(testRuns).toBe(4);
});

testWithSocket("build hears once that the tests run by themselves, and another agent does not", async () => {
    const messages: { text: string }[] = [];
    agent = "plan";
    await callHook("experimental.step", { first: true, messages });
    expect(messages).toEqual([]);
    agent = undefined;
    await callHook("experimental.step", { first: true, messages });
    await callHook("experimental.step", { first: true, messages });
    expect(messages).toHaveLength(1);
    expect(messages[0].text).toContain("- my-app: npm test");
});

testWithSocket("a test runner that does not answer does not break the session", async () => {
    server.close();
    await changeFile();
    await becomeIdle();
    expect(messagesToModel).toEqual([]);
});

testWithSocket("every changed file is tested again until the tests pass", async () => {
    const patchText = "*** Begin Patch\n*** Update File: shop/cart.php\n@@\n*** Add File: shop/new.php\n*** End Patch";
    await callHook("execute.after", { tool: "patch", status: "completed", input: { patchText } });
    await becomeIdle();
    await changeFile();
    testStatus = "passed";
    await becomeIdle();
    const [cart, newFile, pump] = ["shop/cart.php", "shop/new.php", "my-app/pump.php"].map((file) => path.resolve("/projects", file));
    expect(testedPaths).toEqual([cart, newFile, pump]);
    await changeFile();
    await becomeIdle();
    expect(testedPaths).toEqual([pump]);
});

const PROBLEM = "my-app/pump.php:3 - the speed has no unit - name it";

testWithSocket("no review starts unless the config asks for it", async () => {
    testStatus = "passed";
    await changeFile();
    await becomeIdle();
    expect(reviewRequests).toEqual([]);
});

testWithSocket("a review that finds problems gives them to build, and the repair is reviewed again", async () => {
    await startPluginWithReview({ instructions: "Check the units." });
    reviewAnswers = [PROBLEM, "No problems found."];
    await callHook("prompt", { prompt: { text: "Make the pump faster." } });
    await changeFile();
    await becomeIdle();
    expect(reviewRequests[0]).toContain("- my-app/pump.php");
    expect(reviewRequests[0]).toContain("Make the pump faster.");
    expect(reviewRequests[0]).toContain("Check the units.");
    expect(messagesToModel[0].text).toContain(PROBLEM);
    expect(messagesToModel[0].text).toContain("Repair the real ones");
    await changeFile();
    await becomeIdle();
    expect(messagesToModel[1].text).toContain("found no problems");
    await becomeIdle();
    expect(reviewRequests).toHaveLength(2);
    expect(removedSessions).toEqual(["review_1", "review_2"]);
});

testWithSocket("after the last round build only reports, until the next message of the user", async () => {
    await startPluginWithReview();
    reviewAnswers = [PROBLEM, PROBLEM, PROBLEM];
    for (let round = 0; round < 4; round++) {
        await changeFile();
        await becomeIdle();
    }
    expect(reviewRequests).toHaveLength(2);
    expect(messagesToModel[1].text).toContain("Do not change anything more");
    await callHook("prompt", { prompt: { text: "Go on." } });
    await becomeIdle();
    expect(reviewRequests).toHaveLength(3);
});

testWithSocket("a small change waits, and counts along with the next one", async () => {
    await startPluginWithReview({ minimumLines: 2 });
    reviewAnswers = ["No problems found."];
    await changeFile();
    await becomeIdle();
    expect(reviewRequests).toEqual([]);
    await changeFile();
    await becomeIdle();
    expect(reviewRequests).toHaveLength(1);
});

testWithSocket("the review waits until the tests pass", async () => {
    const socketFile = process.env.LOCAL_LLM_TEST_SOCKET;
    await startPluginWithReview();
    process.env.LOCAL_LLM_TEST_SOCKET = socketFile;
    await startPlugin();
    reviewAnswers = ["No problems found."];
    await changeFile();
    await becomeIdle();
    expect(testRuns).toBe(1);
    expect(reviewRequests).toEqual([]);
    testStatus = "passed";
    await changeFile();
    await becomeIdle();
    expect(testRuns).toBe(2);
    expect(reviewRequests).toHaveLength(1);
});

testWithSocket("when the user stops build, the review stops and build gets no message", async () => {
    await startPluginWithReview();
    reviewAnswers = ["", "No problems found."];
    duringReview = async () => {
        sendInterruption(sessionId);
        await new Promise((resolve) => setTimeout(resolve, 10));
    };
    await changeFile();
    await becomeIdle();
    expect(interruptedSessions).toEqual(["review_1"]);
    expect(removedSessions).toEqual(["review_1"]);
    expect(messagesToModel).toEqual([]);

    duringReview = async () => {};
    await callHook("prompt", { prompt: { text: "Go on." } });
    await becomeIdle();
    expect(reviewRequests).toHaveLength(2);
});

testWithSocket("a review without an answer is not taken for a review without problems", async () => {
    await startPluginWithReview();
    reviewAnswers = [""];
    await changeFile();
    await becomeIdle();
    expect(messagesToModel[0].text).toContain("the change is not reviewed");
});
