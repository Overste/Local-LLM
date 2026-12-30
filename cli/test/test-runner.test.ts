// Runs opencode/test-runner.ts outside its container. CI checks the container itself.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { findProjectTest, startTestRunner } from "../../opencode/test-runner.ts";
import type { TestRun } from "../../opencode/test-runner.ts";

// The runner is only for Linux: it needs rsync and a unix socket. The macOS and Windows jobs of CI
// test the rest.
const testOnLinux = test.skipIf(process.platform !== "linux" || Bun.which("rsync") === null);

let folder = "";
let projectDir = "";
let server: Server | null = null;

function startWithCommand(command: string, timeLimitMilliseconds = 10000): void {
    startWithCommands({ "my-app": command }, timeLimitMilliseconds);
}

function startWithCommands(commands: Record<string, string>, timeLimitMilliseconds = 10000): void {
    writeFileSync(path.join(folder, "commands.json"), JSON.stringify(commands));
    server = startTestRunner({
        socketFile: path.join(folder, "runner.sock"),
        commandsFile: path.join(folder, "commands.json"),
        projectsDir: path.join(folder, "projects"),
        copiesDir: path.join(folder, "copies"),
        timeLimitMilliseconds,
        // True would end every program of the user who runs these tests.
        endAllProcesses: false,
    });
}

async function send(requestPath: string, body: string): Promise<Response> {
    return fetch(`http://test-runner${requestPath}`, { unix: path.join(folder, "runner.sock"), method: "POST", body });
}

async function runTests(...paths: string[]): Promise<TestRun> {
    const response = await send("/run", JSON.stringify({ paths }));
    return (await response.json()) as TestRun;
}

beforeEach(() => {
    folder = mkdtempSync(path.join(os.tmpdir(), "test-runner-"));
    projectDir = path.join(folder, "projects/my-app");
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(path.join(projectDir, "pump.txt"), "40\n");
});

afterEach(() => {
    server?.close();
    server = null;
    rmSync(folder, { recursive: true, force: true });
});

test("findProjectTest finds the project that holds the folder, and the innermost one", () => {
    const commands = { "my-app": "npm test", "my-app/api": "phpunit" };
    expect(findProjectTest("/projects/my-app/src", "/projects", commands)?.command).toBe("npm test");
    expect(findProjectTest("/projects/my-app/api", "/projects", commands)?.command).toBe("phpunit");
    expect(findProjectTest("/projects/my-app-2", "/projects", commands)).toBeNull();
    expect(findProjectTest("/projects", "/projects", commands)).toBeNull();
    expect(findProjectTest("/projects/other/../../my-app", "/projects", commands)).toBeNull();
});

testOnLinux("a failed test gives its output, and leaves the project as it was", async () => {
    startWithCommand("cat pump.txt; echo 50 > pump.txt; touch new.txt; exit 1");
    const testRun = await runTests(projectDir);
    expect(testRun.status).toBe("failed");
    expect(testRun.output).toBe("40\n");
    expect(readFileSync(path.join(projectDir, "pump.txt"), "utf8")).toBe("40\n");
    expect(existsSync(path.join(projectDir, "new.txt"))).toBe(false);
    // The next run starts from the project again, not from the changed copy.
    expect((await runTests(projectDir)).output).toBe("40\n");
});

testOnLinux("a test that passes says so", async () => {
    startWithCommand("test -f pump.txt");
    expect((await runTests(projectDir)).status).toBe("passed");
});

testOnLinux("a test that does not end is stopped, with the processes that it started", async () => {
    startWithCommand("sleep 60 & sleep 60", 300);
    expect((await runTests(projectDir)).status).toBe("timed-out");
});

testOnLinux("a process that a test leaves behind does not keep the run going", async () => {
    startWithCommand("sleep 60 & echo done");
    const testRun = await runTests(projectDir);
    expect(testRun.status).toBe("passed");
    expect(testRun.output).toBe("done\n");
});

testOnLinux("the request cannot give a command, and a project without one is not tested", async () => {
    startWithCommand("echo from the config");
    const response = await send("/run", JSON.stringify({ paths: [projectDir], command: "echo from the agent" }));
    expect(((await response.json()) as TestRun).output).toBe("from the config\n");
    expect((await runTests(path.join(folder, "projects/other"))).status).toBe("no-command");
    expect((await send("/run", "no JSON")).status).toBe(400);
    expect((await send("/other", "{}")).status).toBe(404);
});

testOnLinux("each project with a changed file is tested, up to the first that fails", async () => {
    mkdirSync(path.join(folder, "projects/shop"));
    startWithCommands({ "my-app": "true", shop: "echo broken; exit 1" });
    const testRun = await runTests(path.join(projectDir, "pump.txt"), path.join(folder, "projects/shop/cart.txt"));
    expect(testRun).toEqual({ status: "failed", project: "shop", command: "echo broken; exit 1", output: "broken\n" });
});

testOnLinux("/projects gives the project of a session, or all of them in the projects folder", async () => {
    const commands = { "my-app": "npm test", shop: "phpunit" };
    startWithCommands(commands);
    const projectsOf = async (directory: string): Promise<unknown> => {
        return (await send("/projects", JSON.stringify({ paths: [directory] }))).json();
    };
    const myApp = { project: "my-app", command: "npm test" };
    expect(await projectsOf(projectDir)).toEqual([myApp]);
    expect(await projectsOf(path.join(folder, "projects"))).toEqual([myApp, { project: "shop", command: "phpunit" }]);
    expect(await projectsOf(path.join(folder, "projects/other"))).toEqual([]);
});
