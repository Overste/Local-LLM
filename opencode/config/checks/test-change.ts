// Runs the tests of the project when build is done with a change, and gives build the errors, so
// that it repairs them before you look. A local model often skips the tests, also when its
// instructions ask for them. The plugin check-after-change.ts calls this.
//
// The tests run in another container, on a copy of the project: see opencode/test-runner.ts. The
// command comes from "testCommands" in the config. A project without one is not tested.

import type { Plugin } from "@opencode/plugin";
import { request } from "node:http";

// After this many failed runs for one message of the user, build stops and says what still fails. A
// small model could otherwise go on until its steps run out.
const maximumFailedRuns = 3;
// A long output would fill a small context.
const maximumOutputLines = 60;
const maximumOutputCharacters = 6000;

interface TestRun {
    status: "no-command" | "passed" | "failed" | "timed-out" | "could-not-run";
    project: string;
    command: string;
    output: string;
}

interface ProjectTest {
    project: string;
    command: string;
}

interface SessionState {
    hasUntestedChange: boolean;
    // Since the last run that passed, so each changed project is tested again after a repair.
    changedPaths: Set<string>;
    failedRuns: number;
    knowsAboutTests: boolean;
}

const stateBySession = new Map<string, SessionState>();

function sessionState(sessionID: string): SessionState {
    let state = stateBySession.get(sessionID);
    if (state === undefined) {
        state = { hasUntestedChange: false, changedPaths: new Set(), failedRuns: 0, knowsAboutTests: false };
        stateBySession.set(sessionID, state);
    }
    return state;
}

function askTestRunner<Answer>(socketPath: string, requestPath: "/projects" | "/run", paths: string[]): Promise<Answer> {
    return new Promise((resolve, reject) => {
        const testRequest = request({ socketPath, path: requestPath, method: "POST" }, (response) => {
            let body = "";
            response.setEncoding("utf8");
            response.on("data", (part: string) => {
                body += part;
            });
            response.on("error", reject);
            response.on("end", () => {
                if (response.statusCode !== 200) {
                    reject(new Error(`the test runner answered ${response.statusCode}`));
                    return;
                }
                resolve(JSON.parse(body) as Answer);
            });
        });
        testRequest.on("error", reject);
        testRequest.end(JSON.stringify({ paths }));
    });
}

function endOfOutput(output: string): string {
    // Colors, which test tools print, are only noise for the model.
    const plainOutput = output.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").trim();
    const lastLines = plainOutput.split("\n").slice(-maximumOutputLines).join("\n");
    return lastLines.slice(-maximumOutputCharacters);
}

function messageForBuild(testRun: TestRun, isLastRun: boolean): string {
    let problem = `The tests of ${testRun.project} fail after your change.`;
    if (testRun.status === "timed-out") {
        problem = `The tests of ${testRun.project} did not finish in time after your change.`;
    }
    let task =
        "Repair what your change broke, with the smallest edit. The tests then run again by themselves: do not run them " +
        "yourself. Do not change a test only to make it pass. If a failure has nothing to do with your change, leave it " +
        "and tell the user.";
    if (isLastRun) {
        task = "Do not change anything more. Tell the user in a few sentences which tests still fail and why.";
    }
    return `${problem} Command: ${testRun.command}\n\nThe end of its output:\n${endOfOutput(testRun.output)}\n\n${task}`;
}

export function resetTestRuns(sessionID: string): void {
    sessionState(sessionID).failedRuns = 0;
}

export function noteUntestedChange(sessionID: string, changedPaths: string[]): void {
    const state = sessionState(sessionID);
    state.hasUntestedChange = true;
    for (const changedPath of changedPaths) {
        state.changedPaths.add(changedPath);
    }
}

// What build must know about the tests, or null when it knows already or the project has none. Its
// instructions tell build to run the tests. That needs your permission, so without this message
// build would wait for you.
export async function testsMessage(ctx: Plugin.Context, socketPath: string, sessionID: string): Promise<string | null> {
    const state = sessionState(sessionID);
    if (state.knowsAboutTests) {
        return null;
    }
    const { agent } = await ctx.session.get({ sessionID });
    // OpenCode leaves the agent empty for its default, which is build.
    if (agent !== undefined && agent !== "build") {
        return null;
    }
    state.knowsAboutTests = true;
    const projectTests = await askTestRunner<ProjectTest[]>(socketPath, "/projects", [ctx.location.directory]);
    if (projectTests.length === 0) {
        return null;
    }
    const commands = projectTests.map(({ project, command }) => `- ${project}: ${command}`).join("\n");
    return (
        "These tests run by themselves when you are done with a change, and you get the errors. Do not run them " +
        `yourself.\n${commands}`
    );
}

// Returns whether build got a message, and so goes on working.
export async function testChange(ctx: Plugin.Context, socketPath: string, sessionID: string): Promise<boolean> {
    const state = sessionState(sessionID);
    if (!state.hasUntestedChange || state.failedRuns >= maximumFailedRuns) {
        return false;
    }
    state.hasUntestedChange = false;

    const testRun = await askTestRunner<TestRun>(socketPath, "/run", [...state.changedPaths]);
    // A message here always starts another turn of the model, so a pass stays silent.
    if (testRun.status === "no-command" || testRun.status === "passed") {
        state.changedPaths.clear();
        return false;
    }
    if (testRun.status === "could-not-run") {
        const problem = `The tests of ${testRun.project} could not run: ${endOfOutput(testRun.output)}`;
        await ctx.session.synthetic({
            sessionID,
            text: `${problem}\n\nDo not change anything for this. Tell the user in one sentence.`,
            description: "Tests could not run",
        });
        return true;
    }
    state.failedRuns += 1;
    await ctx.session.synthetic({
        sessionID,
        text: messageForBuild(testRun, state.failedRuns === maximumFailedRuns),
        description: `Tests of ${testRun.project} failed: ${testRun.command}`,
    });
    return true;
}
