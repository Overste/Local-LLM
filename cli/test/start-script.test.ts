import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TOOL_VERSION } from "../src/constants.ts";

const repoRoot = path.resolve(import.meta.dir, "..", "..");
const checkoutEntries = [
    "bin/local-llm",
    "cli/scripts",
    "cli/src",
    "compose.yaml",
    "compose.agent.yaml",
    "compose.ssh-config.yaml",
    "ollama-proxy",
    "opencode",
    "relay",
    "tunnel",
];

let tempDir = "";
let checkoutDir = "";

// bin/local-llm is a bash script, for Linux, macOS and WSL.
const testOnUnix = test.skipIf(process.platform === "win32");

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "start script-test-"));
    checkoutDir = path.join(tempDir, "checkout");
    for (const entry of checkoutEntries) {
        fs.cpSync(path.join(repoRoot, entry), path.join(checkoutDir, entry), { recursive: true });
    }
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

testOnUnix("the start script embeds a changed agent and prints only the CLI's output", () => {
    const agentPath = path.join(checkoutDir, "opencode", "config", "agents", "explore.md");
    fs.appendFileSync(agentPath, "\nA rule from after a git pull.\n");

    const result = spawnSync(path.join(checkoutDir, "bin", "local-llm"), ["version"], { encoding: "utf8" });

    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(`${TOOL_VERSION}\n`);
    const generatedDir = path.join(checkoutDir, "cli", "src", "generated");
    expect(fs.readFileSync(path.join(generatedDir, "assets.ts"), "utf8")).toContain("A rule from after a git pull.");
    expect(fs.readdirSync(generatedDir)).toEqual(["assets.ts"]);
});

testOnUnix("the start script finds its checkout through symbolic links", () => {
    const binDir = path.join(tempDir, "bin");
    fs.mkdirSync(binDir);
    fs.symlinkSync("../checkout/bin/local-llm", path.join(binDir, "relative-link"));
    fs.symlinkSync(path.join(binDir, "relative-link"), path.join(binDir, "local-llm"));

    const result = spawnSync(path.join(binDir, "local-llm"), ["version"], { encoding: "utf8", cwd: tempDir });

    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(`${TOOL_VERSION}\n`);
});

testOnUnix("the start script passes on the exit code of the CLI", () => {
    const result = spawnSync(path.join(checkoutDir, "bin", "local-llm"), ["no-such-command"], { encoding: "utf8" });

    expect(result.status).toBe(2);
});
