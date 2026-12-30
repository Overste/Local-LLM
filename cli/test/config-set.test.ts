import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { changeConfig, parseFieldValue, type ConfigChangeResult } from "../src/commands/config-set.ts";
import { configFilePath } from "../src/config.ts";
import type { HostInfo } from "../src/host.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { catchHarnessError, linuxHost } from "./hosts.ts";

// findmnt and its counterparts answer nothing, so no folder counts as a network drive.
const noCommands: CommandRunner = () => ({ status: 1, stdout: "", stderr: "" });

const validConfig = {
    projectsDir: "/srv/projects",
    model: {
        serverKind: "ollama",
        port: 11434,
        name: "agent",
        contextTokens: 32768,
        ollamaBase: "gemma4:e4b",
        sampling: {},
        keepAliveMinutes: 30,
    },
    tunnel: null,
    rulesFile: null,
    timeZone: "Europe/Amsterdam",
};

let tempDir = "";
let host: HostInfo;

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "config-set-test-"));
    host = { os: "linux", homeDir: linuxHost.homeDir, env: { XDG_CONFIG_HOME: tempDir } };
    writeConfig(validConfig);
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

function writeConfig(config: unknown): void {
    const filePath = configFilePath(host);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(config));
}

function readConfig(): unknown {
    return JSON.parse(fs.readFileSync(configFilePath(host), "utf8"));
}

function set(field: string, text: string): ConfigChangeResult {
    return changeConfig(host, [{ field, value: parseFieldValue(field, text) }], noCommands);
}

function needsUpAfter(field: string, text: string): boolean {
    const result = set(field, text);
    if (!result.saved) {
        throw new Error(result.errors.map((error) => error.what).join("\n"));
    }
    return result.needsUp;
}

test("a right value is saved and the rest of the file stays as it is", () => {
    const configWithUnknownName = { ...validConfig, fromANewerVersion: { kept: true } };
    writeConfig(configWithUnknownName);

    expect(set("model.contextTokens", "65536").saved).toBe(true);

    expect(readConfig()).toEqual({ ...configWithUnknownName, model: { ...validConfig.model, contextTokens: 65536 } });
});

test("a wrong value names the field, and nothing is saved", () => {
    const result = set("model.port", "eleven");

    expect(result.saved).toBe(false);
    if (!result.saved) {
        expect(result.errors.map((error) => error.what)).toEqual([
            `${configFilePath(host)}: model.port must be an integer from 1 to 65535, not "eleven"`,
        ]);
    }
    expect(readConfig()).toEqual(validConfig);
});

test("a projects folder that setup refuses is not saved", () => {
    expect(set("projectsDir", "/home/ann").saved).toBe(false);
    expect(readConfig()).toEqual(validConfig);
});

test("a rules file that does not exist is not saved", () => {
    expect(set("rulesFile", path.join(tempDir, "missing.md")).saved).toBe(false);
    expect(readConfig()).toEqual(validConfig);
});

test("two errors in the file are solved with two changes at once", () => {
    writeConfig({ ...validConfig, timeZone: 5, languages: ["cobol"] });

    expect(set("timeZone", "UTC").saved).toBe(false);

    const changes = [{ field: "timeZone", value: "UTC" }, { field: "languages", value: ["go"] }];
    expect(changeConfig(host, changes, noCommands).saved).toBe(true);
    expect(readConfig()).toEqual({ ...validConfig, timeZone: "UTC", languages: ["go"] });
});

test("an unknown time zone is saved with a warning", () => {
    const result = set("timeZone", "Europe/Nowhere");
    expect(result.saved).toBe(true);
    if (result.saved) {
        expect(result.warnings.length).toBe(1);
    }
});

test("a field that does not exist is refused, also one that every object has", () => {
    for (const field of ["model.prot", "constructor", "__proto__.polluted", "testCommands."]) {
        expect(catchHarnessError(() => parseFieldValue(field, "1")).what).toBe(`${field} is not a setting`);
        expect(catchHarnessError(() => changeConfig(host, [{ field, value: 1 }], noCommands)).what).toBe(`${field} is not a setting`);
    }
    expect(readConfig()).toEqual(validConfig);
});

test("a project name with dots is one name", () => {
    expect(set("testCommands.group/my.app", "npm test").saved).toBe(true);
    expect(readConfig()).toEqual({ ...validConfig, testCommands: { "group/my.app": "npm test" } });
});

// The host of these tests is a Linux one, and a real file on Windows has no Linux path.
test.skipIf(process.platform === "win32")("the rules of a project are saved, and a file that does not exist is not", () => {
    const rulesFile = path.join(tempDir, "rules.md");
    fs.writeFileSync(rulesFile, "Use tabs.");
    expect(set("projectRules.group/my.app", rulesFile).saved).toBe(true);
    expect(readConfig()).toMatchObject({ projectRules: { "group/my.app": rulesFile } });
    expect(set("projectRules.shop", path.join(tempDir, "missing.md")).saved).toBe(false);
});

test("a text field keeps text that looks like JSON, and null only where a field may be null", () => {
    expect(parseFieldValue("model.name", "42")).toBe("42");
    expect(parseFieldValue("testCommands.my-app", "true")).toBe("true");
    expect(parseFieldValue("rulesFile", "null")).toBeNull();
    expect(parseFieldValue("model.keepAliveMinutes", "null")).toBeNull();
    expect(parseFieldValue("languages", '["go"]')).toEqual(["go"]);
});

test("a field in an object that the file does not have yet makes that object", () => {
    expect(set("harness.steps.build", "80").saved).toBe(true);
    expect(readConfig()).toEqual({ ...validConfig, harness: { steps: { build: 80 } } });
});

test("up is needed for what it builds or starts, not for what OpenCode reads at its start", () => {
    expect(needsUpAfter("model.contextTokens", "65536")).toBe(true);
    expect(needsUpAfter("model.sampling.temperature", "0.6")).toBe(true);
    expect(needsUpAfter("model.keepAliveMinutes", "60")).toBe(false);
    expect(needsUpAfter("model.reasoningEffort", "low")).toBe(false);
    expect(needsUpAfter("model.draftTokens", "4")).toBe(true);
    expect(needsUpAfter("packages", '["ghc"]')).toBe(true);
    expect(needsUpAfter("harness.steps.build", "80")).toBe(false);
    expect(needsUpAfter("projectsDir", "/srv/other")).toBe(false);
    expect(needsUpAfter("testCommands.my-app", "npm test")).toBe(true);
    expect(needsUpAfter("harness.testMinutes", "20")).toBe(true);
    expect(needsUpAfter("harness.reasoningEffort.plan", "high")).toBe(false);
    expect(needsUpAfter("harness.review.when", "always")).toBe(false);
    expect(needsUpAfter("harness.review.model", "qwen3.5:9b")).toBe(true);
    // The test runner now sees the projects folder too.
    expect(needsUpAfter("projectsDir", "/srv/projects")).toBe(true);
    // Removing the last test command stops the test runner.
    expect(needsUpAfter("testCommands", "{}")).toBe(true);
});

test("the config stays a link to the file it points at, and no other file is left behind", () => {
    if (process.platform === "win32") {
        return;
    }
    const realPath = path.join(tempDir, "dotfiles.json");
    fs.renameSync(configFilePath(host), realPath);
    fs.chmodSync(realPath, 0o600);
    fs.symlinkSync(realPath, configFilePath(host));

    expect(set("timeZone", "UTC").saved).toBe(true);

    expect(fs.lstatSync(configFilePath(host)).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(realPath, "utf8")).timeZone).toBe("UTC");
    expect(fs.statSync(realPath).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(tempDir).sort()).toEqual(["dotfiles.json", "local-llm"]);
    expect(fs.readdirSync(path.dirname(configFilePath(host)))).toEqual(["config.json"]);
});
