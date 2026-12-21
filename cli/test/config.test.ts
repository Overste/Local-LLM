import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyOverride, loadConfig, opencodeContextTokens, parseConfig, saveConfig } from "../src/config.ts";
import { catchHarnessError, linuxHost, windowsHost } from "./hosts.ts";

const validConfig = {
    projectsDir: "/home/ann/Projects",
    model: {
        serverKind: "ollama" as const,
        port: 11434,
        name: "agent",
        contextTokens: 65536,
        ollamaBase: "qwen3.6:27b",
        sampling: { temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0 },
    },
    tunnel: null,
    rulesFile: null,
    timeZone: "Europe/Amsterdam",
    languages: [],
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

test("a config without sampling keeps the values of the base model", () => {
    const { sampling: _sampling, ...modelWithoutSampling } = validConfig.model;
    const config = parseConfig({ ...validConfig, model: modelWithoutSampling }, "config.json", linuxHost);
    expect(config.model.sampling).toEqual({});
});

test("a misspelled or out-of-range sampling value is refused", () => {
    const misspelled = { ...validConfig, model: { ...validConfig.model, sampling: { topP: 0.95 } } };
    expect(() => parseConfig(misspelled, "config.json", linuxHost)).toThrow(/model\.sampling\.topP is not a sampling setting/);
    const tooHot = { ...validConfig, model: { ...validConfig.model, sampling: { temperature: 6 } } };
    expect(() => parseConfig(tooHot, "config.json", linuxHost)).toThrow(/model\.sampling\.temperature must be a number from 0 to 2/);
    const fractionalTopK = { ...validConfig, model: { ...validConfig.model, sampling: { top_k: 2.5 } } };
    expect(() => parseConfig(fractionalTopK, "config.json", linuxHost)).toThrow(/model\.sampling\.top_k must be an integer/);
});

test("an override with an empty sampling gives the new base model its own values", () => {
    const base = parseConfig(validConfig, "config.json", linuxHost);
    const result = applyOverride(base, { model: { ollamaBase: "qwen3.8:27b", sampling: {} } }, "eval.json", linuxHost);
    expect(result.model.sampling).toEqual({});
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

test("a config without languages gets an empty list", () => {
    const { languages: _languages, ...withoutLanguages } = validConfig;
    expect(parseConfig(withoutLanguages, "config.json", linuxHost).languages).toEqual([]);
});

test("languages keeps each known language once", () => {
    const config = { ...validConfig, languages: ["go", "rust", "go"] };
    expect(parseConfig(config, "config.json", linuxHost).languages).toEqual(["go", "rust"]);
});

test("languages refuses an unknown language and a value that is not a list", () => {
    expect(() => parseConfig({ ...validConfig, languages: ["cobol"] }, "/x/config.json", linuxHost)).toThrow(
        /languages may hold only go, java, ruby, rust, not "cobol"/,
    );
    expect(() => parseConfig({ ...validConfig, languages: "go" }, "/x/config.json", linuxHost)).toThrow(/languages must be a list/);
});

test("an override can set the languages", () => {
    const config = parseConfig(validConfig, "config.json", linuxHost);
    expect(applyOverride(config, { languages: ["ruby"] }, "override.json", linuxHost).languages).toEqual(["ruby"]);
});
