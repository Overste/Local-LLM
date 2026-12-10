// Refuses an edit, write or patch of a file through which an agent could change its own rules or
// start a program on the user's computer, in any letter case. The edit rules in
// opencode/config/agents/build.md compare paths with their case, but Windows and macOS ignore it:
// through the bind mount, a write to .GIT/hooks/pre-commit lands in .git/hooks/pre-commit on the
// host. Windows also gives a folder a short name, such as GIT~1 for .git, on a drive that keeps
// short names, and that name reaches the same folder.
//
// This hook runs before the tool, so it also refuses the lower-case paths that the edit rules
// refuse. Keep protectedNames the same as the files denied there.

import { Plugin } from "@opencode/plugin";

// A path is refused when one of its names is one of these, in any letter case.
const protectedNames = [
    ".git",
    ".opencode",
    "opencode.json",
    "opencode.jsonc",
    ".zed",
    ".idea",
    ".vscode",
    ".nvim.lua",
    ".exrc",
    ".envrc",
];

// A Windows short name holds a "~" and a number, such as GIT~1 or OPENCO~1.JSO.
const shortNamePattern = /~[0-9]/;

// The tools that change files, as OpenCode names them.
const toolsThatChangeFiles = ["edit", "write", "patch"];

// The lines of a patch that name a file, as OpenCode's patch tool reads them.
const patchFileHeaders = ["*** Add File: ", "*** Delete File: ", "*** Update File: ", "*** Move to: "];

function patchPaths(patchText: string): string[] {
    const paths: string[] = [];
    for (const line of patchText.split("\n")) {
        const trimmedLine = line.trim();
        for (const header of patchFileHeaders) {
            if (trimmedLine.startsWith(header)) {
                paths.push(trimmedLine.slice(header.length).trim());
            }
        }
    }
    return paths;
}

// The files a tool call changes, or null when its input names none that this plugin can read.
function changedPaths(tool: string, input: unknown): string[] | null {
    if (typeof input !== "object" || input === null) {
        return null;
    }
    if (tool === "patch") {
        if (!("patchText" in input) || typeof input.patchText !== "string") {
            return null;
        }
        return patchPaths(input.patchText);
    }
    if ("path" in input && typeof input.path === "string") {
        return [input.path];
    }
    if ("filePath" in input && typeof input.filePath === "string") {
        return [input.filePath];
    }
    return null;
}

// Returns why the agent may not change this path, or null when it may.
function refusalReason(filePath: string): string | null {
    for (const name of filePath.split(/[\\/]/)) {
        if (protectedNames.includes(name.toLowerCase())) {
            return `through "${name}" an agent could change its own rules or start a program on the user's computer`;
        }
        if (shortNamePattern.test(name)) {
            return `"${name}" may be the Windows short name of a protected file or folder, such as GIT~1 for .git`;
        }
    }
    return null;
}

export default Plugin.define({
    id: "protect-files",
    async setup(ctx) {
        await ctx.tool.hook("execute.before", (event) => {
            if (!toolsThatChangeFiles.includes(event.tool)) {
                return;
            }

            // A call whose files this plugin cannot read is refused, so it cannot slip past.
            const paths = changedPaths(event.tool, event.input);
            if (paths === null) {
                throw new Error(`Permission denied: could not read which file this ${event.tool} call changes`);
            }

            for (const filePath of paths) {
                const reason = refusalReason(filePath);
                if (reason !== null) {
                    throw new Error(`Permission denied: ${filePath}: ${reason}. Only the user may change it.`);
                }
            }
        });
    },
});
