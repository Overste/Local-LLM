// Checks a change when build is done with it: first with the tests of the project, then with the
// review agent. build gets what they find, and repairs it before you look. One plugin does both, so
// that the review waits until the tests pass.
//
// Both are off until the config asks for them: see testCommands and harness.review there.

import { Plugin } from "@opencode/plugin";
import { changeOfToolCall } from "../checks/changed-files.ts";
import { noteUnreviewedChange, reviewChange, startReviewRounds, stopReview } from "../checks/review-change.ts";
import type { ReviewSettings } from "../checks/review-change.ts";
import { noteUntestedChange, resetTestRuns, testChange, testsMessage } from "../checks/test-change.ts";

// Both variables are set in compose.yaml, and empty when the check is off.
function readTestSocket(): string | null {
    const socketPath = process.env.LOCAL_LLM_TEST_SOCKET ?? "";
    return socketPath === "" ? null : socketPath;
}

function readReviewSettings(): ReviewSettings | null {
    const settings = process.env.LOCAL_LLM_REVIEW ?? "";
    return settings === "" ? null : (JSON.parse(settings) as ReviewSettings);
}

// Runs as long as OpenCode does.
async function stopReviewsOfStoppedSessions(ctx: Plugin.Context): Promise<void> {
    for await (const event of ctx.event.subscribe({ types: ["session.execution.interrupted"] })) {
        try {
            await stopReview(ctx, event.data.sessionID);
        } catch (error) {
            console.error("check-after-change: could not stop the review:", error);
        }
    }
}

export default Plugin.define({
    id: "check-after-change",
    async setup(ctx) {
        const testSocket = readTestSocket();
        const reviewSettings = readReviewSettings();
        if (testSocket === null && reviewSettings === null) {
            return;
        }

        if (reviewSettings !== null) {
            stopReviewsOfStoppedSessions(ctx).catch((error) => {
                console.error("check-after-change: could not follow the sessions:", error);
            });
        }

        await ctx.session.hook("prompt", (event) => {
            resetTestRuns(event.sessionID);
            startReviewRounds(event.sessionID, event.prompt.text);
        });

        await ctx.session.hook("experimental.step", async (event) => {
            if (testSocket === null || !event.first) {
                return;
            }
            try {
                const text = await testsMessage(ctx, testSocket, event.sessionID);
                if (text !== null) {
                    event.messages.push({ text });
                }
            } catch (error) {
                console.error("check-after-change: could not ask for the test command:", error);
            }
        });

        await ctx.tool.hook("execute.after", (event) => {
            if (event.status !== "completed") {
                return;
            }
            const change = changeOfToolCall(event.tool, event.input, ctx.location.directory);
            if (change !== null) {
                noteUntestedChange(event.sessionID, change.paths);
                noteUnreviewedChange(event.sessionID, change.paths, change.lines);
            }
        });

        await ctx.session.hook("experimental.idle", async (event) => {
            // A subagent of build may still find something. OpenCode calls this again when it is done.
            const waitsForOwnWork = event.background.some((work) => work.sessionID === event.sessionID);
            if (waitsForOwnWork) {
                return;
            }
            // An error in this hook could end the session, and the change itself is there.
            if (testSocket !== null) {
                try {
                    const buildGoesOn = await testChange(ctx, testSocket, event.sessionID);
                    if (buildGoesOn) {
                        return;
                    }
                } catch (error) {
                    console.error("check-after-change: could not run the tests:", error);
                }
            }
            if (reviewSettings !== null) {
                try {
                    await reviewChange(ctx, reviewSettings, event.sessionID);
                } catch (error) {
                    console.error("check-after-change: could not review the change:", error);
                }
            }
        });
    },
});
