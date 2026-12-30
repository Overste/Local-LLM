import { expect, test } from "bun:test";
import { sessionProblem } from "../src/acp-probe.ts";

const TIMEOUT_MS = 10_000;

// An agent that answers each request with answers[id], and stops when its input ends.
function fakeAgent(answers: Record<number, unknown>): string[] {
    const script = `
        const answers = ${JSON.stringify(answers)};
        for await (const line of console) {
            if (line === "") {
                break;
            }
            const request = JSON.parse(line);
            console.log(JSON.stringify({ jsonrpc: "2.0", id: request.id, ...answers[request.id] }));
        }
    `;
    return [process.execPath, "-e", script];
}

test("a session that opens is no problem", async () => {
    const agent = fakeAgent({ 1: { result: {} }, 2: { result: { sessionId: "s1" } } });
    expect(await sessionProblem(agent, "/projects/app", TIMEOUT_MS)).toBeNull();
});

test("the error of the agent is the problem", async () => {
    const agent = fakeAgent({ 1: { result: {} }, 2: { error: { code: -32602, message: "no such folder" } } });
    expect(await sessionProblem(agent, "/projects/app", TIMEOUT_MS)).toBe("the agent answered: no such folder");
});

test("an agent that stops at once is a problem, with the end of its log", async () => {
    const agent = [process.execPath, "-e", 'console.error("Docker does not run"); process.exit(1);'];
    const problem = await sessionProblem(agent, "/projects/app", TIMEOUT_MS);
    expect(problem).toContain("stopped before the session opened");
    expect(problem).toContain("Docker does not run");
});

test("text on stdout that is not ACP is a problem", async () => {
    const agent = [process.execPath, "-e", 'console.log("Welcome!"); for await (const line of console) {}'];
    expect(await sessionProblem(agent, "/projects/app", TIMEOUT_MS)).toContain("not JSON: Welcome!");
});

test("an agent that does not answer is stopped", async () => {
    const agent = [process.execPath, "-e", "for await (const line of console) {}"];
    expect(await sessionProblem(agent, "/projects/app", 500)).toBe("no session within 0.5 seconds");
});

test("a program that does not exist is a problem", async () => {
    expect(await sessionProblem(["/no/such/program"], "/projects/app", TIMEOUT_MS)).toContain("could not start /no/such/program");
});
