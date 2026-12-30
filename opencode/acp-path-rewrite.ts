// The message rewriting of acp-path-bridge.ts, in a file of its own so the CLI's
// tests can run it. It runs in the container under Node with type stripping, so
// it holds only erasable TypeScript: no enums, no namespaces, no parameter properties.

import { posix } from "node:path";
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

// Windows knows the files of a WSL distro under both names. wslpath gives one of them, and the
// editor may use the other.
const WSL_SHARE_NAMES = ["\\\\wsl.localhost\\", "\\\\wsl$\\"];

function namesOnWindows(windowsProjectsDir: string): string[] {
    for (const shareName of WSL_SHARE_NAMES) {
        if (isInFolder(windowsProjectsDir, shareName.slice(0, -1), true)) {
            const pathInShare = windowsProjectsDir.slice(shareName.length);
            return WSL_SHARE_NAMES.map((name) => name + pathInShare);
        }
    }
    return [windowsProjectsDir];
}

// Under WSL the editor can run on Windows, which names a file E:\projects\app, or in WSL, which
// names it /mnt/e/projects/app. The agent has to answer with the names that the editor uses. So
// with editorMayUseLinuxPaths, the editor gets Windows paths only after it has sent one itself.
// They start with the name of the projects folder that the editor used last.
export function createPathRewriter(dirs: ProjectDirs, editorMayUseLinuxPaths: boolean): MessagePathRewriter {
    const possibleDirs = namesOnWindows(dirs.windowsProjectsDir).map((windowsProjectsDir) => ({ ...dirs, windowsProjectsDir }));
    let editorUsesWindowsPaths = !editorMayUseLinuxPaths;
    let editorDirs = dirs;

    function pathToAgent(path: string): string {
        for (const candidate of possibleDirs) {
            const containerPath = toContainerPath(path, candidate);
            if (containerPath !== path) {
                editorUsesWindowsPaths = true;
                editorDirs = candidate;
                return containerPath;
            }
        }
        return path;
    }

    function pathToEditor(path: string): string {
        if (!editorUsesWindowsPaths) {
            return path;
        }
        return toWindowsPath(path, editorDirs);
    }

    return {
        toAgent: (message) => rewritePaths(message, pathToAgent),
        toEditor: (message) => rewritePaths(message, pathToEditor),
    };
}

// The requests that open a project, with its folder in params.cwd.
const OPEN_PROJECT_METHODS = ["session/new", "session/load", "session/resume", "session/fork"];

// The JSON-RPC error code "Invalid params".
const INVALID_PARAMS = -32602;

// The container has no folder outside the projects folder, and OpenCode does not say so in a way
// that helps. Returns the error for the editor, or null when the message may go on to OpenCode.
// message has its container paths already.
export function projectOutsideError(message: unknown, dirs: ProjectDirs): Record<string, unknown> | null {
    if (!isRecord(message) || !isRecord(message.params)) {
        return null;
    }
    const folder = message.params.cwd;
    if (!OPEN_PROJECT_METHODS.includes(String(message.method)) || typeof folder !== "string") {
        return null;
    }
    // normalize resolves "..", which could lead out of the folder.
    if (isInFolder(posix.normalize(folder), dirs.linuxProjectsDir, false)) {
        return null;
    }

    let projectsFolder = dirs.windowsProjectsDir;
    if (!hasSameFolders(dirs) && dirs.linuxProjectsDir !== "/projects") {
        projectsFolder = `${dirs.windowsProjectsDir} (in WSL: ${dirs.linuxProjectsDir})`;
    }
    const text = `Local-LLM cannot open ${folder}: it sees only the projects in ${projectsFolder}. Move the project to that folder, or change the projects folder with: local-llm ui`;
    return { jsonrpc: "2.0", id: message.id, error: { code: INVALID_PARAMS, message: text } };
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
