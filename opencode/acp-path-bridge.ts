#!/usr/bin/env node
// Runs between Zed on Windows and OpenCode in this container:
//   acp-path-bridge.ts opencode acp
//
// Zed and OpenCode talk ACP: one JSON-RPC message per line on stdin and stdout.
// Zed names files by their Windows path (E:\projects\app), while the container
// has the same folder at PROJECTS_DIR (/mnt/e/projects/app). This rewrites each
// JSON string that is a whole path or file URI under the projects folder, in
// both directions. Running text and file contents are left alone.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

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

// Zed writes a Windows file URI as file:///E:/projects/app.
const windowsUriPrefix = "file:///" + windowsProjectsDir.replaceAll("\\", "/");
const linuxUriPrefix = "file://" + linuxProjectsDir;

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

function rewriteStrings(value: unknown, rewrite: (text: string) => string): unknown {
    if (typeof value === "string") {
        return rewrite(value);
    }
    if (Array.isArray(value)) {
        return value.map((item) => rewriteStrings(item, rewrite));
    }
    if (value !== null && typeof value === "object") {
        const result: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) {
            result[key] = rewriteStrings(item, rewrite);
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
    return JSON.stringify(rewriteStrings(message, rewrite));
}

const child = spawn(command, commandArgs, { stdio: ["pipe", "pipe", "inherit"] });

child.on("error", (error) => {
    console.error(`acp-path-bridge: could not start "${command}": ${error.message}`);
    process.exit(1);
});
child.on("close", (exitCode) => {
    process.exit(exitCode ?? 1);
});

// This script is the container's main process, which ignores SIGTERM unless it
// handles it. Pass a stop on to OpenCode, which then closes and ends us too.
process.on("SIGTERM", () => child.kill("SIGTERM"));
process.on("SIGINT", () => child.kill("SIGINT"));

const linesFromZed = createInterface({ input: process.stdin, crlfDelay: Infinity });
linesFromZed.on("line", (line) => {
    child.stdin.write(rewriteLine(line, toContainerPath) + "\n");
});
linesFromZed.on("close", () => {
    child.stdin.end();
});

const linesFromOpenCode = createInterface({ input: child.stdout, crlfDelay: Infinity });
linesFromOpenCode.on("line", (line) => {
    process.stdout.write(rewriteLine(line, toWindowsPath) + "\n");
});
