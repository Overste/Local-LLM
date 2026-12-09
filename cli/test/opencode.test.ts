import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acpCommand, containerRunArgs, hostToContainerPath } from "../src/commands/opencode.ts";
import { parseConfig } from "../src/config.ts";
import type { ComposeContext } from "../src/docker.ts";
import { catchHarnessError, windowsHost } from "./hosts.ts";

const cliDir = join(import.meta.dir, "..");
const windowsProjectsDir = "C:\\Users\\Jan de Vries\\Projecten";

const windowsComposeContext: ComposeContext = {
    host: windowsHost,
    config: parseConfig(
        {
            projectsDir: windowsProjectsDir,
            model: { serverKind: "ollama", port: 11434, name: "qwen", contextTokens: 32768, ollamaBase: null },
            tunnel: null,
            rulesFile: null,
            timeZone: "Europe/Amsterdam",
        },
        "test config",
        windowsHost,
    ),
    projectsDir: windowsProjectsDir,
    runtime: { kind: "docker-desktop", rootless: false, operatingSystem: "Docker Desktop" },
    filesDir: "/files",
    runDir: "/run-dir",
    userIds: null,
};

test("ACP runs without a TTY and through the bridge", () => {
    expect(containerRunArgs({ workdir: "/projects", command: acpCommand(), interactive: false })).toEqual([
        "run", "--build", "--quiet-build", "--rm", "--no-deps", "-T", "-w", "/projects",
        "opencode", "acp-path-bridge.ts", "opencode", "acp",
    ]);
});

// The bridge removes the editor's file and terminal capabilities on every OS, not only on Windows.
test("ACP goes through the bridge on Linux and macOS as well", () => {
    expect(acpCommand()).toEqual(["acp-path-bridge.ts", "opencode", "acp"]);
});

test("a terminal run keeps its TTY", () => {
    expect(containerRunArgs({ workdir: "/projects", command: ["opencode"], interactive: true })).toEqual([
        "run", "--build", "--quiet-build", "--rm", "--no-deps", "-w", "/projects", "opencode", "opencode",
    ]);
});

test("a project folder on Windows maps to the container folder", () => {
    expect(hostToContainerPath(`${windowsProjectsDir}\\app\\src`, windowsComposeContext)).toBe("/projects/app/src");
    expect(hostToContainerPath(windowsProjectsDir, windowsComposeContext)).toBe("/projects");
});

test("a working folder outside the projects folder is refused", () => {
    const error = catchHarnessError(() => hostToContainerPath("D:\\other", windowsComposeContext));
    expect(error.what).toContain("D:\\other");
    expect(error.fix).toMatch(/open a project inside/);
});

test("acp before setup writes nothing on stdout and says to run setup", () => {
    const emptyTemp = mkdtempSync(join(tmpdir(), "no-config-"));
    const result = spawnSync(process.execPath, ["src/main.ts", "acp"], {
        cwd: cliDir,
        env: {
            ...process.env,
            HOME: emptyTemp,
            USERPROFILE: emptyTemp,
            XDG_CONFIG_HOME: emptyTemp,
            APPDATA: emptyTemp,
            LOCALAPPDATA: emptyTemp,
        },
        encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("local-llm setup");
});
