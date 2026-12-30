import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { currentHost, type HostInfo } from "../src/host.ts";
import { addToJetBrains, readJetBrainsState } from "../src/ui/jetbrains.ts";
import { catchHarnessError } from "./hosts.ts";

const PROGRAM = "/usr/local/bin/local-llm";
const AGENT_NAME = "OpenCode (local-llm)";
const NOW = new Date("2026-12-30T15:04:05.678Z");

let homeDir: string;
let host: HostInfo;
let filePath: string;

beforeEach(() => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "jetbrains-test-"));
    host = { ...currentHost(), homeDir, env: {} };
    filePath = path.join(homeDir, ".jetbrains", "acp.json");
});

afterEach(() => {
    fs.rmSync(homeDir, { recursive: true, force: true });
});

function writeFile(text: string): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text);
}

function readAgents(): Record<string, unknown> {
    return JSON.parse(fs.readFileSync(filePath, "utf8")).agent_servers;
}

test("without a file, it makes the file and needs no backup", () => {
    expect(readJetBrainsState(host, PROGRAM)).toBe("no-file");
    expect(addToJetBrains(host, PROGRAM, NOW)).toEqual({ backupPath: null });
    expect(readAgents()).toEqual({ [AGENT_NAME]: { command: PROGRAM, args: ["acp"] } });
    expect(readJetBrainsState(host, PROGRAM)).toBe("added");
});

test("the other agents and settings stay, and the old file is kept as a backup", () => {
    const before = JSON.stringify({ default_mcp_settings: { use_idea_mcp: true }, agent_servers: { Other: { command: "other", args: [] } } });
    writeFile(before);
    expect(readJetBrainsState(host, PROGRAM)).toBe("not-added");

    const { backupPath } = addToJetBrains(host, PROGRAM, NOW);
    expect(backupPath).toBe(`${filePath}.backup-2026-12-30T15-04-05-678Z`);
    expect(fs.readFileSync(backupPath!, "utf8")).toBe(before);
    expect(readAgents()).toEqual({ Other: { command: "other", args: [] }, [AGENT_NAME]: { command: PROGRAM, args: ["acp"] } });
    expect(JSON.parse(fs.readFileSync(filePath, "utf8")).default_mcp_settings).toEqual({ use_idea_mcp: true });
});

test("an older path of Local-LLM is replaced, and what the user added to it stays", () => {
    writeFile(JSON.stringify({ agent_servers: { [AGENT_NAME]: { command: "/old/local-llm", args: ["acp"], env: { A: "1" } } } }));
    expect(readJetBrainsState(host, PROGRAM)).toBe("not-added");
    addToJetBrains(host, PROGRAM, NOW);
    expect(readAgents()).toEqual({ [AGENT_NAME]: { command: PROGRAM, args: ["acp"], env: { A: "1" } } });
});

// An IDE on Windows reads the file in the home folder of Windows, not this one.
test("in WSL, it leaves the file to the user", () => {
    const wslHost: HostInfo = { ...host, os: "linux", env: { ...host.env, WSL_DISTRO_NAME: "Ubuntu" } };
    expect(readJetBrainsState(wslHost, PROGRAM)).toBe("wsl");
    expect(catchHarnessError(() => addToJetBrains(wslHost, PROGRAM, NOW)).what).toContain("WSL");
    expect(fs.existsSync(filePath)).toBe(false);
});

test("an empty file is filled", () => {
    writeFile("\n");
    addToJetBrains(host, PROGRAM, NOW);
    expect(readJetBrainsState(host, PROGRAM)).toBe("added");
});

test("a file that it cannot read stays as it is", () => {
    for (const text of ["{ // a comment\n}", "[]", '{"agent_servers": []}']) {
        writeFile(text);
        expect(readJetBrainsState(host, PROGRAM)).toBe("unreadable");
        expect(catchHarnessError(() => addToJetBrains(host, PROGRAM, NOW)).fix).toContain("yourself");
        expect(fs.readFileSync(filePath, "utf8")).toBe(text);
        expect(fs.readdirSync(path.dirname(filePath))).toEqual(["acp.json"]);
    }
});
