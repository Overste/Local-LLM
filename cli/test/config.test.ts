import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyOverride, loadConfig, opencodeContextTokens, parseConfig, saveConfig } from "../src/config.ts";
import { catchHarnessError, linuxHost, windowsHost } from "./hosts.ts";

const validConfig = {
    projectsDir: "/home/ann/Projects",
    model: { serverKind: "ollama" as const, port: 11434, name: "agent", contextTokens: 65536, ollamaBase: "qwen3.6:27b" },
    tunnel: null,
    rulesFile: null,
    timeZone: "Europe/Amsterdam",
};

let emptyTempDir = "";

beforeEach(() => {
    emptyTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "config-test-"));
});

afterEach(() => {
    fs.rmSync(emptyTempDir, { recursive: true, force: true });
});

test("a valid config parses unchanged", () => {
    expect(parseConfig(validConfig, "config.json", linuxHost)).toEqual(validConfig);
});

test("an invalid port names the source and the field", () => {
    const config = { ...validConfig, model: { ...validConfig.model, port: 70000 } };
    expect(() => parseConfig(config, "/x/config.json", linuxHost)).toThrow(/\/x\/config\.json.*model\.port/);
});

test("a relative projects folder is refused", () => {
    expect(() => parseConfig({ ...validConfig, projectsDir: "Projects" }, "config.json", linuxHost)).toThrow(
        /projectsDir/,
    );
});

test("the SSH agent is refused on Windows", () => {
    const config = {
        ...validConfig,
        projectsDir: "E:\\projects",
        tunnel: { sshHost: "ann@gpu", sshKey: "C:\\Users\\ann\\.ssh\\id_ed25519", useAgent: true },
    };
    const error = catchHarnessError(() => parseConfig(config, "config.json", windowsHost));
    expect(error.what).toContain("tunnel.useAgent");
    expect(error.fix).toContain("set tunnel.useAgent to false");
});

test("an override changes only the fields it names", () => {
    const base = parseConfig(validConfig, "config.json", linuxHost);
    const result = applyOverride(base, { model: { ollamaBase: "qwen3.8:27b" } }, "eval.json", linuxHost);
    expect(result.model.ollamaBase).toBe("qwen3.8:27b");
    expect(result.model.contextTokens).toBe(65536);
});

test("an override result is validated again", () => {
    const base = parseConfig(validConfig, "config.json", linuxHost);
    expect(() => applyOverride(base, { model: { port: 0 } }, "eval.json", linuxHost)).toThrow(/eval\.json.*model\.port/);
});

test("OpenCode gets three quarters of the context", () => {
    expect(opencodeContextTokens(parseConfig(validConfig, "config.json", linuxHost))).toBe(49152);
});

test("a missing config file says to run setup", () => {
    const host = { ...linuxHost, env: { XDG_CONFIG_HOME: emptyTempDir } };
    const error = catchHarnessError(() => loadConfig(host));
    expect(error.what).toContain("no config at");
    expect(error.fix).toBe("run: local-llm setup");
});

test("a saved config loads again, with the override applied", () => {
    const host = { ...linuxHost, env: { XDG_CONFIG_HOME: emptyTempDir } };
    saveConfig(host, parseConfig(validConfig, "config.json", linuxHost));
    expect(loadConfig(host)).toEqual(validConfig);

    const overridePath = path.join(emptyTempDir, "override.json");
    fs.writeFileSync(overridePath, JSON.stringify({ timeZone: "UTC" }));
    const hostWithOverride = { ...host, env: { ...host.env, LOCAL_LLM_CONFIG_OVERRIDE: overridePath } };
    expect(loadConfig(hostWithOverride).timeZone).toBe("UTC");
});

test("invalid JSON names the file", () => {
    const host = { ...linuxHost, env: { XDG_CONFIG_HOME: emptyTempDir } };
    const filePath = saveConfig(host, parseConfig(validConfig, "config.json", linuxHost));
    fs.writeFileSync(filePath, "{ not json");
    expect(() => loadConfig(host)).toThrow(/config\.json is not valid JSON/);
});
