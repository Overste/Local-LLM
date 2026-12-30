import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acpCommand, checkProxyRuns, containerOwner, containerRunArgs, hostToContainerPath, leftoverContainerIds, projectFolderOfTerminal } from "../src/commands/opencode.ts";
import type { ContainerOwner } from "../src/commands/opencode.ts";
import { DEFAULT_HARNESS_SETTINGS, parseConfig } from "../src/config.ts";
import type { ComposeContext } from "../src/docker.ts";
import { currentHost } from "../src/host.ts";
import type { HostInfo } from "../src/host.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { catchHarnessError, linuxHost, windowsHost } from "./hosts.ts";

const cliDir = join(import.meta.dir, "..");
const windowsProjectsDir = "C:\\Users\\Jan de Vries\\Projecten";

const windowsComposeContext: ComposeContext = {
    host: windowsHost,
    config: parseConfig(
        {
            projectsDir: windowsProjectsDir,
            model: { serverKind: "ollama", port: 11434, name: "qwen", contextTokens: 32768, ollamaBase: null, sampling: {}, keepAliveMinutes: null, reasoningEffort: null, draftTokens: null },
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
        },
        "test config",
        windowsHost,
    ),
    projectsDir: windowsProjectsDir,
    windowsProjectsDir,
    runtime: { kind: "docker-desktop", rootless: false, operatingSystem: "Docker Desktop" },
    filesDir: "/files",
    runDir: "/run-dir",
    userIds: null,
    foundLanguages: [],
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

test("OpenCode opens the project that the terminal is in", () => {
    const host = currentHost();
    const projectsDir = mkdtempSync(join(tmpdir(), "terminal-folder-"));
    const repository = join(projectsDir, "shop");
    const folderInRepository = join(repository, "src", "Order");
    const folderWithoutGit = join(projectsDir, "notes", "2026");
    mkdirSync(join(repository, ".git"), { recursive: true });
    mkdirSync(folderInRepository, { recursive: true });
    mkdirSync(folderWithoutGit, { recursive: true });

    const fromRepository = projectFolderOfTerminal(repository, projectsDir, host);
    const fromFolderInRepository = projectFolderOfTerminal(folderInRepository, projectsDir, host);
    const fromFolderWithoutGit = projectFolderOfTerminal(folderWithoutGit, projectsDir, host);
    rmSync(projectsDir, { recursive: true, force: true });

    expect(fromRepository).toBe(repository);
    expect(fromFolderInRepository).toBe(repository);
    expect(fromFolderWithoutGit).toBe(folderWithoutGit);
});

test("outside a project, OpenCode opens the projects folder", () => {
    expect(projectFolderOfTerminal(windowsProjectsDir, windowsProjectsDir, windowsHost)).toBeNull();
    expect(projectFolderOfTerminal("C:\\Users", windowsProjectsDir, windowsHost)).toBeNull();
    expect(projectFolderOfTerminal("D:\\other", windowsProjectsDir, windowsHost)).toBeNull();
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

function composeListing(stdout: string): CommandRunner {
    return () => ({ status: 0, stdout, stderr: "" });
}

test("OpenCode starts when the relay and the proxy run", () => {
    expect(() => checkProxyRuns(windowsComposeContext, false, composeListing("ollama-proxy\nrelay\n"))).not.toThrow();
});

test("without the relay or the proxy, the error says to run up", () => {
    for (const listing of ["", "relay\n", "ollama-proxy\n"]) {
        const error = catchHarnessError(() => checkProxyRuns(windowsComposeContext, false, composeListing(listing)));
        expect(error.what).toBe("the containers that connect OpenCode to the model server do not run");
        expect(error.fix).toBe("run: local-llm up");
    }
});

test("a failing docker compose ps shows what Docker says", () => {
    const failing: CommandRunner = () => ({ status: 1, stdout: "", stderr: "no such project\n" });
    const error = catchHarnessError(() => checkProxyRuns(windowsComposeContext, false, failing));
    expect(error.what).toContain("no such project");
});
