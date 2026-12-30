// Runs the tests of the project when build is done with a change, and gives build the errors, so
// that it repairs them before you look. A local model often skips the tests, also when its
// instructions ask for them.
//
// The tests run in another container, on a copy of the project: see opencode/test-runner.ts. The
// command comes from "testCommands" in the config. A project without one is not tested.

import { Plugin } from "@opencode/plugin";
import { request } from "node:http";
import { resolve as resolvePath } from "node:path";

const toolsThatChangeFiles = ["edit", "write", "patch"];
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

// Each file in the text of a patch, after a line such as "*** Update File: src/pump.php".
const patchPathPattern = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;

function pathsInInput(input: unknown): string[] {
    if (typeof input !== "object" || input === null) {
        return [];
    }
    if ("path" in input && typeof input.path === "string") {
        return [input.path];
    }
    const paths: string[] = [];
    if ("patchText" in input && typeof input.patchText === "string") {
        for (const match of input.patchText.matchAll(patchPathPattern)) {
            paths.push(match[1].trim());
        }
    }
    return paths;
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

export default Plugin.define({
    id: "test-after-change",
    async setup(ctx) {
        // Set in compose.yaml, and empty when the config has no test commands.
        const socketPath = process.env.LOCAL_LLM_TEST_SOCKET;
        if (socketPath === undefined || socketPath === "") {
            return;
        }
        const projectDirectory = ctx.location.directory;

        await ctx.session.hook("prompt", (event) => {
            sessionState(event.sessionID).failedRuns = 0;
        });

        // Its instructions tell build to run the tests. That needs your permission, so without this
        // message build would wait for you.
        await ctx.session.hook("experimental.step", async (event) => {
            const state = sessionState(event.sessionID);
            if (!event.first || state.knowsAboutTests) {
                return;
            }
            state.knowsAboutTests = true;
            try {
                const { agent } = await ctx.session.get({ sessionID: event.sessionID });
                // OpenCode leaves the agent empty for its default, which is build.
                if (agent !== undefined && agent !== "build") {
                    state.knowsAboutTests = false;
                    return;
                }
                const projectTests = await askTestRunner<ProjectTest[]>(socketPath, "/projects", [projectDirectory]);
                if (projectTests.length > 0) {
                    const commands = projectTests.map(({ project, command }) => `- ${project}: ${command}`).join("\n");
                    const text =
                        "These tests run by themselves when you are done with a change, and you get the errors. Do not run them " +
                        `yourself.\n${commands}`;
                    event.messages.push({ text });
                }
            } catch (error) {
                console.error("test-after-change: could not ask for the test command:", error);
            }
        });

        await ctx.tool.hook("execute.after", (event) => {
            if (event.status === "completed" && toolsThatChangeFiles.includes(event.tool)) {
                const state = sessionState(event.sessionID);
                state.hasUntestedChange = true;
                for (const filePath of pathsInInput(event.input)) {
                    state.changedPaths.add(resolvePath(projectDirectory, filePath));
                }
            }
        });

        await ctx.session.hook("experimental.idle", async (event) => {
            const state = sessionState(event.sessionID);
            // The review subagent may still find something. OpenCode calls this again when it is done.
            const waitsForOwnWork = event.background.some((work) => work.sessionID === event.sessionID);
            if (!state.hasUntestedChange || waitsForOwnWork || state.failedRuns >= maximumFailedRuns) {
                return;
            }
            state.hasUntestedChange = false;

            // An error in this hook could end the session, and the change itself is there.
            try {
                const testRun = await askTestRunner<TestRun>(socketPath, "/run", [...state.changedPaths]);
                // A message here always starts another turn of the model, so a pass stays silent.
                if (testRun.status === "no-command" || testRun.status === "passed") {
                    state.changedPaths.clear();
                    return;
                }
                if (testRun.status === "could-not-run") {
                    const problem = `The tests of ${testRun.project} could not run: ${endOfOutput(testRun.output)}`;
                    await ctx.session.synthetic({
                        sessionID: event.sessionID,
                        text: `${problem}\n\nDo not change anything for this. Tell the user in one sentence.`,
                        description: "Tests could not run",
                    });
                    return;
                }
                state.failedRuns += 1;
                await ctx.session.synthetic({
                    sessionID: event.sessionID,
                    text: messageForBuild(testRun, state.failedRuns === maximumFailedRuns),
                    description: `Tests of ${testRun.project} failed: ${testRun.command}`,
                });
            } catch (error) {
                console.error("test-after-change: could not run the tests:", error);
            }
        });
    },
});
