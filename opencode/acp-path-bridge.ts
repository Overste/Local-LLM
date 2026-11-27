#!/usr/bin/env node
// Runs between Zed on Windows and OpenCode in this container:
//   acp-path-bridge.ts opencode acp
//
// Zed and OpenCode talk ACP: one JSON-RPC message per line on stdin and stdout.
// Zed names files by their Windows path (E:\projects\app), while the container
// has the same folder at PROJECTS_DIR (/mnt/e/projects/app). This rewrites the
// ACP fields that hold a path or a file URI under the projects folder, in both
// directions. Every other string is text or file content and stays as it is.

import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { pathToFileURL } from "node:url";

// The ACP fields that hold a path or a file URI: the project folder and the
// extra folders of a session, file locations, diff paths and file links.
const pathFieldNames = ["cwd", "additionalDirectories", "path", "uri"];

const linuxProjectsDir = withoutTrailingSlash(process.env.PROJECTS_DIR ?? "");
const windowsProjectsDir = withoutTrailingSlash(process.env.WINDOWS_PROJECTS_DIR ?? "");
const [command, ...commandArgs] = process.argv.slice(2);

if (linuxProjectsDir === "" || windowsProjectsDir === "") {
    console.error(
        `acp-path-bridge: PROJECTS_DIR ("${linuxProjectsDir}") and WINDOWS_PROJECTS_DIR ("${windowsProjectsDir}") must both be set. Start it through bin/opencode.sh under WSL.`,
    );
    process.exit(1);
}
if (command === undefined) {
    console.error("acp-path-bridge: no command given, for example: acp-path-bridge.ts opencode acp");
    process.exit(1);
}

// Zed writes a Windows file URI as file:///E:/projects/app. A file URI writes
// a space as %20 and encodes other special characters likewise, so the
// prefixes are made the same way.
const windowsUriPrefix = pathToFileURL(windowsProjectsDir, { windows: true }).href;
const linuxUriPrefix = pathToFileURL(linuxProjectsDir, { windows: false }).href;

function withoutTrailingSlash(path: string): string {
    return path.replace(/[\\/]+$/, "");
}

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

// Windows paths ignore case, so e:\projects matches E:\projects.
function toContainerPath(value: string): string {
    if (isInFolder(value, windowsProjectsDir, true)) {
        const rest = value.slice(windowsProjectsDir.length).replaceAll("\\", "/");
        return linuxProjectsDir + rest;
    }
    if (isInFolder(value, windowsUriPrefix, true)) {
        return linuxUriPrefix + value.slice(windowsUriPrefix.length);
    }
    return value;
}

function toWindowsPath(value: string): string {
    if (isInFolder(value, linuxProjectsDir, false)) {
        const rest = value.slice(linuxProjectsDir.length).replaceAll("/", "\\");
        return windowsProjectsDir + rest;
    }
    if (isInFolder(value, linuxUriPrefix, false)) {
        return windowsUriPrefix + value.slice(linuxUriPrefix.length);
    }
    return value;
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

function rewriteLine(line: string, rewrite: (text: string) => string): string {
    let message: unknown;
    try {
        message = JSON.parse(line);
    } catch (error) {
        // ACP sends only JSON, so this is unexpected. Pass it on unchanged and
        // let the other side report it.
        console.error(`acp-path-bridge: passing on a line that is not JSON (${String(error)}): ${line.slice(0, 200)}`);
        return line;
    }
    return JSON.stringify(rewritePathFields(message, "", rewrite));
}

// Calls handleLine for each line of the stream, and handleEnd after the last
// one. Only "\n" ends a line. Node's readline also ends a line at U+2028 and
// U+2029, which a JSON string may hold as they are, so it would cut such a
// message in two.
function readLines(stream: Readable, handleLine: (line: string) => void, handleEnd: () => void): void {
    let unfinishedLine = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
        const lines = (unfinishedLine + chunk).split("\n");
        // The last part has no "\n" yet: it waits for the next chunk.
        unfinishedLine = lines.pop() ?? "";
        for (const line of lines) {
            handleLine(line);
        }
    });
    stream.on("end", () => {
        if (unfinishedLine !== "") {
            handleLine(unfinishedLine);
        }
        handleEnd();
    });
}

const child = spawn(command, commandArgs, { stdio: ["pipe", "pipe", "inherit"] });

child.on("error", (error) => {
    console.error(`acp-path-bridge: could not start "${command}": ${error.message}`);
    process.exit(1);
});
child.on("close", (exitCode) => {
    // process.exit() would drop output that is still on its way to Zed. So set
    // the exit code and stop reading: Node then ends once stdout is empty.
    process.exitCode = exitCode ?? 1;
    process.stdin.destroy();
});

// This script is the container's main process, which ignores SIGTERM unless it
// handles it. Pass a stop on to OpenCode, which then closes and ends us too.
process.on("SIGTERM", () => child.kill("SIGTERM"));
process.on("SIGINT", () => child.kill("SIGINT"));

readLines(
    process.stdin,
    (line) => {
        child.stdin.write(rewriteLine(line, toContainerPath) + "\n");
    },
    () => {
        child.stdin.end();
    },
);

readLines(
    child.stdout,
    (line) => {
        process.stdout.write(rewriteLine(line, toWindowsPath) + "\n");
    },
    () => {
        // Nothing to do: the "close" event of OpenCode above ends this script.
    },
);
