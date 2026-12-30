// Names a session after its first message. OpenCode otherwise asks the model for a name when a
// session starts. A local model works on one request at a time, so your message can wait for that
// name, and a model that thinks does so for the name too.

import { Plugin } from "@opencode/plugin";

const maxTitleLength = 60;

// The first message of each session, until OpenCode asks for the title.
const firstMessageBySession = new Map<string, string>();

// The first line with text, cut off after a whole word when it is long. Null for a message without text.
function titleFromMessage(message: string): string | null {
    const lines = message.split("\n").map((line) => line.trim().replace(/\s+/g, " "));
    const firstLine = lines.find((line) => line !== "");
    if (firstLine === undefined) {
        return null;
    }

    // Array.from splits by whole characters, so it does not cut an emoji in half.
    const characters = Array.from(firstLine);
    if (characters.length <= maxTitleLength) {
        return firstLine;
    }
    const start = characters.slice(0, maxTitleLength).join("");
    const lastSpace = start.lastIndexOf(" ");
    if (lastSpace === -1) {
        return `${start}…`;
    }
    return `${start.slice(0, lastSpace)}…`;
}

export default Plugin.define({
    id: "session-title",
    async setup(ctx) {
        await ctx.session.hook("prompt", (event) => {
            if (!firstMessageBySession.has(event.sessionID)) {
                firstMessageBySession.set(event.sessionID, event.prompt.text);
            }
        });

        await ctx.session.hook("title", (event) => {
            const message = firstMessageBySession.get(event.sessionID);
            if (message === undefined) {
                return;
            }
            const title = titleFromMessage(message);
            if (title !== null) {
                // OpenCode then sends no request to the model.
                event.result = title;
            }
        });
    },
});
