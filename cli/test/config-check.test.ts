import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkConfig, formatConfigReport } from "../src/commands/config-check.ts";
import { configFilePath } from "../src/config.ts";
import type { HostInfo } from "../src/host.ts";
import type { HarnessError } from "../src/output.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { catchHarnessError, linuxHost } from "./hosts.ts";

// findmnt and its counterparts answer nothing, so no folder counts as a network drive.
const noCommands: CommandRunner = () => ({ status: 1, stdout: "", stderr: "" });

let tempDir = "";
let host: HostInfo;

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "config-check-test-"));
    host = { os: "linux", homeDir: linuxHost.homeDir, env: { XDG_CONFIG_HOME: path.join(tempDir, "config") } };
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

function validConfig(): Record<string, unknown> {
    return {
        projectsDir: "/srv/projects",
        model: {
            serverKind: "ollama",
            port: 11434,
            name: "agent",
            contextTokens: 32768,
            ollamaBase: "gemma4:e4b",
            sampling: {},
        },
        tunnel: null,
        rulesFile: null,
        timeZone: "Europe/Amsterdam",
    };
}

function validModel(): Record<string, unknown> {
    return validConfig().model as Record<string, unknown>;
}

function writeConfigText(text: string): void {
    const filePath = configFilePath(host);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text);
}

function writeConfig(config: unknown): void {
    writeConfigText(JSON.stringify(config));
}

function writeOverride(override: unknown): void {
    const overridePath = path.join(tempDir, "override.json");
    fs.writeFileSync(overridePath, JSON.stringify(override));
    host.env.LOCAL_LLM_CONFIG_OVERRIDE = overridePath;
}

function whatOf(problems: HarnessError[]): string[] {
    return problems.map((problem) => problem.what);
}

test("a valid config has no errors and no warnings", () => {
    writeConfig(validConfig());
    expect(checkConfig(host, noCommands)).toEqual({ errors: [], warnings: [], pathsSkipped: false });
});

test("every wrong field is reported in one run, each with a fix", () => {
    writeConfig({
        ...validConfig(),
        projectsDir: "projects",
        model: { ...validModel(), port: "11434", contextTokens: 100, sampling: { temperature: 9, topP: 1 } },
        tunnel: { sshHost: "a b", sshKey: "", useAgent: "no" },
        rulesFile: "",
        languages: ["cobol"],
        harness: { toolOutputLines: 1, maxSteps: 3, steps: { build: 0, general: 1 } },
    });

    const errors = checkConfig(host, noCommands).errors;

    const fields = [
        "projectsDir", "model.port", "model.contextTokens", "model.sampling.temperature", "model.sampling.topP",
        "tunnel.sshHost", "tunnel.sshKey", "tunnel.useAgent", "rulesFile", "languages", "harness.toolOutputLines",
        "harness.maxSteps", "harness.steps.build", "harness.steps.general",
    ];
    for (const field of fields) {
        const matches = errors.filter((error) => error.what.includes(`: ${field} `));
        expect({ field, count: matches.length }).toEqual({ field, count: 1 });
        expect(matches[0].fix).not.toBeNull();
    }
    expect(errors.length).toBe(fields.length);
});

test("an empty config names each required field once and calls it left out", () => {
    writeConfig({});
    const errors = whatOf(checkConfig(host, noCommands).errors);
    expect(errors.length).toBe(5);
    for (const field of ["projectsDir", "model", "tunnel", "rulesFile", "timeZone"]) {
        expect(errors.some((error) => error.includes(`: ${field} `) && error.endsWith("not left out"))).toBe(true);
    }
});

test("a config that is not an object gives one error", () => {
    writeConfig([]);
    expect(whatOf(checkConfig(host, noCommands).errors)).toEqual([`${configFilePath(host)}: config must be an object, not []`]);
});

test("a wrong context size does not make a good outputTokens look wrong", () => {
    writeConfig({ ...validConfig(), model: { ...validModel(), contextTokens: "131072" }, harness: { outputTokens: 60000 } });
    const errors = whatOf(checkConfig(host, noCommands).errors);
    expect(errors.length).toBe(1);
    expect(errors[0]).toContain("model.contextTokens");
});

test("a Windows path with single backslashes is refused where JSON reads them as control characters", () => {
    writeConfigText(JSON.stringify({ ...validConfig(), rulesFile: "RULES" }).replace("RULES", "E:\\repositories\\rules.md"));
    const errors = checkConfig(host, noCommands).errors;
    expect(errors.length).toBe(1);
    expect(errors[0].what).toContain("rulesFile");
    expect(errors[0].fix).toContain("E:\\\\");
});

test("invalid JSON explains the usual causes", () => {
    writeConfigText('{ "timeZone": "UTC", }');
    const error = catchHarnessError(() => checkConfig(host, noCommands));
    expect(error.what).toContain("is not valid JSON");
    expect(error.fix).toContain("comma");
});

test("a missing config says to run setup", () => {
    const error = catchHarnessError(() => checkConfig(host, noCommands));
    expect(error.fix).toBe("run: local-llm setup");
});

test("an unknown field is a warning, because the tool ignores it", () => {
    writeConfig({ ...validConfig(), langauges: ["go"], model: { ...validModel(), context: 5 } });
    const report = checkConfig(host, noCommands);
    expect(report.errors).toEqual([]);
    expect(report.warnings.length).toBe(2);
    expect(report.warnings[0].what).toContain(": langauges ");
    expect(report.warnings[0].fix).toContain("languages");
    expect(report.warnings[1].what).toContain(": model.context ");
    expect(report.warnings[1].fix).toContain("contextTokens");
});

test("an unknown time zone is a warning", () => {
    writeConfig({ ...validConfig(), timeZone: "Europe/Amsterdm" });
    const report = checkConfig(host, noCommands);
    expect(report.errors).toEqual([]);
    expect(whatOf(report.warnings)).toEqual([`${configFilePath(host)}: timeZone "Europe/Amsterdm" is not a known time zone`]);
});

test("errors in the override name the override file, also next to errors in the config", () => {
    writeConfig({ ...validConfig(), timeZone: 5 });
    writeOverride({ model: { port: 0, contextTokens: 1 }, extra: true });
    const report = checkConfig(host, noCommands);
    const errors = whatOf(report.errors);
    expect(errors.length).toBe(3);
    expect(errors[0]).toContain("config.json: timeZone");
    expect(errors[1]).toContain("override.json: model.port");
    expect(errors[2]).toContain("override.json: model.contextTokens");
    expect(whatOf(report.warnings)[0]).toContain("override.json: extra ");
});

test("the files and folders that the config names are checked together", () => {
    writeConfig({
        ...validConfig(),
        projectsDir: "/etc/projects",
        rulesFile: path.join(tempDir, "no-rules.md"),
        tunnel: { sshHost: "ann@gpu", sshKey: path.join(tempDir, "no-key"), useAgent: false },
    });
    const errors = whatOf(checkConfig(host, noCommands).errors);
    expect(errors.length).toBe(3);
    expect(errors[0]).toContain("cannot be the projects folder");
    expect(errors[1]).toContain("no-rules.md does not exist");
    expect(errors[2]).toContain("no-key does not exist");
});

test("a rules file that is a folder is refused", () => {
    writeConfig({ ...validConfig(), rulesFile: tempDir });
    const errors = whatOf(checkConfig(host, noCommands).errors);
    expect(errors).toEqual([`the rules file ${tempDir} is not a file`]);
});

test("the report shows each problem with its fix, and a count", () => {
    writeConfig({ ...validConfig(), timeZone: "", extra: 1 });
    const text = formatConfigReport(host, checkConfig(host, noCommands));
    expect(text).toContain("ERROR  ");
    expect(text).toContain("WARN   ");
    expect(text).toContain("\n       fix: ");
    expect(text).toContain("1 error, 1 warning");
    // With an error in a field, the paths in the config are not checked yet.
    expect(text).toContain("run this again");
});

test("the report of a good config says so", () => {
    writeConfig(validConfig());
    expect(formatConfigReport(host, checkConfig(host, noCommands))).toBe(`OK     ${configFilePath(host)}: no errors\n`);
});
