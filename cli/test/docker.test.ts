import { expect, test } from "bun:test";
import { DEFAULT_HARNESS_SETTINGS, parseConfig } from "../src/config.ts";
import type { HarnessConfig } from "../src/config.ts";
import {
    composeEnvironment,
    composeFileArgs,
    containerProjectsDir,
    containerUser,
    detectDockerRuntime,
    parseDockerInfo,
    relaySettings,
} from "../src/docker.ts";
import type { ComposeContext, DockerRuntime, RelaySettings } from "../src/docker.ts";
import type { HostInfo } from "../src/host.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { catchHarnessError, linuxHost, macHost, windowsHost } from "./hosts.ts";

const desktop: DockerRuntime = { kind: "docker-desktop", rootless: false, operatingSystem: "Docker Desktop" };
const engineRootless: DockerRuntime = { kind: "docker-engine", rootless: true, operatingSystem: "Ubuntu 24.04" };
const engineRootful: DockerRuntime = { kind: "docker-engine", rootless: false, operatingSystem: "Ubuntu 24.04" };

function buildConfig(host: HostInfo, projectsDir: string, tunnel: unknown): HarnessConfig {
    return parseConfig(
        {
            projectsDir,
            model: { serverKind: "ollama", port: 11434, name: "qwen", contextTokens: 32768, ollamaBase: null, sampling: {}, keepAliveMinutes: null, reasoningEffort: null, draftTokens: null },
            tunnel,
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
        host,
    );
}

function windowsContext(projectsDir: string): ComposeContext {
    return {
        host: windowsHost,
        config: buildConfig(windowsHost, projectsDir, null),
        projectsDir,
        windowsProjectsDir: projectsDir,
        runtime: desktop,
        filesDir: "/files",
        runDir: "/run-dir",
        userIds: null,
        foundLanguages: [],
    };
}

function linuxContext(projectsDir: string): ComposeContext {
    return {
        host: linuxHost,
        config: buildConfig(linuxHost, projectsDir, null),
        projectsDir,
        windowsProjectsDir: projectsDir,
        runtime: desktop,
        filesDir: "/files",
        runDir: "/run-dir",
        userIds: { uid: 1000, gid: 1000 },
        foundLanguages: [],
    };
}

function linuxTunnelContext(useAgent: boolean): ComposeContext {
    const tunnel = { sshHost: "gpu-box", sshKey: "/home/ann/.ssh/tunnel_key", useAgent, remotePort: null };
    return {
        ...linuxContext("/home/ann/Projects"),
        config: buildConfig(linuxHost, "/home/ann/Projects", tunnel),
    };
}

test("Docker Desktop is recognised on every OS", () => {
    expect(parseDockerInfo('{"OperatingSystem":"Docker Desktop","SecurityOptions":[]}', windowsHost).kind).toBe("docker-desktop");
});
test("rootless Docker Engine on Linux", () => {
    const runtime = parseDockerInfo('{"OperatingSystem":"Ubuntu 24.04","SecurityOptions":["name=seccomp,profile=builtin","name=rootless"]}', linuxHost);
    expect(runtime).toEqual({ kind: "docker-engine", rootless: true, operatingSystem: "Ubuntu 24.04" });
});
test("OrbStack on macOS counts as other", () => {
    expect(parseDockerInfo('{"OperatingSystem":"OrbStack","SecurityOptions":[]}', macHost).kind).toBe("other");
});
test("invalid JSON from docker info names the command", () => {
    const error = catchHarnessError(() => parseDockerInfo("not json", linuxHost));
    expect(error.what).toContain("docker info");
});
const relayCases: Array<[DockerRuntime, RelaySettings]> = [
    [{ kind: "docker-engine", rootless: false, operatingSystem: "" }, { networkMode: "host", target: "127.0.0.1:11434" }],
    [{ kind: "docker-engine", rootless: true, operatingSystem: "" }, { networkMode: "bridge", target: "10.0.2.2:11434" }],
    [{ kind: "docker-desktop", rootless: false, operatingSystem: "" }, { networkMode: "bridge", target: "host.docker.internal:11434" }],
    [{ kind: "other", rootless: false, operatingSystem: "" }, { networkMode: "bridge", target: "host.docker.internal:11434" }],
];
test.each(relayCases)("relay for %o", (runtime, expected) => {
    expect(relaySettings(runtime, 11434)).toEqual(expected);
});
test("container user per runtime", () => {
    expect(containerUser(engineRootless, linuxHost, { uid: 1000, gid: 1000 })).toBe("0:0");
    expect(containerUser(desktop, windowsHost, null)).toBe("1000:1000");
    expect(containerUser(desktop, macHost, { uid: 501, gid: 20 })).toBe("501:20");
    expect(containerUser(engineRootful, linuxHost, null)).toBe("1000:1000");
});
test("container projects folder", () => {
    expect(containerProjectsDir("C:\\Projecten", windowsHost)).toBe("/projects");
    expect(containerProjectsDir("/home/ann/Projects", linuxHost)).toBe("/home/ann/Projects");
});
test("Windows mounts the projects folder at /projects and keeps spaces", () => {
    const environment = composeEnvironment(windowsContext("C:\\Users\\Jan de Vries\\Projecten"));
    expect(environment.PROJECTS_DIR_HOST).toBe("C:\\Users\\Jan de Vries\\Projecten");
    expect(environment.PROJECTS_DIR).toBe("/projects");
    expect(environment.WINDOWS_PROJECTS_DIR).toBe("C:\\Users\\Jan de Vries\\Projecten");
    expect(environment.EDITOR_MAY_USE_LINUX_PATHS).toBe("no");
});
test("Linux mounts the projects folder at the same path, so the ACP bridge maps no path", () => {
    const environment = composeEnvironment(linuxContext("/home/zoë/Projects"));
    expect(environment.PROJECTS_DIR).toBe("/home/zoë/Projects");
    expect(environment.WINDOWS_PROJECTS_DIR).toBe("/home/zoë/Projects");
});
test("under WSL the ACP bridge gets the Windows name of the projects folder", () => {
    const context = { ...linuxContext("/mnt/e/projects"), windowsProjectsDir: "E:\\projects" };
    const environment = composeEnvironment(context);
    expect(environment.PROJECTS_DIR).toBe("/mnt/e/projects");
    expect(environment.WINDOWS_PROJECTS_DIR).toBe("E:\\projects");
    expect(environment.EDITOR_MAY_USE_LINUX_PATHS).toBe("yes");
});
test("the image versions come from the constants", () => {
    const environment = composeEnvironment(linuxContext("/home/ann/Projects"));
    expect(environment.ALPINE_IMAGE_TAG).toBe("3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f");
    expect(environment.NODE_IMAGE_TAG).toBe("22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298");
    expect(environment.NGINX_IMAGE_TAG).toBe("1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce");
    expect(environment.OPENCODE_VERSION).toBe("2.6.7");
});
test("EXTRA_PACKAGES holds the Debian packages of the languages in the config and those of the projects", () => {
    const context = linuxContext("/home/ann/Projects");
    expect(composeEnvironment(context).EXTRA_PACKAGES).toBe("");
    const withGo = { ...context, config: { ...context.config, languages: ["go"] } };
    expect(composeEnvironment(withGo).EXTRA_PACKAGES).toBe("golang-go");
    const withFoundLanguages = { ...withGo, foundLanguages: ["go", "ruby"] };
    expect(composeEnvironment(withFoundLanguages).EXTRA_PACKAGES).toBe("golang-go ruby");
});
test("FOUND_CODE follows harness.foundCode", () => {
    const context = linuxContext("/home/ann/Projects");
    expect(composeEnvironment(context).FOUND_CODE).toBe("on");
    const withoutFoundCode = { ...context, config: { ...context.config, harness: { ...context.config.harness, foundCode: false } } };
    expect(composeEnvironment(withoutFoundCode).FOUND_CODE).toBe("off");
});
test("the limits and the thinking of each agent come from harness", () => {
    const context = linuxContext("/home/ann/Projects");
    const defaults = composeEnvironment(context);
    expect(defaults.MEMORY_LIMIT).toBe("8g");
    expect(defaults.TEST_TIME_LIMIT_SECONDS).toBe("300");
    expect(defaults.AGENT_THINKING).toBe("{}");

    const reasoningEffort = { build: "none", plan: null, explore: null, review: null };
    const harness = { ...context.config.harness, memoryGigabytes: 16, testMinutes: 20, reasoningEffort };
    const changed = composeEnvironment({ ...context, config: { ...context.config, harness } });
    expect(changed.MEMORY_LIMIT).toBe("16g");
    expect(changed.TEST_TIME_LIMIT_SECONDS).toBe("1200");
    expect(changed.AGENT_THINKING).toBe('{"build":"none"}');
});
test("REVIEW holds the settings of the review only when it must always start", () => {
    const context = linuxContext("/home/ann/Projects");
    expect(composeEnvironment(context).REVIEW).toBe("");
    const review = { when: "always" as const, minimumLines: 5, rounds: 3, instructions: "Check the units.", model: null };
    const harness = { ...context.config.harness, review };
    const environment = composeEnvironment({ ...context, config: { ...context.config, harness } });
    expect(environment.REVIEW).toBe('{"minimumLines":5,"rounds":3,"instructions":"Check the units."}');
});
test("TEST_SOCKET is empty without test commands", () => {
    const context = linuxContext("/home/ann/Projects");
    expect(composeEnvironment(context).TEST_SOCKET).toBe("");
    const withTests = { ...context, config: { ...context.config, testCommands: { "my-app": "npm test" } } };
    expect(composeEnvironment(withTests).TEST_SOCKET).toBe("/test-runner/runner.sock");
});
test("without a tunnel the key paths point at a file that does not exist", () => {
    const environment = composeEnvironment(linuxContext("/home/ann/Projects"));
    expect(environment.SSH_HOST).toBe("");
    expect(environment.SSH_CONFIG).toBe("");
    expect(environment.TUNNEL_SSH_KEY).toBe("/run-dir/no-tunnel");
    expect(environment.SSH_KNOWN_HOSTS).toBe("/run-dir/no-tunnel");
    expect("SSH_AUTH_SOCK" in environment).toBe(false);
});
test("with a tunnel the SSH paths come from the home folder and the config", () => {
    const environment = composeEnvironment(linuxTunnelContext(false));
    expect(environment.SSH_HOST).toBe("gpu-box");
    expect(environment.TUNNEL_SSH_KEY).toBe("/home/ann/.ssh/tunnel_key");
    expect(environment.SSH_KNOWN_HOSTS).toBe("/home/ann/.ssh/known_hosts");
    expect(environment.SSH_CONFIG).toBe("/home/ann/.ssh/config");
    expect("SSH_AUTH_SOCK" in environment).toBe(false);
});
test("the agent socket is passed only with useAgent", () => {
    const context = linuxTunnelContext(true);
    const withSocket: ComposeContext = { ...context, host: { ...linuxHost, env: { SSH_AUTH_SOCK: "/tmp/agent.sock" } } };
    expect(composeEnvironment(withSocket).SSH_AUTH_SOCK).toBe("/tmp/agent.sock");
    expect("SSH_AUTH_SOCK" in composeEnvironment(context)).toBe(false);
});
test("useAgent without SSH_AUTH_SOCK stops only a command with the tunnel", () => {
    const context = linuxTunnelContext(true);

    const error = catchHarnessError(() => composeFileArgs(context, ["tunnel"], false));
    expect(error.what).toContain("SSH_AUTH_SOCK");

    // acp, opencode, exec and verify run the opencode profile; up starts the proxy with harness.
    for (const profile of ["opencode", "harness"]) {
        expect(composeFileArgs(context, [profile], false)).toEqual([
            "--project-directory", "/files",
            "-f", "/files/compose.yaml",
            "--profile", profile,
        ]);
    }
});
test("compose files are full paths, with the overlays a tunnel needs", () => {
    const context = linuxTunnelContext(true);
    const withSocket: ComposeContext = { ...context, host: { ...linuxHost, env: { SSH_AUTH_SOCK: "/tmp/agent.sock" } } };
    const args = composeFileArgs(withSocket, ["tunnel"], true);
    expect(args).toEqual([
        "--project-directory", "/files",
        "-f", "/files/compose.yaml",
        "-f", "/files/compose.agent.yaml",
        "-f", "/files/compose.ssh-config.yaml",
        "--profile", "tunnel",
    ]);
});
test("compose files without a tunnel have no overlays", () => {
    const args = composeFileArgs(linuxContext("/home/ann/Projects"), [], true);
    expect(args).toEqual(["--project-directory", "/files", "-f", "/files/compose.yaml"]);
});
test("Docker that does not answer gives the fix for this OS", () => {
    const notRunning: CommandRunner = () => ({ status: 1, stdout: "", stderr: "Cannot connect to the Docker daemon" });
    expect(catchHarnessError(() => detectDockerRuntime(macHost, notRunning)).fix).toBe("start Docker Desktop");
    expect(catchHarnessError(() => detectDockerRuntime(linuxHost, notRunning)).fix).toBe("sudo systemctl start docker");
});
test("a missing docker command points to the install page", () => {
    const missing: CommandRunner = () => ({ status: 127, stdout: "", stderr: "not found" });
    expect(catchHarnessError(() => detectDockerRuntime(windowsHost, missing)).fix).toContain("docs.docker.com/desktop");
    expect(catchHarnessError(() => detectDockerRuntime(linuxHost, missing)).fix).toContain("docs.docker.com/engine/install");
});
test("a missing Compose plugin is reported", () => {
    const noCompose: CommandRunner = (command, args) => {
        if (args[0] === "info") {
            return { status: 0, stdout: '{"OperatingSystem":"Docker Desktop","SecurityOptions":[]}', stderr: "" };
        }
        return { status: 1, stdout: "", stderr: "unknown command" };
    };
    expect(catchHarnessError(() => detectDockerRuntime(linuxHost, noCompose)).fix).toContain("install the Docker Compose plugin");
});
