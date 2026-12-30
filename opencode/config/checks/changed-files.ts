// Which files a tool call of the agent changed, and how many lines.

import { resolve as resolvePath } from "node:path";

const toolsThatChangeFiles = ["edit", "write", "patch"];

// Each file in the text of a patch, after a line such as "*** Update File: src/pump.php".
const patchPathPattern = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;
const patchChangedLinePattern = /^[+-]/gm;

export interface FileChange {
    paths: string[];
    lines: number;
}

function textField(input: object, name: string): string {
    const value = (input as Record<string, unknown>)[name];
    return typeof value === "string" ? value : "";
}

function countLines(text: string): number {
    if (text === "") {
        return 0;
    }
    return text.replace(/\n$/, "").split("\n").length;
}

// null for a tool that changes no file.
export function changeOfToolCall(tool: string, input: unknown, directory: string): FileChange | null {
    if (!toolsThatChangeFiles.includes(tool)) {
        return null;
    }
    if (typeof input !== "object" || input === null) {
        return { paths: [], lines: 0 };
    }

    if (tool === "patch") {
        const patchText = textField(input, "patchText");
        const paths: string[] = [];
        for (const match of patchText.matchAll(patchPathPattern)) {
            paths.push(resolvePath(directory, match[1].trim()));
        }
        return { paths, lines: (patchText.match(patchChangedLinePattern) ?? []).length };
    }

    const filePath = textField(input, "path");
    const paths = filePath === "" ? [] : [resolvePath(directory, filePath)];
    if (tool === "write") {
        return { paths, lines: countLines(textField(input, "content")) };
    }
    const removedLines = countLines(textField(input, "oldString"));
    const addedLines = countLines(textField(input, "newString"));
    return { paths, lines: Math.max(removedLines, addedLines) };
}
