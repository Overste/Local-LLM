import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_HARNESS_SETTINGS, saveConfig, type HarnessConfig } from "../src/config.ts";
import { currentHost, type HostInfo } from "../src/host.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { prepareRun, readProjectRules, toolPaths } from "../src/prepare.ts";
import { checkProjectsDir } from "../src/projects-dir.ts";
import { linuxHost } from "./hosts.ts";

const config: HarnessConfig = {
    projectsDir: "/home/ann/Projects",
    model: { serverKind: "ollama", port: 11434, name: "agent", contextTokens: 65536, ollamaBase: "qwen3.6:27b", sampling: {}, keepAliveMinutes: null, reasoningEffort: null, draftTokens: null },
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

const dockerInfoJson = JSON.stringify({ OperatingSystem: "Docker Desktop", SecurityOptions: ["name=seccomp"] });

const fakeDockerRunner: CommandRunner = (command, args) => {
    const line = [command, ...args].join(" ");
    if (line.startsWith("docker info")) {
        return { status: 0, stdout: dockerInfoJson, stderr: "" };
    }
    if (line === "docker compose version") {
        return { status: 0, stdout: "Docker Compose version v2.40.0", stderr: "" };
    }
    return { status: 1, stdout: "", stderr: `unexpected command: ${line}` };
};

let tempDir = "";

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "prepare-test-"));
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

test("toolPaths protects the rules file and the config folder", () => {
    const paths = toolPaths(linuxHost, { ...config, rulesFile: "/home/ann/rules.md" });
    expect(paths).toContain("/home/ann/.config/local-llm");
    expect(paths).toContain("/home/ann/rules.md");
});

test("toolPaths protects the rules of each project", () => {
    const paths = toolPaths(linuxHost, { ...config, projectRules: { shop: "/home/ann/Projects/shop/rules.md" } });
    expect(checkProjectsDir("/home/ann/Projects", { host: linuxHost, toolPaths: paths }))
        .toContain("holds the tool's own files: /home/ann/Projects/shop/rules.md");
});

test("readProjectRules gives the text of each file, and names the project of a missing one", () => {
    const rulesFile = path.join(tempDir, "shop.md");
    fs.writeFileSync(rulesFile, "Use tabs.");
    expect(readProjectRules(linuxHost, { ...config, projectRules: { shop: rulesFile } })).toEqual({ shop: "Use tabs." });
    const missingFile = path.join(tempDir, "missing.md");
    expect(() => readProjectRules(linuxHost, { ...config, projectRules: { shop: missingFile } })).toThrow(/missing\.md does not exist/);
});

test("toolPaths protects the tunnel key and its public key", () => {
    const tunnel = { sshHost: "ann@gpu-pc", sshKey: "/home/ann/Projects/keys/tunnel", useAgent: false, remotePort: null };
    const paths = toolPaths(linuxHost, { ...config, tunnel });
    expect(paths).toContain("/home/ann/Projects/keys/tunnel");
    expect(paths).toContain("/home/ann/Projects/keys/tunnel.pub");
    expect(checkProjectsDir("/home/ann/Projects", { host: linuxHost, toolPaths: paths }))
        .toContain("holds the tool's own files: /home/ann/Projects/keys/tunnel");
});

test("prepareRun writes the run files", () => {
    const host: HostInfo = {
        ...currentHost(),
        homeDir: tempDir,
        env: {
            APPDATA: path.join(tempDir, "AppData", "Roaming"),
            LOCALAPPDATA: path.join(tempDir, "AppData", "Local"),
            XDG_CONFIG_HOME: path.join(tempDir, "config"),
            XDG_DATA_HOME: path.join(tempDir, "data"),
        },
    };
    saveConfig(host, { ...config, projectsDir: path.join(tempDir, "Projects") });

    const context = prepareRun(host, fakeDockerRunner);

    const openCodeConfig = JSON.parse(fs.readFileSync(path.join(context.runDir, "opencode.json"), "utf8"));
    expect(openCodeConfig.model).toBe("ollama/agent");
    expect(fs.readFileSync(path.join(context.runDir, "opencode-rules.md"), "utf8")).toBe("");
    expect(fs.existsSync(path.join(context.filesDir, "compose.yaml"))).toBe(true);
    const buildAgent = fs.readFileSync(path.join(context.runDir, "agents", "build.md"), "utf8");
    expect(buildAgent).toContain(`\nsteps: ${config.harness.steps.build}\n`);
    expect(fs.existsSync(path.join(tempDir, "Projects"))).toBe(true);
});
