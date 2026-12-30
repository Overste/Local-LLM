import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseConfig, saveConfig } from "../src/config.ts";
import type { HostInfo } from "../src/host.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { readOllama } from "../src/ui/ollama.ts";
import { describeOllama } from "../ui/ollama-text.js";
import { linuxHost } from "./hosts.ts";

let tempDir = "";
let host: HostInfo;

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ui-ollama-test-"));
    host = { os: "linux", homeDir: linuxHost.homeDir, env: { XDG_CONFIG_HOME: tempDir, XDG_DATA_HOME: tempDir } };
    writeConfig({});
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

function writeConfig(changes: Record<string, unknown>): void {
    const value = {
        projectsDir: "/srv/projects",
        model: { serverKind: "ollama", port: 11434, name: "agent", contextTokens: 32768, ollamaBase: "gemma4:e4b" },
        tunnel: null,
        rulesFile: null,
        timeZone: "UTC",
        ...changes,
    };
    saveConfig(host, parseConfig(value, "config.json", host));
}

const nothingFound: CommandRunner = () => ({ status: 1, stdout: "", stderr: "" });

function containerWith(env: string[]): CommandRunner {
    return (_command, args) => {
        const stdout = args[0] === "ps" ? "my-ollama\n" : JSON.stringify(env);
        return { status: 0, stdout, stderr: "" };
    };
}

function describeContainerWith(env: string[]) {
    return describeOllama(readOllama(host, containerWith(["PATH=/bin", ...env])));
}

test("the settings of an Ollama container are read, and nothing else of its environment", () => {
    const runner = containerWith(["PATH=/bin", "SECRET=x", "OLLAMA_KV_CACHE_TYPE=q8_0"]);
    expect(readOllama(host, runner)).toEqual({
        place: "container",
        containerName: "my-ollama",
        values: { OLLAMA_KV_CACHE_TYPE: "q8_0", OLLAMA_FLASH_ATTENTION: null, OLLAMA_NUM_PARALLEL: null, OLLAMA_MAX_LOADED_MODELS: null },
    });
});

test("settings that cannot be read are not shown as the defaults", () => {
    const dockerFails: CommandRunner = (_command, args) => ({ status: args[0] === "ps" ? 0 : 1, stdout: args[0] === "ps" ? "my-ollama\n" : "", stderr: "" });
    for (const runner of [nothingFound, dockerFails]) {
        const ollama = readOllama(host, runner);
        expect(ollama?.place).toBe("unknown");
        expect(describeOllama(ollama).rows).toEqual([]);
    }
});

// On Windows this test gives a Linux host a Windows path, which the config refuses.
test.skipIf(process.platform === "win32")("Ollama on another computer and another server have no settings to read", () => {
    writeConfig({ tunnel: { sshHost: "ann@gpu-pc", sshKey: "/home/ann/key", useAgent: false } });
    expect(readOllama(host, nothingFound)?.place).toBe("elsewhere");
    writeConfig({ model: { serverKind: "openai-compatible", port: 1234, name: "m", contextTokens: 32768, ollamaBase: null } });
    expect(readOllama(host, nothingFound)).toBeNull();
});

test("good settings give no advice", () => {
    const description = describeContainerWith(["OLLAMA_KV_CACHE_TYPE=q8_0", "OLLAMA_FLASH_ATTENTION=1"]);
    expect(description.rows.every((row) => row.isGood && row.advice === "")).toBe(true);
    expect(description.command).toBe("");
});

test("the advice names only the settings that can be better", () => {
    const description = describeContainerWith(["OLLAMA_FLASH_ATTENTION=false", "OLLAMA_NUM_PARALLEL=4"]);
    expect(description.command).toBe("-e OLLAMA_KV_CACHE_TYPE=q8_0 -e OLLAMA_FLASH_ATTENTION=1 -e OLLAMA_NUM_PARALLEL=1");
    expect(description.note).toContain("my-ollama");
    expect(description.rows[2].advice).toContain("4 keer");
});

test("on Windows the advice is a command for the user's environment", () => {
    const values = { OLLAMA_KV_CACHE_TYPE: null, OLLAMA_FLASH_ATTENTION: null, OLLAMA_NUM_PARALLEL: null, OLLAMA_MAX_LOADED_MODELS: null };
    expect(describeOllama({ place: "windows", containerName: null, values }).command).toBe("setx OLLAMA_KV_CACHE_TYPE q8_0");
});
