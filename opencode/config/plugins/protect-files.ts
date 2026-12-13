// Refuses an edit, write or patch of a file through which an agent could change its own rules or
// start a program on the user's computer, in any letter case. The edit rules in
// opencode/config/agents/build.md compare paths with their case, but Windows and macOS ignore it:
// through the bind mount, a write to .GIT/hooks/pre-commit lands in .git/hooks/pre-commit on the
// host. Windows also gives a folder a short name, such as GIT~1 for .git, on a drive that keeps
// short names, and that name reaches the same folder.
//
// A symbolic link reaches a protected folder under another name too: with docs linked to .git, a
// write to docs/hooks/pre-commit lands in .git/hooks/pre-commit. A repository brings such a link
// along, since git checks links out on Linux and macOS. Neither the edit rules nor the names in
// the path see it, so this plugin also checks the path that a write reaches after each link.
//
// It also refuses a write outside the project folder, the folder OpenCode works in. The container
// sees the whole projects folder, so a prompt injection in one project could otherwise change the
// code of another. OpenCode's own external_directory rule does not stop the write tools in 2.3.0.
//
// This hook runs before the tool, so it also refuses the lower-case paths that the edit rules
// refuse. Keep protectedNames, protectedPrefixes and protectedSuffixes the same as the files
// denied there: cli/test/assets.test.ts checks it.

import { Plugin } from "@opencode/plugin";
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";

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
    ".claude",
    ".mcp.json",
    ".cursor",
    ".gemini",
    ".codex",
    ".continue",
    ".windsurf",
    ".kiro",
    ".amazonq",
    ".roo",
    ".clinerules",
    ".devcontainer",
    ".devcontainer.json",
    ".yarnrc.yml",
    ".yarnrc",
    ".npmrc",
    ".pnpmfile.cjs",
    ".gitmodules",
    ".gitconfig",
    ".husky",
    ".pre-commit-config.yaml",
    "captainhook.json",
    "node_modules",
    "vendor",
];

// A path is also refused when one of its names starts with one of these, in any letter case.
// lefthook reads lefthook.yml, .lefthook.toml, lefthook-local.json and more, and runs the scripts
// in .lefthook and .lefthook-local. GrumPHP reads grumphp.yml, grumphp.yaml.dist and more.
const protectedPrefixes = ["lefthook", ".lefthook", "grumphp."];

// A path is also refused when one of its names ends with one of these, in any letter case. VS Code
// opens a workspace file of any name, such as project.code-workspace.
const protectedSuffixes = [".code-workspace"];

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
        const lowerCaseName = name.toLowerCase();
        let isProtected = protectedNames.includes(lowerCaseName);
        for (const prefix of protectedPrefixes) {
            if (lowerCaseName.startsWith(prefix)) {
                isProtected = true;
            }
        }
        for (const suffix of protectedSuffixes) {
            if (lowerCaseName.endsWith(suffix)) {
                isProtected = true;
            }
        }
        if (isProtected) {
            return `through "${name}" an agent could change its own rules or start a program on the user's computer`;
        }
        if (shortNamePattern.test(name)) {
            return `"${name}" may be the Windows short name of a protected file or folder, such as GIT~1 for .git`;
        }
    }
    return null;
}

// True when something is at this path, also a symbolic link whose target is missing.
function entryExists(path: string): boolean {
    try {
        lstatSync(path);
        return true;
    } catch (error) {
        let code: unknown = undefined;
        if (error instanceof Error && "code" in error) {
            code = error.code;
        }
        if (code === "ENOENT" || code === "ENOTDIR") {
            return false;
        }
        throw error;
    }
}

// The path that a write of this absolute path reaches, after each symbolic link in it. The end of
// the path that does not exist yet stays as written. Throws when a link cannot be followed, such
// as a link to a file that does not exist yet: the write would create that file.
function realTargetPath(absolutePath: string): string {
    let existingPath = absolutePath;
    const missingNames: string[] = [];
    while (!entryExists(existingPath)) {
        missingNames.unshift(basename(existingPath));
        existingPath = dirname(existingPath);
    }

    // The native version asks the file system, which follows a link before a "..". realpathSync
    // itself first removes "link/..", without looking at the link.
    const realExistingPath = realpathSync.native(existingPath);
    return [realExistingPath, ...missingNames].join("/");
}

// The absolute paths that a write of filePath may reach. OpenCode may pass the path on as it is,
// so the file system follows a link before a "..", or it may first remove each "..". This plugin
// cannot see which, so it checks both.
function writtenPaths(filePath: string, projectDirectory: string): string[] {
    let pathAsWritten = filePath;
    if (!isAbsolute(filePath)) {
        pathAsWritten = `${projectDirectory}/${filePath}`;
    }
    const pathWithoutDots = resolve(projectDirectory, filePath);
    return [pathAsWritten, pathWithoutDots];
}

// True when path is the folder itself or lies in it. Compares with the letter case, as Linux does.
// On a Windows or macOS host a path in another case may reach the project and still be refused,
// but on a Linux host it may be another folder, which must not pass.
function isInsideFolder(path: string, folder: string): boolean {
    let folderWithSlash = folder;
    if (!folder.endsWith("/")) {
        folderWithSlash = `${folder}/`;
    }
    return path === folder || path.startsWith(folderWithSlash);
}

// Returns why the agent may not change this path, judged by where the write lands after each
// symbolic link: in a protected file or folder, or outside the project folder. Null when it may.
function realPathRefusalReason(filePath: string, projectDirectory: string): string | null {
    let realProjectDirectory: string;
    try {
        realProjectDirectory = realpathSync.native(projectDirectory);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return `could not resolve the project folder ${projectDirectory}: ${message}`;
    }

    for (const writtenPath of writtenPaths(filePath, projectDirectory)) {
        let realPath: string;
        try {
            realPath = realTargetPath(writtenPath);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return `could not follow the symbolic links in ${writtenPath}: ${message}`;
        }

        const reason = refusalReason(realPath);
        if (reason !== null) {
            return `a symbolic link leads it to ${realPath}, and ${reason}`;
        }
        if (!isInsideFolder(realPath, realProjectDirectory)) {
            return `it lands in ${realPath}, outside the project folder ${realProjectDirectory}`;
        }
    }
    return null;
}

export default Plugin.define({
    id: "protect-files",
    async setup(ctx) {
        // A relative path from the agent is relative to the project folder.
        const projectDirectory = ctx.location.directory;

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
                let reason = refusalReason(filePath);
                if (reason === null) {
                    reason = realPathRefusalReason(filePath, projectDirectory);
                }
                if (reason !== null) {
                    throw new Error(`Permission denied: ${filePath}: ${reason}. Only the user may change it.`);
                }
            }
        });
    },
});
