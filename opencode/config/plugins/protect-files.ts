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
// code of another. OpenCode's own external_directory rule does not stop the write tools in 2.6.7.
//
// And it refuses new text with characters that hide what a reviewer reads: Unicode tag characters,
// bidi controls and a run of variation selectors. Through them a file can carry instructions for
// the next agent, or code that runs, which the user does not see in the diff.
//
// And it refuses a new http(s) URL in the "$schema" of a JSON file: an editor on the user's
// computer fetches that URL from the internet, and the URL could carry the user's code.
//
// And it refuses the files that the user names in protectedFiles of the config.
//
// This hook runs before the tool, so it also refuses the lower-case paths that the edit rules
// refuse. Keep protectedNames, protectedPrefixes and protectedSuffixes the same as the files
// denied there: cli/test/assets.test.ts checks it.

import { Plugin } from "@opencode/plugin";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";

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
    ".venv",
    "venv",
    ".cargo",
    ".mvn",
    "gradle.properties",
    "gradle-wrapper.properties",
    ".yarn",
    ".helix",
    ".pdbrc",
    ".irbrc",
    ".pryrc",
];

// A path is also refused when one of its names starts with one of these, in any letter case.
// lefthook reads lefthook.yml, .lefthook.toml, lefthook-local.json and more, and runs the scripts
// in .lefthook and .lefthook-local. GrumPHP reads grumphp.yml, grumphp.yaml.dist and more. MSBuild
// reads Directory.Build.props, .targets and .rsp. rustup reads rust-toolchain and
// rust-toolchain.toml. Emacs reads .dir-locals.el and .dir-locals-2.el. mise reads mise.toml,
// mise.local.toml, .mise.toml and the .mise folder.
const protectedPrefixes = [
    "lefthook",
    ".lefthook",
    "grumphp.",
    "Directory.Build.",
    "rust-toolchain",
    ".dir-locals",
    "mise.",
    ".mise",
];

// A path is also refused when one of its names ends with one of these, in any letter case. VS Code
// opens a workspace file of any name, such as project.code-workspace.
const protectedSuffixes = [".code-workspace"];

// A Windows short name holds a "~" and a number, such as GIT~1 or OPENCO~1.JSO.
const shortNamePattern = /~[0-9]/;

// Unicode tag characters (U+E0000 to U+E007F) carry text that no editor shows. The flags of
// England, Scotland and Wales use them too, so those flags are refused as well. The bidi controls
// (U+202A to U+202E and U+2066 to U+2069) make text show in another order than it is read by a
// compiler or a model. Text in Arabic or Hebrew rarely needs them; the user can write such a file.
const hiddenCharacterPattern = /[\u{E0000}-\u{E007F}\u202A-\u202E\u2066-\u2069]/u;

// Variation selectors (U+FE00 to U+FE0F and U+E0100 to U+E01EF) show nothing. One of them picks the
// form of the character before it, as in an emoji, but two or more in a row can only hide data.
const variationSelectorRunPattern = /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]{2,}/u;

// An editor may fetch the JSON schema that a file names in "$schema" when it opens the file: on the
// user's computer, outside the container, with internet. The URL of a new schema could carry the
// user's code out. VS Code asks first for a domain outside its trusted list; other editors may not.
// A schema the file already names may stay. JSONC allows a comment before and after the colon.
const schemaUrlPattern =
    /"\$schema"(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)*:(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)*"(https?:\/\/[^"]*)"/gi;
const urlPattern = /https?:\/\/[^\s"'<>]+/gi;
const jsonFileSuffixes = [".json", ".jsonc"];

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

// The text a tool call puts into files: the content of a write, the new text of an edit, and the
// added lines of a patch. Not the text that an edit or a patch removes, so the agent may remove
// hidden characters. Null when the call holds no text that this plugin can read.
function newText(tool: string, input: unknown): string | null {
    if (typeof input !== "object" || input === null) {
        return null;
    }
    if (tool === "write" && "content" in input && typeof input.content === "string") {
        return input.content;
    }
    if (tool === "edit" && "newString" in input && typeof input.newString === "string") {
        return input.newString;
    }
    if (tool === "patch" && "patchText" in input && typeof input.patchText === "string") {
        const addedLines = input.patchText.split("\n").filter((line) => line.startsWith("+"));
        return addedLines.join("\n");
    }
    return null;
}

function isJsonFile(filePath: string): boolean {
    const lowerCasePath = filePath.toLowerCase();
    for (const suffix of jsonFileSuffixes) {
        if (lowerCasePath.endsWith(suffix)) {
            return true;
        }
    }
    return false;
}

// JSON may write $ as \u0024 and a slash as \/. The editor reads the decoded text.
function decodedJson(text: string): string {
    let decoded = text.replace(/\\u([0-9a-fA-F]{4})/g, (_escape, hexCode: string) => {
        return String.fromCharCode(parseInt(hexCode, 16));
    });
    decoded = decoded.replaceAll("\\/", "/");
    return decoded;
}

function matchedUrls(text: string, pattern: RegExp, group: number): string[] {
    const urls: string[] = [];
    for (const match of decodedJson(text).matchAll(pattern)) {
        urls.push(match[group]);
    }
    return urls;
}

// The text of a file in the project, or "" when it does not exist yet.
function currentFileText(filePath: string, projectDirectory: string): string {
    try {
        return readFileSync(resolve(projectDirectory, filePath), "utf8");
    } catch (error) {
        let code: unknown = undefined;
        if (error instanceof Error && "code" in error) {
            code = error.code;
        }
        if (code === "ENOENT" || code === "ENOTDIR") {
            return "";
        }
        throw error;
    }
}

// The text of the file after this write or edit, or null when the old text of the edit is not in
// the file as written. The edit tool compares with \n as line break, as this does, and then also
// tries a match that ignores some quote, dash and space variants, which this does not.
function textAfterChange(tool: string, input: unknown, textBefore: string): string | null {
    if (typeof input !== "object" || input === null) {
        return null;
    }
    if (tool === "write" && "content" in input && typeof input.content === "string") {
        return input.content;
    }
    if (tool !== "edit" || !("oldString" in input) || !("newString" in input)) {
        return null;
    }
    if (typeof input.oldString !== "string" || typeof input.newString !== "string") {
        return null;
    }
    // An edit that only changes line endings leaves the text as it is.
    if (input.oldString.replaceAll("\r", "") === input.newString.replaceAll("\r", "")) {
        return textBefore;
    }
    const view = textBefore.replaceAll("\r\n", "\n");
    const oldText = input.oldString.replaceAll("\r\n", "\n");
    const newText = input.newString.replaceAll("\r\n", "\n");
    if (!view.includes(oldText)) {
        return null;
    }
    // A function as replacement, so a "$&" in the new text stays as it is.
    if ("replaceAll" in input && input.replaceAll === true) {
        return view.replaceAll(oldText, () => newText);
    }
    return view.replace(oldText, () => newText);
}

// Returns why the agent may not make this change, or null when it may.
function newSchemaRefusalReason(tool: string, input: unknown, paths: string[], addedText: string, projectDirectory: string): string | null {
    const jsonPaths = paths.filter((filePath) => isJsonFile(filePath));
    if (jsonPaths.length === 0) {
        return null;
    }

    // OpenCode applies a patch with loose matching, so this plugin cannot know the text after it.
    // A patch line is a whole line, so a new URL shows in full in the added lines.
    if (tool === "patch") {
        let patchText = "";
        if (typeof input === "object" && input !== null && "patchText" in input && typeof input.patchText === "string") {
            patchText = input.patchText;
        }
        const removedLines = patchText.split("\n").filter((line) => line.startsWith("-"));
        const removedUrls = matchedUrls(removedLines.join("\n"), urlPattern, 0);
        for (const url of matchedUrls(addedText, urlPattern, 0)) {
            if (!removedUrls.includes(url)) {
                return `this patch adds the URL ${url} while it changes a JSON file, and could make it a "$schema", which an editor on the user's computer may fetch from the internet. Change the JSON file with the edit tool`;
            }
        }
        return null;
    }

    // A write or an edit changes one file.
    const textBefore = currentFileText(jsonPaths[0], projectDirectory);
    const textAfter = textAfterChange(tool, input, textBefore);
    if (textAfter === null) {
        return `this ${tool} call is refused, because its oldString is not in the file exactly as written, so it cannot be checked for a new JSON schema. Copy oldString exactly from the file`;
    }
    const knownUrls = matchedUrls(textBefore, schemaUrlPattern, 1);
    for (const url of matchedUrls(textAfter, schemaUrlPattern, 1)) {
        if (!knownUrls.includes(url)) {
            return `this ${tool} call would add the JSON schema ${url}, which an editor on the user's computer may fetch from the internet when it opens the file. Leave out "$schema": only the user may add it`;
        }
    }
    return null;
}

// The code point of the first character of text, such as U+202E.
function codePointName(text: string): string {
    const codePoint = text.codePointAt(0) ?? 0;
    return `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
}

// Returns why the agent may not write this text, or null when it may.
function hiddenTextRefusalReason(text: string): string | null {
    const hiddenCharacter = text.match(hiddenCharacterPattern);
    if (hiddenCharacter !== null) {
        return `it holds ${codePointName(hiddenCharacter[0])}, a character that hides text or changes the order in which it shows`;
    }
    const variationSelectorRun = text.match(variationSelectorRunPattern);
    if (variationSelectorRun !== null) {
        const count = [...variationSelectorRun[0]].length;
        return `it holds ${count} variation selectors in a row, starting with ${codePointName(variationSelectorRun[0])}, which show nothing and can hide data`;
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

// The protectedFiles of the config, which the CLI sets in compose.yaml. Read at each call: an error
// here then refuses the call, while an error at the start could leave OpenCode without this plugin.
function readUserPatterns(): string[] {
    return JSON.parse(process.env.LOCAL_LLM_PROTECTED_FILES ?? "[]") as string[];
}

// True when the path holds a file or folder that the pattern names, in any letter case, such as
// "LICENSE", "*.sql" or "config/secrets". A * stands for any part of one name.
function matchesUserPattern(pathInProject: string, pattern: string): boolean {
    const escapedParts = pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp(`(^|/)${escapedParts.join("[^/]*")}(/|$)`, "i").test(pathInProject);
}

// Returns why the user does not want this file changed, or null when nothing is said about it. Looks
// at the path itself and at where it leads after each symbolic link. Call it for a path that
// realPathRefusalReason accepted: those links can be followed, and lead into the project.
function userRefusalReason(filePath: string, projectDirectory: string): string | null {
    const pathsInProject = [relative(projectDirectory, resolve(projectDirectory, filePath))];
    for (const writtenPath of writtenPaths(filePath, projectDirectory)) {
        pathsInProject.push(relative(realpathSync.native(projectDirectory), realTargetPath(writtenPath)));
    }
    for (const pattern of readUserPatterns()) {
        if (pathsInProject.some((pathInProject) => matchesUserPattern(pathInProject, pattern))) {
            return `the user protects "${pattern}" in the config of local-llm`;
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
                if (reason === null) {
                    reason = userRefusalReason(filePath, projectDirectory);
                }
                if (reason !== null) {
                    throw new Error(`Permission denied: ${filePath}: ${reason}. Only the user may change it.`);
                }
            }

            // Text this plugin cannot read is refused as well, so hidden characters cannot slip past.
            const text = newText(event.tool, event.input);
            if (text === null) {
                throw new Error(`Permission denied: could not read which text this ${event.tool} call writes`);
            }
            const hiddenTextReason = hiddenTextRefusalReason(text);
            if (hiddenTextReason !== null) {
                throw new Error(`Permission denied: ${paths.join(", ")}: the text this ${event.tool} call adds is refused, because ${hiddenTextReason}. Only the user may write it.`);
            }

            const schemaReason = newSchemaRefusalReason(event.tool, event.input, paths, text, projectDirectory);
            if (schemaReason !== null) {
                throw new Error(`Permission denied: ${paths.join(", ")}: ${schemaReason}.`);
            }
        });
    },
});
