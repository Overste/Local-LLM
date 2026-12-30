#!/usr/bin/env node
// Runs the test command of a project, for the plugin check-after-change.ts. It is the only program of
// the container "test-runner" in compose.yaml, which cannot change the projects: it sees them
// read-only, copies the project, and runs the command in the copy. So a test that the agent wrote
// can do no more than fail.
//
// The agent can send any bytes to this server. So a request only names files, and the command
// comes from a file that the CLI writes from "testCommands" in the config.
//
//   POST /projects {"paths": ["/projects"]}              the projects with a test command that hold a
//                                                        path, or lie in it: a list of ProjectTest
//   POST /run {"paths": ["/projects/my-app/pump.php"]}   tests the projects that hold these files, up
//                                                        to the first that fails: a TestRun

import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

export interface TestRunnerSettings {
    socketFile: string;
    // A JSON file with the test command of each project: {"my-app": "vendor/bin/phpunit"}.
    commandsFile: string;
    projectsDir: string;
    copiesDir: string;
    timeLimitMilliseconds: number;
    // Ends every other process of this user after a run, also one that a test left behind on purpose.
    // Only for a container of its own: anywhere else it would end the programs of the user.
    endAllProcesses: boolean;
}

export type TestStatus = "no-command" | "passed" | "failed" | "timed-out" | "could-not-run";

export interface TestRun {
    status: TestStatus;
    // The folder of the project, below the projects folder. Empty when there is no command.
    project: string;
    command: string;
    // The last lines that the command printed, or why it could not run.
    output: string;
}

export interface ProjectTest {
    project: string;
    command: string;
}

const MAXIMUM_REQUEST_CHARACTERS = 1000000;
// Tests print their failures last, so the end counts. The plugin cuts it further for the model.
const MAXIMUM_OUTPUT_CHARACTERS = 20000;
// rsync's exit status when a file disappeared while it copied, such as a temporary file of an editor.
const RSYNC_VANISHED_FILES_STATUS = 24;

// The project in the config that holds this file or folder. The longest name wins, so a project in a folder
// of another one gets its own command.
export function findProjectTest(filePath: string, projectsDir: string, commands: Record<string, string>): ProjectTest | null {
    const relativePath = path.posix.relative(projectsDir, path.posix.resolve(projectsDir, filePath));
    let found: ProjectTest | null = null;
    for (const [project, command] of Object.entries(commands)) {
        const isInProject = relativePath === project || relativePath.startsWith(`${project}/`);
        if (isInProject && (found === null || project.length > found.project.length)) {
            found = { project, command };
        }
    }
    return found;
}

// Makes the copy equal to the project, also when an earlier test changed the copy. Only what differs
// is copied, so the next run of a large project starts sooner. Returns the problem, or null.
function copyProject(projectDir: string, copyDir: string): string | null {
    mkdirSync(copyDir, { recursive: true });
    // rsync skips a file with the same size and time. It compares whole seconds, unless the window is
    // -1: then a file that changed twice within a second is copied too.
    const options = ["--archive", "--delete", "--force", "--no-owner", "--no-group", "--modify-window=-1"];
    const copy = spawnSync("rsync", [...options, `${projectDir}/`, `${copyDir}/`], { encoding: "utf8" });
    if (copy.error !== undefined) {
        return `could not copy the project: ${copy.error.message}`;
    }
    if (copy.status !== 0 && copy.status !== RSYNC_VANISHED_FILES_STATUS) {
        return `could not copy the project: ${copy.stderr.trim().slice(-1000)}`;
    }
    return null;
}

function endProcesses(processGroup: number | undefined, endAllProcesses: boolean): void {
    let target = -1;
    if (!endAllProcesses) {
        if (processGroup === undefined) {
            return;
        }
        target = -processGroup;
    }
    try {
        // A negative number names a group of processes, and -1 all processes except this one.
        process.kill(target, "SIGKILL");
    } catch {
        // They have ended already.
    }
}

function runCommand({ project, command }: ProjectTest, copyDir: string, settings: TestRunnerSettings): Promise<TestRun> {
    return new Promise((resolve) => {
        let output = "";
        let timedOut = false;
        // CI: most test tools then run once and do not wait for a key.
        const test = spawn("sh", ["-c", command], {
            cwd: copyDir,
            detached: true,
            env: { ...process.env, CI: "1" },
            stdio: ["ignore", "pipe", "pipe"],
        });
        const addOutput = (text: string): void => {
            output = (output + text).slice(-MAXIMUM_OUTPUT_CHARACTERS);
        };
        test.stdout.setEncoding("utf8").on("data", addOutput);
        test.stderr.setEncoding("utf8").on("data", addOutput);
        const timer = setTimeout(() => {
            timedOut = true;
            endProcesses(test.pid, settings.endAllProcesses);
        }, settings.timeLimitMilliseconds);

        test.on("error", (error) => {
            clearTimeout(timer);
            resolve({ status: "could-not-run", project, command, output: error.message });
        });
        // A process that the command left behind can keep the output open, and "close" waits for that.
        test.on("exit", () => endProcesses(test.pid, settings.endAllProcesses));
        test.on("close", (exitCode) => {
            clearTimeout(timer);
            let status: TestStatus = "failed";
            if (timedOut) {
                status = "timed-out";
            } else if (exitCode === 0) {
                status = "passed";
            }
            resolve({ status, project, command, output });
        });
    });
}

// Read for each request: the CLI writes the file again at each start.
function readTestCommands(settings: TestRunnerSettings): Record<string, string> {
    return JSON.parse(readFileSync(settings.commandsFile, "utf8")) as Record<string, string>;
}

function findProjectTests(paths: string[], settings: TestRunnerSettings): ProjectTest[] {
    const commands = readTestCommands(settings);
    const projectTests = new Map<string, ProjectTest>();
    for (const filePath of paths) {
        const projectTest = findProjectTest(filePath, settings.projectsDir, commands);
        if (projectTest !== null) {
            projectTests.set(projectTest.project, projectTest);
        }
    }
    return [...projectTests.values()];
}

// A session in the terminal starts in the projects folder itself, so it can reach every project.
function findReachableProjectTests(paths: string[], settings: TestRunnerSettings): ProjectTest[] {
    const projectTests = findProjectTests(paths, settings);
    for (const [project, command] of Object.entries(readTestCommands(settings))) {
        const projectDir = path.posix.join(settings.projectsDir, project);
        const isInPath = paths.some((folder) => projectDir.startsWith(`${path.posix.resolve(folder)}/`));
        if (isInPath && !projectTests.some((projectTest) => projectTest.project === project)) {
            projectTests.push({ project, command });
        }
    }
    return projectTests;
}

async function runTests(paths: string[], settings: TestRunnerSettings): Promise<TestRun> {
    let lastRun: TestRun = { status: "no-command", project: "", command: "", output: "" };
    for (const projectTest of findProjectTests(paths, settings)) {
        lastRun = await runProjectTest(projectTest, settings);
        if (lastRun.status !== "passed") {
            break;
        }
    }
    return lastRun;
}

async function runProjectTest(projectTest: ProjectTest, settings: TestRunnerSettings): Promise<TestRun> {
    const copyDir = path.join(settings.copiesDir, projectTest.project);
    const copyProblem = copyProject(path.join(settings.projectsDir, projectTest.project), copyDir);
    if (copyProblem !== null) {
        return { ...projectTest, status: "could-not-run", output: copyProblem };
    }
    return runCommand(projectTest, copyDir, settings);
}

async function readPaths(request: IncomingMessage): Promise<string[] | null> {
    let body = "";
    request.setEncoding("utf8");
    for await (const part of request) {
        body += part;
        if (body.length > MAXIMUM_REQUEST_CHARACTERS) {
            return null;
        }
    }
    try {
        const parsed: unknown = JSON.parse(body);
        if (typeof parsed === "object" && parsed !== null && "paths" in parsed && Array.isArray(parsed.paths)) {
            const paths: unknown[] = parsed.paths;
            if (paths.every((filePath) => typeof filePath === "string")) {
                return paths;
            }
        }
    } catch {
        // Not JSON: refused below, like every other body that names no files.
    }
    return null;
}

function answerJson(response: ServerResponse, value: unknown): void {
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(value));
}

export function startTestRunner(settings: TestRunnerSettings): ReturnType<typeof createServer> {
    // Two runs at once would change the same copy, and end each other's processes.
    let previousRun: Promise<unknown> = Promise.resolve();

    async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
        if (request.method !== "POST" || (request.url !== "/run" && request.url !== "/projects")) {
            response.writeHead(404).end();
            return;
        }
        const paths = await readPaths(request);
        if (paths === null) {
            response.writeHead(400).end();
            return;
        }
        if (request.url === "/projects") {
            answerJson(response, findReachableProjectTests(paths, settings));
            return;
        }
        const run = previousRun.then(() => runTests(paths, settings));
        previousRun = run.catch(() => undefined);
        answerJson(response, await run);
    }

    const server = createServer((request, response) => {
        answer(request, response).catch((error: unknown) => {
            console.error("test-runner: could not run the tests:", error);
            if (!response.headersSent) {
                response.writeHead(500);
            }
            response.end();
        });
    });
    // A socket of an earlier start would make listen fail.
    rmSync(settings.socketFile, { force: true });
    server.listen(settings.socketFile, () => {
        chmodSync(settings.socketFile, 0o666);
        console.log(`test-runner: listens on ${settings.socketFile}`);
    });
    return server;
}

function requiredSetting(name: string): string {
    const value = process.env[name];
    if (value === undefined || value === "") {
        throw new Error(`${name} is not set`);
    }
    return value;
}

if (import.meta.main) {
    startTestRunner({
        socketFile: "/test-runner/runner.sock",
        commandsFile: "/etc/local-llm/test-commands.json",
        projectsDir: requiredSetting("PROJECTS_DIR"),
        copiesDir: "/test-copies",
        timeLimitMilliseconds: Number(requiredSetting("TEST_TIME_LIMIT_SECONDS")) * 1000,
        endAllProcesses: true,
    });
    process.on("SIGTERM", () => process.exit(0));
}
