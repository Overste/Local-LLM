// Refuses the third identical tool call in a row in a session, and the third round of two or three
// calls that take turns. A local model can get stuck making the same calls again and again, such as
// an edit that fails the same way each time, until its steps run out. The same call gives the same
// result, so the third one is not run: the agent gets a message that tells it to change its approach.
//
// It refuses before the tool runs, and does not add a note to the result afterwards: OpenCode
// passes a failed call on without a result to add to, and a failing call is the usual loop.

import { Plugin } from "@opencode/plugin";

// The longest round of calls that counts as a repeat. In a longer round the calls are more likely
// to be real work.
const maxCallsInRound = 3;

// Fields that do not change what a call does. A model fills them in anew for each call, such as
// a shell command's timeout, so with them the same command would never count as the same call.
const ignoredInputFields = ["description", "timeout"];

function callKey(tool: string, input: unknown): string {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
        return `${tool}\n${JSON.stringify(input)}`;
    }
    const keptFields: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(input)) {
        if (!ignoredInputFields.includes(field)) {
            keptFields[field] = value;
        }
    }
    return `${tool}\n${JSON.stringify(keptFields)}`;
}

// The last tool calls of each session, the newest at the end. Each subagent has a session of its own.
const earlierCallsBySession = new Map<string, string[]>();

// Whether the call starts, or goes on with, a third round of the same calls. The two rounds before
// it still run: a model may try once more on purpose.
function repeatsRound(earlierCalls: string[], call: string, callsInRound: number): boolean {
    if (earlierCalls.length < callsInRound * 2) {
        return false;
    }
    const lastTwoRounds = earlierCalls.slice(-callsInRound * 2);
    const firstRound = lastTwoRounds.slice(0, callsInRound);
    const secondRound = lastTwoRounds.slice(callsInRound);
    const roundsAreTheSame = firstRound.every((earlierCall, index) => earlierCall === secondRound[index]);
    return roundsAreTheSame && call === firstRound[0];
}

function refusal(tool: string, callsInRound: number): string {
    let repeated = `this is the third ${tool} call in a row with the same input`;
    if (callsInRound > 1) {
        repeated = `you are making the same ${callsInRound} calls for the third time, now ${tool}`;
    }
    return (
        `Not run: ${repeated}, and it gives the same result each time. ` +
        "Use the result you already have, or change your approach: other input, another tool, or ask the user."
    );
}

export default Plugin.define({
    id: "repeat-guard",
    async setup(ctx) {
        await ctx.tool.hook("execute.before", (event) => {
            const call = callKey(event.tool, event.input);
            const earlierCalls = earlierCallsBySession.get(event.sessionID) ?? [];
            earlierCallsBySession.set(event.sessionID, [...earlierCalls, call].slice(-maxCallsInRound * 2));

            for (let callsInRound = 1; callsInRound <= maxCallsInRound; callsInRound += 1) {
                if (repeatsRound(earlierCalls, call, callsInRound)) {
                    throw new Error(refusal(event.tool, callsInRound));
                }
            }
        });
    },
});
