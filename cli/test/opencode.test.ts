import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acpCommand, containerOwner, containerRunArgs, hostToContainerPath, leftoverContainerIds } from "../src/commands/opencode.ts";
import type { ContainerOwner } from "../src/commands/opencode.ts";
import { DEFAULT_HARNESS_SETTINGS, parseConfig } from "../src/config.ts";
import type { ComposeContext } from "../src/docker.ts";
import type { HostInfo } from "../src/host.ts";
import { catchHarnessError, linuxHost, windowsHost } from "./hosts.ts";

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
            languages: [],
            harness: DEFAULT_HARNESS_SETTINGS,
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

const testOwner: ContainerOwner = { machine: "win32/DESKTOP-1/", pid: 4242 };

test("ACP runs without a TTY and through the bridge", () => {
    expect(containerRunArgs({ workdir: "/projects", command: acpCommand(), interactive: false, owner: testOwner, readOnlyMounts: [] })).toEqual([
        "run", "--build", "--quiet-build", "--rm", "--no-deps", "-T",
        "--label", "local-llm.owner-machine=win32/DESKTOP-1/", "--label", "local-llm.owner-pid=4242",
        "-w", "/projects", "opencode", "require-harness", "acp-path-bridge.ts", "opencode", "acp",
    ]);
});

// The bridge removes the editor's file and terminal capabilities on every OS, not only on Windows.
test("ACP goes through the bridge on Linux and macOS as well", () => {
    expect(acpCommand()).toEqual(["require-harness", "acp-path-bridge.ts", "opencode", "acp"]);
});

test("a terminal run keeps its TTY", () => {
    expect(containerRunArgs({ workdir: "/projects", command: ["opencode"], interactive: true, owner: testOwner, readOnlyMounts: [] })).toEqual([
        "run", "--build", "--quiet-build", "--rm", "--no-deps",
        "--label", "local-llm.owner-machine=win32/DESKTOP-1/", "--label", "local-llm.owner-pid=4242",
        "-w", "/projects", "opencode", "opencode",
    ]);
});

// The MCP server removes the container of a question by its name when the client left.
test("a run can name its container", () => {
    const args = containerRunArgs({
        workdir: "/projects",
        command: ["opencode"],
        interactive: false,
        owner: testOwner,
        readOnlyMounts: [],
        containerName: "local-llm-question-1",
    });
    expect(args.slice(0, 8)).toEqual(["run", "--build", "--quiet-build", "--rm", "--no-deps", "--name", "local-llm-question-1", "-T"]);
});

// Windows and WSL share one Docker daemon and one host name, but each has its own process ids.
test("the container owner names the OS and the WSL distro", () => {
    expect(containerOwner(windowsHost, "DESKTOP-1", 4242)).toEqual({ machine: "win32/DESKTOP-1/", pid: 4242 });
    const wslHost: HostInfo = { ...linuxHost, env: { ...linuxHost.env, WSL_DISTRO_NAME: "Ubuntu" } };
    expect(containerOwner(wslHost, "DESKTOP-1", 4242)).toEqual({ machine: "linux/DESKTOP-1/Ubuntu", pid: 4242 });
});

test("only this machine's containers whose CLI process is gone are leftovers", () => {
    const listing = [
        "aaa111\twin32/DESKTOP-1/\t100",
        "bbb222\twin32/DESKTOP-1/\t200",
        "ccc333\tlinux/DESKTOP-1/Ubuntu\t100",
        "ddd444\twin32/DESKTOP-1/\tnot-a-number",
        "",
    ].join("\n");
    const runningPids = new Set([200]);
    const ids = leftoverContainerIds(listing, "win32/DESKTOP-1/", (pid) => runningPids.has(pid));
    expect(ids).toEqual(["aaa111"]);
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
