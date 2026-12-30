// Adds the agent to the file in which JetBrains IDEs keep their agents. The page asks the user first.
import fs from "node:fs";
import path from "node:path";
import { isRecord } from "../config.ts";
import { agentDisplayName, jetBrainsAgent, jetBrainsFile } from "../editors.ts";
import type { HostInfo } from "../host.ts";
import { HarnessError } from "../output.ts";
import { runsInWsl } from "./open-browser.ts";

export type JetBrainsState = "no-file" | "not-added" | "added" | "unreadable" | "wsl";

export interface JetBrainsChange {
    // The copy of the old file. Null when there was no file.
    backupPath: string | null;
}

interface JetBrainsSettings {
    agent_servers: Record<string, unknown>;
}

function readText(filePath: string): string | null {
    try {
        return fs.readFileSync(filePath, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
}

// Null when text is no JSON object with a place for agents, such as a file with comments.
function parseSettings(text: string): JetBrainsSettings | null {
    if (text.trim() === "") {
        return { agent_servers: {} };
    }
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return null;
    }
    if (!isRecord(value)) {
        return null;
    }
    const agents = value.agent_servers ?? {};
    if (!isRecord(agents)) {
        return null;
    }
    return { ...value, agent_servers: agents };
}

export function readJetBrainsState(host: HostInfo, programPath: string): JetBrainsState {
    // The IDE usually runs on Windows then, and reads the file in the home folder of Windows.
    if (runsInWsl(host)) {
        return "wsl";
    }
    let text: string | null;
    try {
        text = readText(jetBrainsFile(host));
    } catch {
        return "unreadable";
    }
    if (text === null) {
        return "no-file";
    }
    const settings = parseSettings(text);
    if (settings === null) {
        return "unreadable";
    }
    const current = settings.agent_servers[agentDisplayName()];
    const wanted = jetBrainsAgent(programPath);
    const isAdded =
        isRecord(current) && current.command === wanted.command && JSON.stringify(current.args) === JSON.stringify(wanted.args);
    return isAdded ? "added" : "not-added";
}

export function addToJetBrains(host: HostInfo, programPath: string, now: Date): JetBrainsChange {
    if (runsInWsl(host)) {
        throw new HarnessError("Local-LLM runs in WSL, and an IDE on Windows reads another file", "add the agent to the file of your IDE yourself");
    }
    const filePath = jetBrainsFile(host);
    const text = readText(filePath);
    const settings = parseSettings(text ?? "");
    if (settings === null) {
        throw new HarnessError(`${filePath} is not plain JSON with a list of agents`, "add the agent to it yourself");
    }

    let backupPath: string | null = null;
    if (text !== null) {
        // A colon is not allowed in a file name on Windows.
        backupPath = `${filePath}.backup-${now.toISOString().replace(/[:.]/g, "-")}`;
        fs.copyFileSync(filePath, backupPath, fs.constants.COPYFILE_EXCL);
    }

    const name = agentDisplayName();
    const current = settings.agent_servers[name];
    const kept = isRecord(current) ? current : {};
    settings.agent_servers[name] = { ...kept, ...jetBrainsAgent(programPath) };
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, `${JSON.stringify(settings, null, 4)}\n`);
    return { backupPath };
}
