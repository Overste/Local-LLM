#!/usr/bin/env node
// Runs between the editor and OpenCode in this container, on every OS:
//   acp-path-bridge.ts opencode acp
//
// The editor and OpenCode talk ACP: one JSON-RPC message per line on stdin and
// stdout. The bridge does four things:
// - It removes the fs and terminal capabilities from the editor's initialize
//   request. With them, OpenCode would have the editor read and write files and
//   run commands on the host, outside the container.
// - It empties the list of the editor's own MCP servers in each session request,
//   which OpenCode would start or reach without asking.
// - On Windows the editor names files by their Windows path (E:\projects\app),
//   while the container has the same folder at PROJECTS_DIR (/projects/app). The
//   bridge rewrites the ACP fields that hold a path or a file URI under the
//   projects folder, in both directions. Every other string is text or file
//   content and stays as it is. On Linux and macOS both folders are the same, so
//   no path changes. Under WSL the editor can run on Windows or in WSL: see
//   createPathRewriter.
// - It refuses a project outside the projects folder, with an error that says so.

import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import {
    createPathRewriter,
    projectOutsideError,
    rewriteLine,
    withoutEditorMcpServers,
    withoutHostCapabilities,
} from "./acp-path-rewrite.ts";
import type { ProjectDirs } from "./acp-path-rewrite.ts";

function withoutTrailingSlash(path: string): string {
    return path.replace(/[\\/]+$/, "");
}

const linuxProjectsDir = withoutTrailingSlash(process.env.PROJECTS_DIR ?? "");
const windowsProjectsDir = withoutTrailingSlash(process.env.WINDOWS_PROJECTS_DIR ?? "");
const [command, ...commandArgs] = process.argv.slice(2);

if (linuxProjectsDir === "" || windowsProjectsDir === "") {
    console.error(
        `acp-path-bridge: PROJECTS_DIR ("${linuxProjectsDir}") and WINDOWS_PROJECTS_DIR ("${windowsProjectsDir}") must both be set. Start it through: local-llm acp`,
    );
    process.exit(1);
}
if (command === undefined) {
    console.error("acp-path-bridge: no command given, for example: acp-path-bridge.ts opencode acp");
    process.exit(1);
}

const dirs: ProjectDirs = { linuxProjectsDir, windowsProjectsDir };
const pathRewriter = createPathRewriter(dirs, process.env.EDITOR_MAY_USE_LINUX_PATHS === "yes");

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

// From the editor to OpenCode.
readLines(
    process.stdin,
    (line) => {
        let refusal: Record<string, unknown> | null = null;
        const rewrittenLine = rewriteLine(line, (message) => {
            const withoutCapabilities = withoutHostCapabilities(message);
            const messageForContainer = withoutEditorMcpServers(withoutCapabilities);
            const messageWithContainerPaths = pathRewriter.toAgent(messageForContainer);
            refusal = projectOutsideError(messageWithContainerPaths, dirs);
            return messageWithContainerPaths;
        });
        if (refusal !== null) {
            process.stdout.write(JSON.stringify(refusal) + "\n");
            return;
        }
        child.stdin.write(rewrittenLine + "\n");
    },
    () => {
        child.stdin.end();
    },
);

// From OpenCode to the editor.
readLines(
    child.stdout,
    (line) => {
        const rewrittenLine = rewriteLine(line, (message) => pathRewriter.toEditor(message));
        process.stdout.write(rewrittenLine + "\n");
    },
    () => {
        // Nothing to do: the "close" event of OpenCode above ends this script.
    },
);
