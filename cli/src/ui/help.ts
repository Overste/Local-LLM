import path from "node:path";
import { editorSnippets } from "../editors.ts";
import type { HostInfo } from "../host.ts";
import { runsFromSource } from "../prepare.ts";
import { readJetBrainsState, type JetBrainsState } from "./jetbrains.ts";
import { runsInWsl } from "./open-browser.ts";

export interface EditorHelp {
    editor: string;
    settingsFile: string;
    snippet: string;
}

export interface UiHelp {
    editors: EditorHelp[];
    // An editor on Windows sends Windows paths, which the agent in WSL does not know.
    runsInWsl: boolean;
    // Whether the file of JetBrains has the agent already.
    jetBrains: JetBrainsState;
}

// The program that an editor starts. From source, process.execPath is Bun, so then it is the script
// that starts Local-LLM with Bun.
export function programPath(): string {
    if (runsFromSource()) {
        return path.resolve(import.meta.dir, "..", "..", "..", "bin", "local-llm");
    }
    return process.execPath;
}

export function readHelp(host: HostInfo): UiHelp {
    const editors = editorSnippets(programPath(), host)
        // The page explains the terminal itself.
        .filter((entry) => entry.editor !== "Terminal")
        .map(({ editor, settingsFile, snippet }) => ({ editor, settingsFile, snippet }));
    return { editors, runsInWsl: runsInWsl(host), jetBrains: readJetBrainsState(host, programPath()) };
}
