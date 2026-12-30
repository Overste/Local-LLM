import { runFilteredAcp } from "./acp-filter.ts";
import {
    ALPINE_IMAGE_TAG,
    CONTAINER_PROJECTS_DIR_ON_WINDOWS,
    NGINX_IMAGE_TAG,
    NODE_IMAGE_TAG,
    OPENCODE_VERSION,
    TOOL_NAME,
} from "./constants.ts";
import { foundCodeProblem, modelServerPort } from "./config.ts";
import type { HarnessConfig } from "./config.ts";
import { pathFor } from "./host.ts";
import { extraPackages } from "./language-packs.ts";
import type { HostInfo } from "./host.ts";
import { HarnessError } from "./output.ts";
import { runInteractive } from "./process-runner.ts";
import type { CommandResult, CommandRunner, RunOptions } from "./process-runner.ts";

export type DockerRuntimeKind = "docker-desktop" | "docker-engine" | "other";

export interface DockerRuntime {
    kind: DockerRuntimeKind;
    rootless: boolean;
    operatingSystem: string;
}

export interface RelaySettings {
    networkMode: "host" | "bridge";
    target: string;
}

export interface UserIds {
    uid: number;
    gid: number;
}

export interface ComposeContext {
    host: HostInfo;
    config: HarnessConfig;
    projectsDir: string;
    // The projects folder as an editor on Windows names it. Outside Windows and WSL it equals
    // projectsDir. See windowsProjectsDir in wsl.ts.
    windowsProjectsDir: string;
    runtime: DockerRuntime;
    filesDir: string;
    runDir: string;
    userIds: UserIds | null;
    // The languages that the projects use, besides those in the config: see found-languages.ts.
    foundLanguages: string[];
}

const DOCKER_INFO_COMMAND = 'docker info --format "{{json .}}"';
const DESKTOP_INSTALL_PAGE = "https://docs.docker.com/desktop/";
const ENGINE_INSTALL_PAGE = "https://docs.docker.com/engine/install/";

function installPage(host: HostInfo): string {
    if (host.os === "linux") {
        return ENGINE_INSTALL_PAGE;
    }
    return DESKTOP_INSTALL_PAGE;
}

export function parseDockerInfo(json: string, host: HostInfo): DockerRuntime {
    let parsed: unknown;
    try {
        parsed = JSON.parse(json);
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new HarnessError(`\`${DOCKER_INFO_COMMAND}\` did not print valid JSON: ${reason}`);
    }
    if (typeof parsed !== "object" || parsed === null) {
        throw new HarnessError(`\`${DOCKER_INFO_COMMAND}\` printed ${json.trim()}, not a JSON object`);
    }
    const info = parsed as Record<string, unknown>;

    const operatingSystem = typeof info.OperatingSystem === "string" ? info.OperatingSystem : "";

    let rootless = false;
    if (Array.isArray(info.SecurityOptions)) {
        for (const option of info.SecurityOptions) {
            if (typeof option === "string" && option.split(",").includes("name=rootless")) {
                rootless = true;
            }
        }
    }

    if (operatingSystem === "Docker Desktop") {
        return { kind: "docker-desktop", rootless, operatingSystem };
    }
    if (host.os === "linux") {
        return { kind: "docker-engine", rootless, operatingSystem };
    }
    return { kind: "other", rootless, operatingSystem };
}

export function detectDockerRuntime(host: HostInfo, runCommand: CommandRunner): DockerRuntime {
    const infoResult = runCommand("docker", ["info", "--format", "{{json .}}"]);
    if (infoResult.status === 127) {
        throw new HarnessError("the docker command was not found", `install Docker: ${installPage(host)}`);
    }
    if (infoResult.status !== 0) {
        let startFix = "start Docker Desktop";
        if (host.os === "linux") {
            startFix = "sudo systemctl start docker";
        }
        throw new HarnessError(
            `\`${DOCKER_INFO_COMMAND}\` failed with status ${infoResult.status}: ${infoResult.stderr.trim()}`,
            startFix,
        );
    }
    const runtime = parseDockerInfo(infoResult.stdout, host);

    const composeResult = runCommand("docker", ["compose", "version"]);
    if (composeResult.status !== 0) {
        throw new HarnessError(
            `\`docker compose version\` failed with status ${composeResult.status}: ${composeResult.stderr.trim()}`,
            `install the Docker Compose plugin: ${installPage(host)}`,
        );
    }
    return runtime;
}

export function relaySettings(runtime: DockerRuntime, port: number): RelaySettings {
    if (runtime.kind === "docker-engine" && !runtime.rootless) {
        return { networkMode: "host", target: `127.0.0.1:${port}` };
    }
    if (runtime.kind === "docker-engine") {
        // Rootless Docker reaches the host through the gateway address of its slirp4netns network.
        return { networkMode: "bridge", target: `10.0.2.2:${port}` };
    }
    return { networkMode: "bridge", target: `host.docker.internal:${port}` };
}

export function containerUser(runtime: DockerRuntime, host: HostInfo, ids: UserIds | null): string {
    if (runtime.rootless) {
        return "0:0";
    }
    if (host.os === "win32" || ids === null) {
        return "1000:1000";
    }
    return `${ids.uid}:${ids.gid}`;
}

export function containerProjectsDir(projectsDir: string, host: HostInfo): string {
    if (host.os === "win32") {
        return CONTAINER_PROJECTS_DIR_ON_WINDOWS;
    }
    return projectsDir;
}

// Where opencode/test-runner.ts listens, in both containers.
export const TEST_SOCKET = "/test-runner/runner.sock";

export function hasTestCommands(config: HarnessConfig): boolean {
    return Object.keys(config.testCommands).length > 0;
}

// Only the agents with a value of their own, for the plugin agent-thinking.ts.
function chosenReasoningEfforts(config: HarnessConfig): Record<string, string> {
    const chosen: Record<string, string> = {};
    for (const [agent, effort] of Object.entries(config.harness.reasoningEffort)) {
        if (effort !== null) {
            chosen[agent] = effort;
        }
    }
    return chosen;
}

// For the plugin check-after-change.ts. Empty: it then starts no review.
function automaticReview(config: HarnessConfig): string {
    const { when, minimumLines, rounds, instructions } = config.harness.review;
    if (when !== "always") {
        return "";
    }
    return JSON.stringify({ minimumLines, rounds, instructions });
}

export function composeEnvironment(context: ComposeContext): Record<string, string> {
    const { host, config, runtime } = context;
    const hostPath = pathFor(host);
    const relay = relaySettings(runtime, config.model.port);

    let foundCode = "on";
    if (foundCodeProblem(config) !== null) {
        foundCode = "off";
    }

    // Empty: the plugin check-after-change.ts then runs no tests.
    let testSocket = "";
    if (hasTestCommands(config)) {
        testSocket = TEST_SOCKET;
    }

    const environment: Record<string, string> = {
        COMPOSE_PROJECT_NAME: TOOL_NAME,
        OPENCODE_VERSION,
        NGINX_IMAGE_TAG,
        ALPINE_IMAGE_TAG,
        NODE_IMAGE_TAG,
        MODEL_PORT: String(config.model.port),
        REMOTE_MODEL_PORT: String(modelServerPort(config)),
        RELAY_NETWORK_MODE: relay.networkMode,
        RELAY_TARGET: relay.target,
        PROJECTS_DIR_HOST: context.projectsDir,
        PROJECTS_DIR: containerProjectsDir(context.projectsDir, host),
        // Both for the ACP bridge, which translates the paths of an editor on Windows.
        WINDOWS_PROJECTS_DIR: context.windowsProjectsDir,
        EDITOR_MAY_USE_LINUX_PATHS: host.os === "win32" ? "no" : "yes",
        CONTAINER_USER: containerUser(runtime, host, context.userIds),
        TZ: config.timeZone,
        EXTRA_PACKAGES: extraPackages([...config.languages, ...context.foundLanguages], config.packages),
        RUN_DIR: context.runDir,
        FOUND_CODE: foundCode,
        TEST_SOCKET: testSocket,
        REVIEW: automaticReview(config),
        AGENT_THINKING: JSON.stringify(chosenReasoningEfforts(config)),
        PROTECTED_FILES: JSON.stringify(config.protectedFiles),
        MEMORY_LIMIT: `${config.harness.memoryGigabytes}g`,
        TEST_TIME_LIMIT_SECONDS: String(config.harness.testMinutes * 60),
    };

    const tunnel = config.tunnel;
    if (tunnel === null) {
        // Compose refuses an empty bind source even when the tunnel profile is off,
        // so these point at a path that does not exist.
        const missingPath = hostPath.join(context.runDir, "no-tunnel");
        environment.SSH_HOST = "";
        environment.TUNNEL_SSH_KEY = missingPath;
        environment.SSH_KNOWN_HOSTS = missingPath;
        environment.SSH_CONFIG = "";
        return environment;
    }

    environment.SSH_HOST = tunnel.sshHost;
    environment.TUNNEL_SSH_KEY = tunnel.sshKey;
    environment.SSH_KNOWN_HOSTS = hostPath.join(host.homeDir, ".ssh", "known_hosts");
    environment.SSH_CONFIG = hostPath.join(host.homeDir, ".ssh", "config");
    // composeFileArgs requires the socket when a command starts the tunnel.
    const agentSocket = host.env.SSH_AUTH_SOCK;
    if (tunnel.useAgent && agentSocket !== undefined && agentSocket !== "") {
        environment.SSH_AUTH_SOCK = agentSocket;
    }
    return environment;
}

// docker compose resolves -f paths against the current folder, so every file is a full path.
export function composeFileArgs(context: ComposeContext, profiles: string[], sshConfigExists: boolean): string[] {
    const hostPath = pathFor(context.host);
    const tunnel = context.config.tunnel;

    const args: string[] = [
        "--project-directory",
        context.filesDir,
        "-f",
        hostPath.join(context.filesDir, "compose.yaml"),
    ];
    // Only the tunnel uses the SSH agent. Compose refuses the overlay's empty bind source
    // without a socket, so acp, opencode, exec and verify leave the overlay out and work
    // without an agent.
    if (tunnel !== null && tunnel.useAgent && profiles.includes("tunnel")) {
        const agentSocket = context.host.env.SSH_AUTH_SOCK;
        if (agentSocket === undefined || agentSocket === "") {
            throw new HarnessError(
                "tunnel.useAgent is true, but SSH_AUTH_SOCK is not set",
                "start an SSH agent and load the tunnel key, or set tunnel.useAgent to false",
            );
        }
        args.push("-f", hostPath.join(context.filesDir, "compose.agent.yaml"));
    }
    if (tunnel !== null && sshConfigExists) {
        args.push("-f", hostPath.join(context.filesDir, "compose.ssh-config.yaml"));
    }
    for (const profile of profiles) {
        args.push("--profile", profile);
    }
    return args;
}

// The runner's env replaces process.env, so the merge happens here.
function mergedEnvironment(context: ComposeContext): Record<string, string> {
    const merged: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env)) {
        if (value !== undefined) {
            merged[name] = value;
        }
    }
    return { ...merged, ...composeEnvironment(context) };
}

export function runCompose(
    context: ComposeContext,
    args: string[],
    runCommand: CommandRunner,
    options: RunOptions = {},
): CommandResult {
    return runCommand("docker", ["compose", ...args], { ...options, env: mergedEnvironment(context) });
}

export function runComposeInteractive(context: ComposeContext, args: string[]): Promise<number> {
    return runInteractive("docker", ["compose", ...args], mergedEnvironment(context));
}

// For ACP: the editor's stdin and stdout pass through the filter in acp-filter.ts.
export function runComposeFiltered(context: ComposeContext, args: string[]): Promise<number> {
    return runFilteredAcp("docker", ["compose", ...args], mergedEnvironment(context));
}
