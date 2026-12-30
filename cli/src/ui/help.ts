import path from "node:path";
import { editorSnippets, windowsEditorSnippets } from "../editors.ts";
import type { EditorSnippet } from "../editors.ts";
import type { HostInfo } from "../host.ts";
import { runsFromSource } from "../prepare.ts";
import { wslDistro } from "../wsl.ts";

export interface EditorHelp {
    editor: string;
    settingsFile: string;
    snippet: string;
}

export interface UiHelp {
    editors: EditorHelp[];
    // The settings for an editor on Windows when Local-LLM runs in WSL. Outside WSL it is empty.
    windowsEditors: EditorHelp[];
}

// The program that an editor starts. From source, process.execPath is Bun, so then it is the script
// that starts Local-LLM with Bun.
export function programPath(): string {
    if (runsFromSource()) {
        return path.resolve(import.meta.dir, "..", "..", "..", "bin", "local-llm");
    }
    return process.execPath;
}

function editorHelp({ editor, settingsFile, snippet }: EditorSnippet): EditorHelp {
    return { editor, settingsFile, snippet };
}

export function readHelp(host: HostInfo): UiHelp {
    const editors = editorSnippets(programPath(), host)
        // The page explains the terminal itself.
        .filter((entry) => entry.editor !== "Terminal")
        .map(editorHelp);

    const distro = wslDistro(host);
    if (distro === null) {
        return { editors, windowsEditors: [] };
    }
    return { editors, windowsEditors: windowsEditorSnippets(programPath(), distro).map(editorHelp) };
}
