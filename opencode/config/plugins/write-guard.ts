// Refuses a write that would replace a file that exists and is not empty, and points the agent to
// the edit tool. A local model often rewrites a whole file with write to change a few lines, and
// then leaves out or shortens the parts it did not mean to change. An edit changes only the text
// it names.
//
// An empty file may still be written: the edit tool needs text to replace, so it cannot fill one.

import { Plugin } from "@opencode/plugin";
import { statSync } from "node:fs";
import { resolve } from "node:path";

// The size of the file at this path, or null when there is no file.
function existingFileSize(path: string): number | null {
    try {
        const stats = statSync(path);
        if (!stats.isFile()) {
            return null;
        }
        return stats.size;
    } catch (error) {
        let code: unknown = undefined;
        if (error instanceof Error && "code" in error) {
            code = error.code;
        }
        if (code === "ENOENT" || code === "ENOTDIR") {
            return null;
        }
        throw error;
    }
}

export default Plugin.define({
    id: "write-guard",
    async setup(ctx) {
        // A relative path from the agent is relative to the project folder.
        const projectDirectory = ctx.location.directory;

        await ctx.tool.hook("execute.before", (event) => {
            if (event.tool !== "write") {
                return;
            }
            // protect-files.ts refuses a write whose path it cannot read.
            const input = event.input;
            if (typeof input !== "object" || input === null || !("path" in input) || typeof input.path !== "string") {
                return;
            }

            const size = existingFileSize(resolve(projectDirectory, input.path));
            if (size === null || size === 0) {
                return;
            }
            throw new Error(
                `Not written: ${input.path} already exists. Change it with the edit tool, which replaces only ` +
                    "the text you name, so the rest of the file stays as it is.",
            );
        });
    },
});
