import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "bun:test";
import { currentHost } from "../src/host.ts";
import type { CommandResult } from "../src/process-runner.ts";
import {
    checkOllamaBase,
    checkRulesFile,
    expandHome,
    isValidSshHost,
    parseContextTokens,
    parsePort,
    parseSetupOptions,
    recommendedSampling,
} from "../src/commands/setup.ts";
import { authorizedKeysLine, tunnelKeyPath } from "../src/tunnel-key.ts";
import { isValidProjectName } from "../src/commands/new-project.ts";
import { linuxHost, windowsHost } from "./hosts.ts";

test("expandHome expands a leading tilde only", () => {
    expect(expandHome("~/Projects", linuxHost)).toBe("/home/ann/Projects");
    expect(expandHome("~", windowsHost)).toBe("C:\\Users\\ann");
    expect(expandHome("/srv/~x", linuxHost)).toBe("/srv/~x");
});

test("input checks", () => {
    expect(isValidSshHost("ann@gpu-pc")).toBe(true);
    expect(isValidSshHost("-oProxyCommand=x")).toBe(false);
    expect(parsePort("11434")).toBe(11434);
    expect(parsePort("0")).toBeNull();
    expect(parsePort("abc")).toBeNull();
    expect(parseContextTokens("1024")).toBeNull();
    expect(parseContextTokens("16384")).toBe(16384);
    expect(isValidProjectName("my-app")).toBe(true);
    expect(isValidProjectName("../x")).toBe(false);
});

test("a model that runs on ollama.com is refused as the base of the agent", () => {
    expect(checkOllamaBase("gemma4:e4b")).toEqual({ ok: true, value: "gemma4:e4b" });
    expect(checkOllamaBase("kimi-k2.6:cloud").ok).toBe(false);
});

test("setup takes the folder and the model from its options", () => {
    expect(parseSetupOptions([])).toEqual({ acceptDefaults: false, projectsDir: null, modelName: null });
    expect(parseSetupOptions(["--yes", "--projects-dir", "/srv/work", "--model=gemma4:e4b"])).toEqual({
        acceptDefaults: true,
        projectsDir: "/srv/work",
        modelName: "gemma4:e4b",
    });
    for (const args of [["yes"], ["--unknown"], ["--model"], ["--yes", "extra"]]) {
        expect(parseSetupOptions(args)).toBeNull();
    }
});

const noNetworkDrive = (): CommandResult => ({ status: 1, stdout: "", stderr: "" });

test("a rules file inside the projects folder is refused", () => {
    const host = currentHost();
    // The temp folder lies in AppData on Windows, which a projects folder cannot, so use the home folder.
    const root = fs.mkdtempSync(path.join(os.homedir(), "setup-rules-test-"));
    const projectsDir = path.join(root, "projects");
    fs.mkdirSync(projectsDir);
    const insideFile = path.join(projectsDir, "rules.md");
    const outsideFile = path.join(root, "rules.md");
    fs.writeFileSync(insideFile, "x");
    fs.writeFileSync(outsideFile, "x");

    const inside = checkRulesFile(insideFile, projectsDir, host, noNetworkDrive);
    const outside = checkRulesFile(outsideFile, projectsDir, host, noNetworkDrive);
    const skipped = checkRulesFile("", projectsDir, host, noNetworkDrive);
    fs.rmSync(root, { recursive: true, force: true });

    expect(inside.ok).toBe(false);
    expect(outside).toEqual({ ok: true, value: outsideFile });
    expect(skipped).toEqual({ ok: true, value: null });
});

test("a rules file that does not exist is refused", () => {
    const result = checkRulesFile("/no/such/rules.md", "/home/ann/Projects", linuxHost, noNetworkDrive);
    expect(result.ok).toBe(false);
});

test("the tunnel key has its own file in .ssh", () => {
    expect(tunnelKeyPath(windowsHost)).toBe("C:\\Users\\ann\\.ssh\\local-llm-tunnel");
    expect(tunnelKeyPath(linuxHost)).toBe("/home/ann/.ssh/local-llm-tunnel");
});

test("the authorized_keys line limits the tunnel key to the model's port", () => {
    expect(authorizedKeysLine("ssh-ed25519 AAAAC3Nz local-llm-tunnel@laptop\n", 11434)).toBe(
        'restrict,port-forwarding,permitopen="127.0.0.1:11434",command="/bin/false" ssh-ed25519 AAAAC3Nz local-llm-tunnel@laptop',
    );
});

test("Qwen3.6 gets Qwen's sampling for coding, and another model keeps its own", () => {
    const qwenCoding = { temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0 };
    expect(recommendedSampling("qwen3.6:27b")).toEqual(qwenCoding);
    expect(recommendedSampling("Qwen3.6:35b-a3b")).toEqual(qwenCoding);
    expect(recommendedSampling("qwen3.8:27b")).toEqual({});
    expect(recommendedSampling("gpt-oss:20b")).toEqual({});
});
