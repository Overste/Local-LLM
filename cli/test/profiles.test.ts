import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findUnknownFields } from "../src/config-problems.ts";
import { configFilePath, loadConfig, parseConfig, type HarnessConfig } from "../src/config.ts";
import type { HostInfo } from "../src/host.ts";
import { takeProfileOption } from "../src/main.ts";
import { buildMissingModel } from "../src/model-server.ts";
import { needsUp } from "../src/up-settings.ts";
import { catchHarnessError, linuxHost } from "./hosts.ts";

const MODELS_FOLDER = path.resolve(import.meta.dir, "..", "..", "eval", "models");

const CONFIG = {
    projectsDir: "/srv/projects",
    model: { serverKind: "ollama", port: 11434, name: "agent", contextTokens: 32768, ollamaBase: "gemma4:e4b", sampling: { top_k: 40 } },
    tunnel: null,
    rulesFile: null,
    timeZone: "UTC",
    profiles: {
        big: { model: { ollamaBase: "qwen3.8:27b", contextTokens: 65536, sampling: {} } },
        careful: { harness: { steps: { build: 100 } } },
    },
};

let tempDir = "";

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "profiles-test-"));
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

function load(config: unknown, env: Record<string, string> = {}): HarnessConfig {
    const host: HostInfo = { ...linuxHost, env: { XDG_CONFIG_HOME: tempDir, ...env } };
    fs.mkdirSync(path.dirname(configFilePath(host)), { recursive: true });
    fs.writeFileSync(configFilePath(host), JSON.stringify(config));
    return loadConfig(host);
}

test("without a chosen profile, the profiles change nothing", () => {
    expect(load(CONFIG).model).toMatchObject({ name: "agent", ollamaBase: "gemma4:e4b", contextTokens: 32768 });
});

test("a profile changes only what it names, and its model gets a name of its own", () => {
    const { model } = load({ ...CONFIG, profile: "big" });
    expect(model).toMatchObject({ name: "agent-big", ollamaBase: "qwen3.8:27b", contextTokens: 65536, sampling: {}, port: 11434 });

    const careful = load({ ...CONFIG, profile: "careful" });
    expect(careful.model.name).toBe("agent");
    expect(careful.harness.steps).toMatchObject({ build: 100, plan: 30 });
});

test("LOCAL_LLM_PROFILE wins from the profile in the config, and none turns it off", () => {
    expect(load({ ...CONFIG, profile: "careful" }, { LOCAL_LLM_PROFILE: "big" }).model.name).toBe("agent-big");
    expect(load({ ...CONFIG, profile: "big" }, { LOCAL_LLM_PROFILE: "none" }).model.name).toBe("agent");
});

test("the override file comes after the profile", () => {
    const overridePath = path.join(tempDir, "override.json");
    fs.writeFileSync(overridePath, JSON.stringify({ model: { contextTokens: 16384 } }));
    const { model } = load({ ...CONFIG, profile: "big" }, { LOCAL_LLM_CONFIG_OVERRIDE: overridePath });
    expect(model).toMatchObject({ ollamaBase: "qwen3.8:27b", contextTokens: 16384 });
});

test("an unknown profile names those that exist", () => {
    const error = catchHarnessError(() => load(CONFIG, { LOCAL_LLM_PROFILE: "bigg" }));
    expect(error.what).toBe("there is no profile bigg");
    expect(error.fix).toContain("big, careful");
    expect(catchHarnessError(() => parseConfig({ ...CONFIG, profile: "bigg" }, "c.json", linuxHost)).what).toContain("profile");
});

test("a wrong value in a profile is an error, also when nobody uses it", () => {
    const parse = (profiles: unknown) => () => parseConfig({ ...CONFIG, profiles }, "c.json", linuxHost);
    expect(parse({ big: { model: { contextTokens: "65536" } } })).toThrow(/profiles.*big.*model\.contextTokens/);
    expect(parse({ big: { projectsDir: "/" } })).toThrow(/may change only model and harness/);
    expect(parse({ "a b": {} })).toThrow(/letters, digits/);
    expect(parse({ none: {} })).toThrow(/none/);
    expect(parse([])).toThrow(/profiles/);
});

test("each model in eval/models works as a profile, with the same settings as the override file", () => {
    for (const fileName of fs.readdirSync(MODELS_FOLDER)) {
        const overridePath = path.join(MODELS_FOLDER, fileName);
        const name = path.basename(fileName, ".json");
        const profiles = { [name]: JSON.parse(fs.readFileSync(overridePath, "utf8")) };
        const { name: _builtName, ...withProfile } = load({ ...CONFIG, profiles, profile: name }).model;
        const { name: _name, ...withOverride } = load(CONFIG, { LOCAL_LLM_CONFIG_OVERRIDE: overridePath }).model;
        expect(withProfile).toEqual(withOverride);
    }
});

test("choosing another profile needs up when its model differs", () => {
    const parse = (profile: string | null) => parseConfig({ ...CONFIG, profile }, "c.json", linuxHost);
    expect(needsUp(parse(null), parse("big"), linuxHost)).toBe(true);
    expect(needsUp(parse(null), parse("careful"), linuxHost)).toBe(false);
});

test("--profile stands before or right after the command", () => {
    expect(takeProfileOption(["--profile", "big", "up"])).toEqual({ profile: "big", args: ["up"] });
    expect(takeProfileOption(["opencode", "--profile", "big", "run", "hi"])).toEqual({ profile: "big", args: ["opencode", "run", "hi"] });
    expect(takeProfileOption(["opencode", "run", "--profile", "x"])).toEqual({ profile: null, args: ["opencode", "run", "--profile", "x"] });
    expect(catchHarnessError(() => takeProfileOption(["up", "--profile"])).what).toContain("--profile");
});

test("the model of a profile is built the first time that OpenCode starts with it", async () => {
    const models = ["agent:latest"];
    const built: unknown[] = [];
    const ollama = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(request) {
            const urlPath = new URL(request.url).pathname;
            if (urlPath === "/api/tags") {
                return Response.json({ models: models.map((name) => ({ name })) });
            }
            if (urlPath === "/api/create") {
                const body = (await request.json()) as { model: string };
                built.push(body.model);
                models.push(`${body.model}:latest`);
            }
            return Response.json({});
        },
    });
    const model = { ...CONFIG.model, port: Number(ollama.port) };
    await buildMissingModel(load({ ...CONFIG, model }));
    expect(built).toEqual([]);
    await buildMissingModel(load({ ...CONFIG, model, profile: "big" }));
    await buildMissingModel(load({ ...CONFIG, model, profile: "big" }));
    expect(built).toEqual(["agent-big"]);
    await ollama.stop(true);
    // Without a server there is nothing to build. OpenCode then says that the model does not answer.
    await buildMissingModel(load({ ...CONFIG, model, profile: "big" }));
});

test("a misspelled model setting in a profile gives a warning", () => {
    const value = { ...CONFIG, profiles: { big: { model: { ollamaBse: "qwen3.8:27b" } } } };
    const warnings = findUnknownFields({ filePath: "config.json", value }, linuxHost);
    expect(warnings.map((warning) => warning.what)).toEqual([
        "config.json: profiles.big.model.ollamaBse is not a setting, so it changes nothing",
    ]);
});
