// The message rewriting of acp-path-bridge.ts, in a file of its own so the CLI's
// tests can run it. It runs in the container under Node with type stripping, so
// it holds only erasable TypeScript: no enums, no namespaces, no parameter properties.

import { pathToFileURL } from "node:url";

export interface ProjectDirs {
    linuxProjectsDir: string;
    windowsProjectsDir: string;
}

// The ACP fields that hold a path or a file URI: the project folder and the
// extra folders of a session, file locations, diff paths and file links.
const pathFieldNames = ["cwd", "additionalDirectories", "path", "uri"];

// True when value is folder itself or a path inside it, not a sibling such as
// E:\projects-old.
function isInFolder(value: string, folder: string, ignoreCase: boolean): boolean {
    const head = value.slice(0, folder.length);
    const sameStart = ignoreCase ? head.toLowerCase() === folder.toLowerCase() : head === folder;
    if (!sameStart) {
        return false;
    }
    const nextCharacter = value.charAt(folder.length);
    return nextCharacter === "" || nextCharacter === "/" || nextCharacter === "\\";
}

// On Linux and macOS the container has the projects folder at the same path as
// the host. Then no path changes: a Linux path may hold a backslash, and its
// case matters.
function hasSameFolders(dirs: ProjectDirs): boolean {
    return dirs.linuxProjectsDir === dirs.windowsProjectsDir;
}

// Windows paths ignore case, so e:\projects matches E:\projects. A Windows path
// may also use forward slashes, as in E:/projects/app.
export function toContainerPath(value: string, dirs: ProjectDirs): string {
    if (hasSameFolders(dirs)) {
        return value;
    }
    const windowsDirWithSlashes = dirs.windowsProjectsDir.replaceAll("\\", "/");
    if (isInFolder(value, dirs.windowsProjectsDir, true) || isInFolder(value, windowsDirWithSlashes, true)) {
        const rest = value.slice(dirs.windowsProjectsDir.length).replaceAll("\\", "/");
        return dirs.linuxProjectsDir + rest;
    }

    // A file URI writes a space as %20 and encodes other special characters
    // likewise, so the prefixes are made the same way.
    const windowsUriPrefix = pathToFileURL(dirs.windowsProjectsDir, { windows: true }).href;
    const linuxUriPrefix = pathToFileURL(dirs.linuxProjectsDir, { windows: false }).href;
    if (isInFolder(value, windowsUriPrefix, true)) {
        return linuxUriPrefix + value.slice(windowsUriPrefix.length);
    }
    return value;
}

export function toWindowsPath(value: string, dirs: ProjectDirs): string {
    if (hasSameFolders(dirs)) {
        return value;
    }
    if (isInFolder(value, dirs.linuxProjectsDir, false)) {
        const rest = value.slice(dirs.linuxProjectsDir.length).replaceAll("/", "\\");
        return dirs.windowsProjectsDir + rest;
    }

    const windowsUriPrefix = pathToFileURL(dirs.windowsProjectsDir, { windows: true }).href;
    const linuxUriPrefix = pathToFileURL(dirs.linuxProjectsDir, { windows: false }).href;
    if (isInFolder(value, linuxUriPrefix, false)) {
        return windowsUriPrefix + value.slice(linuxUriPrefix.length);
    }
    return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ACP lets the agent ask the editor to read and write files (fs) and to run
// commands in a terminal (terminal). The editor does that on the host, outside
// the container. Without these two in the editor's initialize request, OpenCode
// uses its own tools, inside the container. _meta holds the editor's extensions,
// such as Zed's terminal output, which the editor renders on the host. Returns a
// copy; the rest of the message stays as it is.
export function withoutHostCapabilities(message: unknown): unknown {
    if (!isRecord(message) || message.method !== "initialize") {
        return message;
    }
    const params = message.params;
    if (!isRecord(params) || !isRecord(params.clientCapabilities)) {
        return message;
    }
    const capabilities = { ...params.clientCapabilities };
    delete capabilities.fs;
    delete capabilities.terminal;
    delete capabilities._meta;
    return { ...message, params: { ...params, clientCapabilities: capabilities } };
}

// The editor may give the agent MCP servers of its own in session/new, session/load,
// session/resume and session/fork, as Zed does with the servers in its settings. OpenCode would
// start a server with a command in this container without asking, and try to reach one with a
// URL, which fails without internet. Each server that works adds its tools to every request to
// the model. The list is emptied in every request that has one, so the agent keeps only its own
// tools. session/new and session/load require the field, so it stays, empty. Returns a copy.
export function withoutEditorMcpServers(message: unknown): unknown {
    if (!isRecord(message)) {
        return message;
    }
    const params = message.params;
    if (!isRecord(params) || !Array.isArray(params.mcpServers)) {
        return message;
    }
    return { ...message, params: { ...params, mcpServers: [] } };
}

// Rewrites the strings in the path fields of a message. fieldName is the name
// of the field that holds value. The items of a list belong to the field that
// holds the list, as in additionalDirectories.
function rewritePathFields(value: unknown, fieldName: string, rewrite: (text: string) => string): unknown {
    if (typeof value === "string") {
        if (pathFieldNames.includes(fieldName)) {
            return rewrite(value);
        }
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => rewritePathFields(item, fieldName, rewrite));
    }
    if (value !== null && typeof value === "object") {
        const result: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) {
            result[key] = rewritePathFields(item, key, rewrite);
        }
        return result;
    }
    return value;
}

export function rewritePaths(message: unknown, rewrite: (text: string) => string): unknown {
    return rewritePathFields(message, "", rewrite);
}

export interface MessagePathRewriter {
    toAgent(message: unknown): unknown;
    toEditor(message: unknown): unknown;
}

// Under WSL the editor can run on Windows, which names a file E:\projects\app, or in WSL, which
// names it /mnt/e/projects/app. The agent has to answer with the names that the editor uses. So
// with editorMayUseLinuxPaths, the editor gets Windows paths only after it has sent one itself.
export function createPathRewriter(dirs: ProjectDirs, editorMayUseLinuxPaths: boolean): MessagePathRewriter {
    let editorUsesWindowsPaths = !editorMayUseLinuxPaths;

    function pathToAgent(path: string): string {
        const containerPath = toContainerPath(path, dirs);
        if (containerPath !== path) {
            editorUsesWindowsPaths = true;
        }
        return containerPath;
    }

    function pathToEditor(path: string): string {
        if (!editorUsesWindowsPaths) {
            return path;
        }
        return toWindowsPath(path, dirs);
    }

    return {
        toAgent: (message) => rewritePaths(message, pathToAgent),
        toEditor: (message) => rewritePaths(message, pathToEditor),
    };
}

// Reads one ACP line as a message, passes it through rewriteMessage and returns
// the result as a line.
export function rewriteLine(line: string, rewriteMessage: (message: unknown) => unknown): string {
    let message: unknown;
    try {
        message = JSON.parse(line);
    } catch (error) {
        // ACP sends only JSON, so this is unexpected. Pass it on unchanged and
        // let the other side report it.
        console.error(`acp-path-bridge: passing on a line that is not JSON (${String(error)}): ${line.slice(0, 200)}`);
        return line;
    }
    return JSON.stringify(rewriteMessage(message));
}
