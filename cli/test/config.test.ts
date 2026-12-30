import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyOverride, DEFAULT_HARNESS_SETTINGS, foundCodeProblem, loadConfig, opencodeContextTokens, parseConfig, saveConfig } from "../src/config.ts";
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
        keepAliveMinutes: 30,
        reasoningEffort: null,
        draftTokens: null,
    },
    tunnel: null,
    rulesFile: null,
    timeZone: "Europe/Amsterdam",
    languages: [],
    testCommands: {},
    projectRules: {},
    protectedFiles: [],
    packages: [],
    profile: null,
    profiles: {},
    harness: DEFAULT_HARNESS_SETTINGS,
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

test("a config without keepAliveMinutes leaves the time to Ollama", () => {
    const { keepAliveMinutes: _keepAliveMinutes, ...modelWithoutKeepAlive } = validConfig.model;
    const config = parseConfig({ ...validConfig, model: modelWithoutKeepAlive }, "config.json", linuxHost);
    expect(config.model.keepAliveMinutes).toBeNull();
});

test("a keepAliveMinutes that is not a whole number of minutes up to a day is refused", () => {
    for (const keepAliveMinutes of [0, 1441, 2.5, "30m"]) {
        const config = { ...validConfig, model: { ...validConfig.model, keepAliveMinutes } };
        expect(() => parseConfig(config, "config.json", linuxHost)).toThrow(/model\.keepAliveMinutes must be an integer from 1 to 1440/);
    }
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
        /languages may hold only cpp, elixir, go, java, ruby, rust, not "cobol"/,
    );
    expect(() => parseConfig({ ...validConfig, languages: "go" }, "/x/config.json", linuxHost)).toThrow(/languages must be a list/);
});

test("an override can set the languages", () => {
    const config = parseConfig(validConfig, "config.json", linuxHost);
    expect(applyOverride(config, { languages: ["ruby"] }, "override.json", linuxHost).languages).toEqual(["ruby"]);
});

test("a config without harness gets the defaults", () => {
    const { harness: _harness, ...withoutHarness } = validConfig;
    expect(parseConfig(withoutHarness, "config.json", linuxHost).harness).toEqual(DEFAULT_HARNESS_SETTINGS);
});

test("harness keeps the defaults for the fields it leaves out", () => {
    const config = { ...validConfig, harness: { steps: { explore: 60 }, toolOutputLines: 800 } };
    const harness = parseConfig(config, "config.json", linuxHost).harness;
    expect(harness.steps).toEqual({ ...DEFAULT_HARNESS_SETTINGS.steps, explore: 60 });
    expect(harness.toolOutputLines).toBe(800);
    expect(harness.toolOutputBytes).toBe(DEFAULT_HARNESS_SETTINGS.toolOutputBytes);
});

test("harness refuses unknown names and values out of range", () => {
    const parse = (harness: unknown) => () => parseConfig({ ...validConfig, harness }, "/x/config.json", linuxHost);
    expect(parse({ maxSteps: 10 })).toThrow(/harness\.maxSteps is not a harness setting/);
    expect(parse({ steps: { general: 10 } })).toThrow(/harness\.steps\.general is not an agent/);
    expect(parse({ steps: { build: 0 } })).toThrow(/harness\.steps\.build must be an integer from 1 to 1000/);
    expect(parse({ toolOutputLines: 10 })).toThrow(/harness\.toolOutputLines/);
    expect(parse({ contextShare: 1 })).toThrow(/harness\.contextShare must be a number from 0\.5 to 0\.95/);
    expect(parse({ summarizeAt: 0.95 })).toThrow(/harness\.summarizeAt must be a number from 0\.5 to 0\.9/);
});

test("harness.foundCode turns the found code off, and must be true or false", () => {
    const parse = (foundCode: unknown) => parseConfig({ ...validConfig, harness: { foundCode } }, "/x/config.json", linuxHost);
    expect(foundCodeProblem(parse(true))).toBeNull();
    expect(foundCodeProblem(parse(false))).toBe("harness.foundCode is false");
    expect(() => parse("no")).toThrow(/harness\.foundCode must be true or false, not "no"/);
});

test("a small context has no room for the found code", () => {
    const model = { ...validConfig.model, contextTokens: 16384 };
    const problem = foundCodeProblem(parseConfig({ ...validConfig, model }, "config.json", linuxHost));
    expect(problem).toBe("OpenCode's share of the context is 12288 tokens, and the found code needs 16384");
});

test("harness.outputTokens must stay below OpenCode's share of the context", () => {
    // 65536 tokens of context, of which OpenCode gets three quarters: 49152.
    expect(() => parseConfig({ ...validConfig, harness: { outputTokens: 49152 } }, "/x/config.json", linuxHost)).toThrow(
        /harness\.outputTokens must be less than OpenCode's share of the context, 49152 tokens/,
    );
    expect(parseConfig({ ...validConfig, harness: { outputTokens: 32768 } }, "config.json", linuxHost).harness.outputTokens).toBe(32768);
});

test("contextShare sets the part of the context that OpenCode gets", () => {
    const config = parseConfig({ ...validConfig, harness: { contextShare: 0.9 } }, "config.json", linuxHost);
    expect(opencodeContextTokens(config)).toBe(58982);
});

test("an override changes only the harness fields and steps it names", () => {
    const config = parseConfig({ ...validConfig, harness: { steps: { build: 80 }, toolOutputLines: 800 } }, "config.json", linuxHost);
    const overridden = applyOverride(config, { harness: { steps: { explore: 60 } } }, "override.json", linuxHost);
    expect(overridden.harness.steps).toEqual({ ...DEFAULT_HARNESS_SETTINGS.steps, build: 80, explore: 60 });
    expect(overridden.harness.toolOutputLines).toBe(800);
});

test("the default outputTokens passes with a small context, also through an override", () => {
    const smallContext = { ...validConfig, model: { ...validConfig.model, contextTokens: 4096 } };
    const config = parseConfig(smallContext, "config.json", linuxHost);
    expect(config.harness.outputTokens).toBe(DEFAULT_HARNESS_SETTINGS.outputTokens);
    expect(applyOverride(config, { languages: ["go"] }, "override.json", linuxHost).languages).toEqual(["go"]);
});

test("testCommands holds a command per project folder, and an override can set it", () => {
    const testCommands = { "my-app": "vendor/bin/phpunit", "shop/api": "npm test" };
    const config = parseConfig({ ...validConfig, testCommands }, "config.json", linuxHost);
    expect(config.testCommands).toEqual(testCommands);
    const { testCommands: _testCommands, ...withoutTestCommands } = validConfig;
    expect(parseConfig(withoutTestCommands, "config.json", linuxHost).testCommands).toEqual({});
    expect(applyOverride(config, { testCommands: { other: "make test" } }, "override.json", linuxHost).testCommands).toEqual({ other: "make test" });
});

test("testCommands refuses a folder outside the projects folder and an empty command", () => {
    for (const project of ["../secrets", "/etc", "my-app/", "", ".", "shop\\api"]) {
        expect(() => parseConfig({ ...validConfig, testCommands: { [project]: "npm test" } }, "config.json", linuxHost)).toThrow(/testCommands must name/);
    }
    expect(() => parseConfig({ ...validConfig, testCommands: { "my-app": " " } }, "config.json", linuxHost)).toThrow(/must hold a command/);
});

test("reasoningEffort and draftTokens are optional, and a wrong value is refused", () => {
    const { reasoningEffort: _reasoningEffort, draftTokens: _draftTokens, ...modelWithoutThem } = validConfig.model;
    const config = parseConfig({ ...validConfig, model: modelWithoutThem }, "config.json", linuxHost);
    expect(config.model.reasoningEffort).toBeNull();
    expect(config.model.draftTokens).toBeNull();
    const override = { model: { reasoningEffort: "none", draftTokens: 0 } };
    expect(applyOverride(config, override, "override.json", linuxHost).model).toMatchObject({ reasoningEffort: "none", draftTokens: 0 });
    for (const model of [{ reasoningEffort: "off" }, { reasoningEffort: false }, { draftTokens: -1 }, { draftTokens: "0" }]) {
        expect(() => applyOverride(config, { model }, "override.json", linuxHost)).toThrow(/model\.(reasoningEffort|draftTokens) must be/);
    }
});

test("each agent can have its own reasoning effort, and an override changes only the ones it names", () => {
    const harness = { reasoningEffort: { build: "none", plan: "high" } };
    const config = parseConfig({ ...validConfig, harness }, "config.json", linuxHost);
    expect(config.harness.reasoningEffort).toEqual({ build: "none", plan: "high", explore: null, review: null });
    const overridden = applyOverride(config, { harness: { reasoningEffort: { build: "low" } } }, "override.json", linuxHost);
    expect(overridden.harness.reasoningEffort).toEqual({ build: "low", plan: "high", explore: null, review: null });

    const parse = (reasoningEffort: unknown) => () => parseConfig({ ...validConfig, harness: { reasoningEffort } }, "/x/config.json", linuxHost);
    expect(parse({ build: "a lot" })).toThrow(/harness\.reasoningEffort\.build must be null or one of none/);
    expect(parse({ general: "low" })).toThrow(/harness\.reasoningEffort\.general is not an agent/);
});

test("the review settings have defaults, and a wrong one is refused", () => {
    const parse = (review: unknown) => parseConfig({ ...validConfig, harness: { review } }, "/x/config.json", linuxHost);
    expect(parse(undefined).harness.review).toEqual({ when: "agent-decides", minimumLines: 1, rounds: 2, instructions: null, model: null });
    const config = parse({ when: "always", instructions: "Check the units." });
    const overridden = applyOverride(config, { harness: { review: { rounds: 1 } } }, "override.json", linuxHost);
    expect(overridden.harness.review).toEqual({ when: "always", minimumLines: 1, rounds: 1, instructions: "Check the units.", model: null });

    expect(() => parse({ when: "sometimes" })).toThrow(/harness\.review\.when must be one of agent-decides, always, never/);
    expect(() => parse({ rounds: 0 })).toThrow(/harness\.review\.rounds must be an integer from 1 to 5/);
    expect(() => parse({ agent: "x" })).toThrow(/harness\.review\.agent is not a review setting/);
    expect(() => parse({ instructions: "x".repeat(4001) })).toThrow(/must be at most 4000 characters/);
});

test("memoryGigabytes and testMinutes have a default and a range", () => {
    const parse = (harness: unknown) => parseConfig({ ...validConfig, harness }, "/x/config.json", linuxHost).harness;
    expect(parse({}).memoryGigabytes).toBe(8);
    expect(parse({}).testMinutes).toBe(5);
    expect(parse({ memoryGigabytes: 16, testMinutes: 20 })).toMatchObject({ memoryGigabytes: 16, testMinutes: 20 });
    expect(() => parse({ memoryGigabytes: 0 })).toThrow(/harness\.memoryGigabytes must be an integer from 2 to 256/);
    expect(() => parse({ testMinutes: 0 })).toThrow(/harness\.testMinutes must be an integer from 1 to 120/);
});

test("projectRules names a file with a full path for a folder in the projects folder", () => {
    const parse = (projectRules: unknown) => parseConfig({ ...validConfig, projectRules }, "/x/config.json", linuxHost).projectRules;
    expect(parse(undefined)).toEqual({});
    expect(parse({ "shop/api": "/home/ann/rules/api.md" })).toEqual({ "shop/api": "/home/ann/rules/api.md" });
    expect(() => parse({ "../etc": "/home/ann/rules.md" })).toThrow(/projectRules must name each project/);
    expect(() => parse({ shop: "rules.md" })).toThrow(/projectRules must hold the full path of a file for "shop"/);
});

test("projectRules takes a Windows path on Windows", () => {
    const projectRules = { shop: "C:\\Rules\\shop.md" };
    const config = { ...validConfig, projectsDir: "C:\\Projects", projectRules };
    expect(parseConfig(config, "config.json", windowsHost).projectRules).toEqual(projectRules);
    expect(() => parseConfig({ ...validConfig, projectRules }, "config.json", linuxHost)).toThrow(/full path of a file for "shop"/);
});

test("protectedFiles holds names and paths that stay in the project", () => {
    const parse = (protectedFiles: unknown) => parseConfig({ ...validConfig, protectedFiles }, "/x/config.json", linuxHost).protectedFiles;
    expect(parse(undefined)).toEqual([]);
    expect(parse(["LICENSE", "*.sql", "config/secrets"])).toEqual(["LICENSE", "*.sql", "config/secrets"]);
    expect(() => parse("LICENSE")).toThrow(/protectedFiles must be a list/);
    for (const pattern of ["", "/etc", "../other", "config/", "config\\secrets", 5]) {
        expect(() => parse([pattern])).toThrow(/protectedFiles may hold only names and paths/);
    }
});

test("packages holds names of Debian packages, each once", () => {
    const parse = (packages: unknown) => parseConfig({ ...validConfig, packages }, "/x/config.json", linuxHost).packages;
    expect(parse(undefined)).toEqual([]);
    expect(parse(["lua5.4", "ghc", "lua5.4"])).toEqual(["lua5.4", "ghc"]);
    expect(() => parse("ghc")).toThrow(/packages must be a list/);
    expect(() => parse(["bash-"])).toThrow(/packages may hold only names of Debian packages/);
});
