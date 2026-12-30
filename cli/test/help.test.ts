import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const cliRoot = path.resolve(import.meta.dir, "..");
const commandNames = ["up", "down", "rebuild", "ui", "opencode", "acp", "exec", "verify", "config", "setup", "new-project", "update", "version"];

let tempDir = "";

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "help-test-"));
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

// LOCAL_LLM_HOME is an empty folder, so a command that starts instead of showing its help stops at
// the missing config.
function runCli(args: string[]) {
    return spawnSync(process.execPath, ["src/main.ts", ...args], {
        cwd: cliRoot,
        env: { ...process.env, LOCAL_LLM_HOME: tempDir },
        encoding: "utf8",
        timeout: 30_000,
    });
}

for (const commandName of commandNames) {
    test(`${commandName} --help shows the help of ${commandName} and does not run it`, () => {
        const result = runCli([commandName, "--help"]);

        expect(result.stderr).toBe("");
        expect(result.stdout).toStartWith(`usage: local-llm ${commandName}`);
        expect(result.stdout).toContain("\nexample");
        expect(result.status).toBe(0);
    });
}

test("the general help names every command", () => {
    const result = runCli(["--help"]);

    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    for (const commandName of commandNames) {
        expect(result.stdout).toMatch(new RegExp(`^  ${commandName} `, "m"));
    }
    expect(result.stdout).toContain("--profile <name>");
});

test("-h and help show the same as --help", () => {
    expect(runCli(["-h"]).stdout).toStartWith("usage:");
    expect(runCli(["-h"]).stdout).toBe(runCli(["--help"]).stdout);
    expect(runCli(["help"]).stdout).toBe(runCli(["--help"]).stdout);
    expect(runCli(["verify", "-h"]).stdout).toBe(runCli(["verify", "--help"]).stdout);
    expect(runCli(["help", "verify"]).stdout).toBe(runCli(["verify", "--help"]).stdout);
});

test("--help also works after another argument", () => {
    const result = runCli(["config", "check", "--help"]);

    expect(result.stdout).toStartWith("usage: local-llm config");
    expect(result.status).toBe(0);
});

test("--help after the first argument of exec belongs to the command in the container", () => {
    const result = runCli(["exec", "go", "--help"]);

    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("error:");
    expect(result.status).toBe(1);
});

test("--help after the first argument of opencode belongs to OpenCode", () => {
    const result = runCli(["opencode", "run", "--help"]);

    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("error:");
    expect(result.status).toBe(1);
});

test("a wrong option shows the help of that command as an error", () => {
    const result = runCli(["verify", "--no-agents"]);

    expect(result.stdout).toBe("");
    expect(result.stderr).toStartWith("usage: local-llm verify");
    expect(result.status).toBe(2);
});

test("an unknown command shows the general help as an error", () => {
    for (const args of [[], ["verfy"], ["verfy", "--help"], ["help", "verfy"]]) {
        const result = runCli(args);

        expect(result.stdout).toBe("");
        expect(result.stderr).toStartWith("usage: local-llm <command>");
        expect(result.status).toBe(2);
    }
});
