// Checks the syntax of each PHP, TypeScript, JavaScript, Python, JSON, YAML or
// shell file right after an agent edits or writes it. A syntax error is added to the result of that tool
// call, so the agent reads it at once. A local model often skips a check that
// only its instructions ask for; this one does not depend on the model.

import { Plugin } from "@opencode/plugin";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { extname, resolve } from "node:path";

// Each command is part of the image: see opencode/Dockerfile.
const lintCommandByExtension: Record<string, string> = {
    ".php": "php-lint",
    ".ts": "ts-lint",
    ".tsx": "ts-lint",
    ".mts": "ts-lint",
    ".cts": "ts-lint",
    ".js": "ts-lint",
    ".jsx": "ts-lint",
    ".mjs": "ts-lint",
    ".cjs": "ts-lint",
    ".py": "py-lint",
    ".pyi": "py-lint",
    ".json": "json-lint",
    ".yaml": "yaml-lint",
    ".yml": "yaml-lint",
    ".sh": "sh-lint",
    ".bash": "sh-lint",
    // These two say "Not checked" when the language is not in the image.
    ".go": "go-lint",
    ".rb": "rb-lint",
};

const toolsThatChangeFiles = ["edit", "write"];
const lintTimeoutMilliseconds = 10000;
// A long list of errors would only cost context: the first ones say enough.
const maxErrorLines = 20;

function getEditedPath(input: unknown): string | null {
    if (typeof input !== "object" || input === null || !("path" in input)) {
        return null;
    }
    if (typeof input.path !== "string") {
        return null;
    }

    return input.path;
}

// Returns the output of the lint command when the file has a syntax error, and
// null when the file is fine or could not be checked.
function findSyntaxError(filePath: string, projectDirectory: string): string | null {
    const lintCommand = lintCommandByExtension[extname(filePath)];
    if (lintCommand === undefined) {
        return null;
    }

    // The lint command also fails on a file it cannot find. Without this
    // check, the agent would read that as a syntax error.
    const absolutePath = resolve(projectDirectory, filePath);
    if (!existsSync(absolutePath)) {
        console.error(`lint-after-edit: skipped ${filePath}: no file at ${absolutePath}`);
        return null;
    }

    const lint = spawnSync(lintCommand, [filePath], {
        cwd: projectDirectory,
        encoding: "utf8",
        timeout: lintTimeoutMilliseconds,
    });
    if (lint.error !== undefined) {
        console.error(`lint-after-edit: could not run ${lintCommand} on ${filePath}: ${lint.error.message}`);
        return null;
    }
    if (lint.status === 0) {
        return null;
    }

    const output = `${lint.stdout}\n${lint.stderr}`.trim();
    const lines = output.split("\n");

    return lines.slice(0, maxErrorLines).join("\n");
}

export default Plugin.define({
    id: "lint-after-edit",
    async setup(ctx) {
        // A relative path from the agent is relative to the project folder.
        const projectDirectory = ctx.location.directory;

        await ctx.tool.hook("execute.after", (event) => {
            if (event.status !== "completed" || !toolsThatChangeFiles.includes(event.tool)) {
                return;
            }

            const filePath = getEditedPath(event.input);
            if (filePath === null) {
                return;
            }

            const syntaxError = findSyntaxError(filePath, projectDirectory);
            if (syntaxError === null) {
                return;
            }

            // The model reads the text parts of "content".
            const note = {
                type: "text",
                text: `Syntax check failed for ${filePath}:\n${syntaxError}\nFix this error before you go on.`,
            };
            event.result = { ...event.result, content: [...event.result.content, note] };
        });
    },
});
