// Gives the agents build and plan code to start with. It searches the project for the code that the
// first message of a session is about, and puts what it finds before that message. A local model
// often searches for the wrong words, or stops searching too early: with the code in front of it,
// it answered about twice as many questions right (see eval/build-agent/README.md).
//
// Only the first message gets code. The code stays in the context, and with code for every message
// a small context would soon be full.
//
// OpenCode shows the user one line with the files, not the code.

import { Plugin } from "@opencode/plugin";
import { findCode, foundCodeBeforeRequest, foundCodeTitle } from "../search/found-code.ts";

// explore and review run as subagents, and get their task from build or plan.
const agentsThatGetCode = ["build", "plan"];

// OpenCode's own default, which a session has when the user or the editor names no agent. OpenCode
// then leaves the agent of the session empty.
const defaultAgent = "build";

// What a session holds once a message was sent in it. A compaction replaces older messages.
const typesOfEarlierMessages = ["user", "assistant", "compaction"];

// The last message that the user sent in each session, until OpenCode starts to work on it.
const newMessageBySession = new Map<string, string>();

export default Plugin.define({
    id: "found-code",
    async setup(ctx) {
        // harness.foundCode in the config: see compose.yaml.
        if (process.env.LOCAL_LLM_FOUND_CODE !== "on") {
            return;
        }

        const projectDirectory = ctx.location.directory;

        await ctx.session.hook("prompt", (event) => {
            newMessageBySession.set(event.sessionID, event.prompt.text);
        });

        await ctx.session.hook("experimental.step", async (event) => {
            const message = newMessageBySession.get(event.sessionID);
            newMessageBySession.delete(event.sessionID);
            if (!event.first || message === undefined) {
                return;
            }

            // An error in this hook would end the session. The agent can also work without the code.
            try {
                const session = await ctx.session.get({ sessionID: event.sessionID });
                if (!agentsThatGetCode.includes(session.agent ?? defaultAgent)) {
                    return;
                }
                const history = await ctx.session.context({ sessionID: event.sessionID });
                if (history.some((earlierMessage) => typesOfEarlierMessages.includes(earlierMessage.type))) {
                    return;
                }

                const { data: model } = await ctx.model.default();
                const chatModel = { baseUrl: model.settings.baseURL, name: model.modelID };
                const { hits, problem } = await findCode(projectDirectory, message, chatModel, new AbortController().signal);
                if (problem !== null) {
                    console.error(`found-code: searched without extra words: ${problem}`);
                }
                const text = foundCodeBeforeRequest(hits);
                if (text !== null) {
                    event.messages.push({ text, description: foundCodeTitle(hits) });
                }
            } catch (error) {
                console.error("found-code: could not search the project:", error);
            }
        });
    },
});
