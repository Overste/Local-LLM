import { existsSync } from "node:fs";
import { TOOL_NAME } from "../constants.ts";
import { composeFileArgs, containerProjectsDir, runComposeFiltered, runComposeInteractive } from "../docker.ts";
import type { ComposeContext } from "../docker.ts";
import { pathFor } from "../host.ts";
import type { HostInfo } from "../host.ts";
import { HarnessError } from "../output.ts";
import { prepareRun } from "../prepare.ts";
import { isInside } from "../projects-dir.ts";
import { runCommand } from "../process-runner.ts";

const EXEC_USAGE = `${TOOL_NAME} exec [--workdir <folder>] <command> [arguments]`;

export interface ContainerRunOptions {
    workdir: string;
    command: string[];
    interactive: boolean;
}

// Turns a folder on this computer into the same folder inside the container.
export function hostToContainerPath(hostFolder: string, context: ComposeContext): string {
    if (!isInside(hostFolder, context.projectsDir, context.host)) {
        throw new HarnessError(
            `${hostFolder} is not inside the projects folder ${context.projectsDir}`,
            `open a project inside ${context.projectsDir}`,
        );
    }
    if (context.host.os !== "win32") {
        return hostFolder;
    }

    // On Windows the projects folder is mounted at a fixed path in the container.
    const containerRoot = containerProjectsDir(context.projectsDir, context.host);
    const relativePath = pathFor(context.host).relative(context.projectsDir, hostFolder);
    if (relativePath === "") {
        return containerRoot;
    }
    return `${containerRoot}/${relativePath.replaceAll("\\", "/")}`;
}

export function containerRunArgs(options: ContainerRunOptions): string[] {
    const args = ["run", "--build", "--quiet-build", "--rm", "--no-deps"];
    if (!options.interactive) {
        args.push("-T");
    }
    args.push("-w", options.workdir, "opencode", ...options.command);
    return args;
}

// OpenCode runs behind the bridge on every OS. It removes the editor's file and terminal
// capabilities, through which the agent could act on the host, and on Windows it maps the
// editor's Windows paths to the container. See opencode/acp-path-bridge.ts.
export function acpCommand(): string[] {
    return ["acp-path-bridge.ts", "opencode", "acp"];
}

async function runInContainer(
    host: HostInfo,
    command: string[],
    interactive: boolean,
    workdirOnHost: string | null,
    composeRunner: (context: ComposeContext, args: string[]) => Promise<number>,
): Promise<number> {
    const context = prepareRun(host, runCommand);
    const sshConfigExists = existsSync(pathFor(host).join(host.homeDir, ".ssh", "config"));

    let workdir = containerProjectsDir(context.projectsDir, host);
    if (workdirOnHost !== null) {
        workdir = hostToContainerPath(workdirOnHost, context);
    }

    const fileArgs = composeFileArgs(context, ["opencode"], sshConfigExists);
    const runArgs = containerRunArgs({ workdir, command, interactive });
    return composeRunner(context, [...fileArgs, ...runArgs]);
}

export function runOpencode(host: HostInfo, args: string[]): Promise<number> {
    return runInContainer(host, ["opencode", ...args], process.stdin.isTTY === true, null, runComposeInteractive);
}

// Editors talk ACP over stdin and stdout, so nothing else may write to stdout. Both pass
// through the filter in acp-filter.ts, on the host: any process in the container can write
// to the container's stdout, past the bridge.
export function runAcp(host: HostInfo): Promise<number> {
    return runInContainer(host, acpCommand(), false, null, runComposeFiltered);
}

// For the eval and the tests: runs any command in the opencode container.
export function runExec(host: HostInfo, args: string[]): Promise<number> {
    let command = args;
    let workdirOnHost: string | null = null;
    if (args[0] === "--workdir") {
        workdirOnHost = args[1] ?? null;
        command = args.slice(2);
        if (workdirOnHost === null) {
            throw new HarnessError("--workdir needs a folder", `usage: ${EXEC_USAGE}`);
        }
    }
    if (command.length === 0) {
        throw new HarnessError("exec needs a command to run", `usage: ${EXEC_USAGE}`);
    }
    return runInContainer(host, command, process.stdin.isTTY === true, workdirOnHost, runComposeInteractive);
}
