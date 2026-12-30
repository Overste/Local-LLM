import { existsSync, lstatSync, readdirSync } from "node:fs";
import type { Dirent } from "node:fs";
import os from "node:os";
import { TOOL_NAME } from "../constants.ts";
import { composeFileArgs, containerProjectsDir, runCompose, runComposeFiltered, runComposeInteractive } from "../docker.ts";
import type { ComposeContext } from "../docker.ts";
import { updateFoundLanguages } from "../found-languages.ts";
import { pathFor } from "../host.ts";
import type { HostInfo } from "../host.ts";
import { buildMissingModel } from "../model-server.ts";
import { HarnessError, info } from "../output.ts";
import { prepareRun } from "../prepare.ts";
import { isInside } from "../projects-dir.ts";
import { runCommand } from "../process-runner.ts";
import type { CommandRunner } from "../process-runner.ts";

const EXEC_USAGE = `${TOOL_NAME} exec [--workdir <folder>] <command> [arguments]`;

// Each container records which CLI process started it. Closing a terminal window kills
// docker compose before its --rm removes the container, so the container keeps running.
// The next start removes the containers whose CLI process is gone.
const OWNER_MACHINE_LABEL = `${TOOL_NAME}.owner-machine`;
const OWNER_PID_LABEL = `${TOOL_NAME}.owner-pid`;

export interface ContainerOwner {
    machine: string;
    pid: number;
}

// A file or folder of this computer that the container sees, but may not change.
export interface ReadOnlyMount {
    hostPath: string;
    containerPath: string;
}

export interface ContainerRunOptions {
    workdir: string;
    command: string[];
    interactive: boolean;
    owner: ContainerOwner;
    readOnlyMounts: ReadOnlyMount[];
}

// Windows and its WSL distros share one Docker daemon and one host name, but not their
// process ids, so the machine also names the OS and the WSL distro.
export function containerOwner(host: HostInfo, hostName: string, pid: number): ContainerOwner {
    const wslDistro = host.env.WSL_DISTRO_NAME ?? "";
    return { machine: `${host.os}/${hostName}/${wslDistro}`, pid };
}

export function currentContainerOwner(host: HostInfo): ContainerOwner {
    return containerOwner(host, os.hostname(), process.pid);
}

// The listing has one line per container: id, owner machine and owner pid, split by tabs.
// Returns the ids of this machine's containers whose CLI process no longer runs.
export function leftoverContainerIds(
    listing: string,
    machine: string,
    processIsRunning: (pid: number) => boolean,
): string[] {
    const ids: string[] = [];
    for (const line of listing.split("\n")) {
        const [id, ownerMachine, ownerPidText] = line.trim().split("\t");
        if (id === undefined || id === "" || ownerMachine !== machine) {
            continue;
        }
        const ownerPid = Number.parseInt(ownerPidText ?? "", 10);
        if (Number.isNaN(ownerPid) || processIsRunning(ownerPid)) {
            continue;
        }
        ids.push(id);
    }
    return ids;
}

function processIsRunning(pid: number): boolean {
    try {
        // Signal 0 only checks that the process exists.
        process.kill(pid, 0);
        return true;
    } catch (error) {
        // EPERM: the process exists, but belongs to another user.
        return error instanceof Error && "code" in error && error.code === "EPERM";
    }
}

// A failure here must not stop the start of OpenCode, so it is reported and skipped.
function removeLeftoverContainers(host: HostInfo): void {
    const format = `{{.ID}}\t{{.Label "${OWNER_MACHINE_LABEL}"}}\t{{.Label "${OWNER_PID_LABEL}"}}`;
    const listing = runCommand("docker", ["ps", "-a", "--filter", `label=${OWNER_PID_LABEL}`, "--format", format]);
    if (listing.status !== 0) {
        process.stderr.write(
            `${TOOL_NAME}: could not list leftover OpenCode containers: docker ps failed with status ${listing.status}: ${listing.stderr.trim()}\n`,
        );
        return;
    }

    const ids = leftoverContainerIds(listing.stdout, currentContainerOwner(host).machine, processIsRunning);
    if (ids.length === 0) {
        return;
    }
    const removal = runCommand("docker", ["rm", "-f", ...ids]);
    if (removal.status !== 0) {
        process.stderr.write(
            `${TOOL_NAME}: could not remove the leftover OpenCode containers ${ids.join(", ")}: docker rm failed with status ${removal.status}: ${removal.stderr.trim()}\n`,
        );
        return;
    }
    info(`removed ${ids.length} OpenCode container(s) that a closed window left running: ${ids.join(", ")}`);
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

// Folders that hold packages, not projects. They can be large, and a .git folder in them belongs to
// a package.
const SKIPPED_FOLDER_NAMES = ["node_modules", "vendor"];

// The .git folders in this folder and the folders below it. The search does not look inside a
// repository, so a repository in another one is not found, and it does not follow symbolic links.
export function findGitFolders(folder: string, host: HostInfo): string[] {
    const hostPath = pathFor(host);
    let entries: Dirent[];
    try {
        entries = readdirSync(folder, { withFileTypes: true });
    } catch (error) {
        // The container cannot read such a folder either. It must not stop the start of OpenCode.
        if (error instanceof Error && "code" in error && (error.code === "EACCES" || error.code === "EPERM")) {
            process.stderr.write(`${TOOL_NAME}: could not look for git repositories in ${folder}: ${error.message}\n`);
            return [];
        }
        throw error;
    }

    for (const entry of entries) {
        if (entry.name === ".git" && entry.isDirectory()) {
            return [hostPath.join(folder, entry.name)];
        }
    }
    const gitFolders: string[] = [];
    for (const entry of entries) {
        if (!entry.isDirectory() || SKIPPED_FOLDER_NAMES.includes(entry.name)) {
            continue;
        }
        gitFolders.push(...findGitFolders(hostPath.join(folder, entry.name), host));
    }
    return gitFolders;
}

// git on this computer runs the hooks in .git/hooks and the programs that .git/config names, such
// as core.fsmonitor. The agents cannot write them with their tools (see protect-files.ts), but a
// command the user allows could. So the container gets both as read-only mounts, for each
// repository in the projects folder at the start. A repository made later is not covered, and a
// command that renames the .git folder gets around it.
export function gitReadOnlyMounts(context: ComposeContext): ReadOnlyMount[] {
    const hostPath = pathFor(context.host);
    const mounts: ReadOnlyMount[] = [];
    for (const gitFolder of findGitFolders(context.projectsDir, context.host)) {
        const hooks = hostPath.join(gitFolder, "hooks");
        // lstat does not follow a symbolic link: a link could point outside the projects folder.
        const hooksStats = lstatSync(hooks, { throwIfNoEntry: false });
        if (hooksStats !== undefined && hooksStats.isDirectory()) {
            mounts.push({ hostPath: hooks, containerPath: hostToContainerPath(hooks, context) });
        }
        const config = hostPath.join(gitFolder, "config");
        const configStats = lstatSync(config, { throwIfNoEntry: false });
        if (configStats !== undefined && configStats.isFile()) {
            mounts.push({ hostPath: config, containerPath: hostToContainerPath(config, context) });
        }
    }
    return mounts;
}

export function containerRunArgs(options: ContainerRunOptions): string[] {
    const args = ["run", "--build", "--quiet-build", "--rm", "--no-deps"];
    if (!options.interactive) {
        args.push("-T");
    }
    args.push("--label", `${OWNER_MACHINE_LABEL}=${options.owner.machine}`);
    args.push("--label", `${OWNER_PID_LABEL}=${options.owner.pid}`);
    for (const mount of options.readOnlyMounts) {
        args.push("-v", `${mount.hostPath}:${mount.containerPath}:ro`);
    }
    args.push("-w", options.workdir, "opencode", ...options.command);
    return args;
}

// Starts the command in the container only when OpenCode's config, rules, agents and plugins are
// there. Docker mounts an empty folder in place of a source it cannot see, and OpenCode would then
// run without the rules. See opencode/require-harness.
export const REQUIRE_HARNESS = "require-harness";

// OpenCode runs behind the bridge on every OS. It removes the editor's file and terminal
// capabilities, through which the agent could act on the host, and on Windows it maps the
// editor's Windows paths to the container. See opencode/acp-path-bridge.ts.
export function acpCommand(): string[] {
    return [REQUIRE_HARNESS, "acp-path-bridge.ts", "opencode", "acp"];
}

// OpenCode reaches the model only through these containers, which "up" starts. Without them it keeps
// trying to connect, and does not say why. When they run but the model server does not answer, the
// proxy says so: see ollama-proxy/nginx.conf.
const MODEL_CONNECTION_SERVICES = ["relay", "ollama-proxy"];

export function checkProxyRuns(context: ComposeContext, sshConfigExists: boolean, runner: CommandRunner): void {
    const fileArgs = composeFileArgs(context, ["harness"], sshConfigExists);
    const listArgs = ["ps", "--status", "running", "--format", "{{.Service}}", ...MODEL_CONNECTION_SERVICES];
    const result = runCompose(context, [...fileArgs, ...listArgs], runner);
    if (result.status !== 0) {
        throw new HarnessError(`\`docker compose ps\` failed with status ${result.status}: ${result.stderr.trim()}`);
    }

    const runningServices = result.stdout.split("\n").map((line) => line.trim());
    const allRun = MODEL_CONNECTION_SERVICES.every((service) => runningServices.includes(service));
    if (!allRun) {
        throw new HarnessError(
            "the containers that connect OpenCode to the model server do not run",
            `run: ${TOOL_NAME} up`,
        );
    }
}

// The project that the terminal is in: the nearest folder with a .git, or the folder itself when the
// project has none. Null when the terminal is not in a folder of the projects folder.
export function projectFolderOfTerminal(terminalFolder: string, projectsDir: string, host: HostInfo): string | null {
    if (!isInside(terminalFolder, projectsDir, host) || isInside(projectsDir, terminalFolder, host)) {
        return null;
    }
    const hostPath = pathFor(host);
    let folder = terminalFolder;
    while (!isInside(projectsDir, folder, host)) {
        if (existsSync(hostPath.join(folder, ".git"))) {
            return folder;
        }
        folder = hostPath.dirname(folder);
    }
    return terminalFolder;
}

// Picks the folder on this computer that the command runs in. Null means the projects folder.
export type WorkdirChooser = (context: ComposeContext) => string | null;

function useProjectsDir(): null {
    return null;
}

// Returns the exit code of the command.
export async function runInContainer(
    host: HostInfo,
    command: string[],
    interactive: boolean,
    chooseWorkdir: WorkdirChooser,
    needsModel: boolean,
    looksForLanguages: boolean,
    composeRunner: (context: ComposeContext, args: string[]) => Promise<number>,
): Promise<number> {
    let context = prepareRun(host, runCommand);
    const sshConfigExists = existsSync(pathFor(host).join(host.homeDir, ".ssh", "config"));

    let workdir = containerProjectsDir(context.projectsDir, host);
    const workdirOnHost = chooseWorkdir(context);
    if (workdirOnHost !== null) {
        workdir = hostToContainerPath(workdirOnHost, context);
    }

    if (needsModel) {
        checkProxyRuns(context, sshConfigExists, runCommand);
        await buildMissingModel(context.config);
    }

    if (looksForLanguages) {
        context = updateFoundLanguages(context, sshConfigExists, runCommand);
    }

    removeLeftoverContainers(host);

    const fileArgs = composeFileArgs(context, ["opencode"], sshConfigExists);
    const owner = currentContainerOwner(host);
    const readOnlyMounts = gitReadOnlyMounts(context);
    const runArgs = containerRunArgs({ workdir, command, interactive, owner, readOnlyMounts });
    return composeRunner(context, [...fileArgs, ...runArgs]);
}

// In a project, OpenCode may change only that project, and its /undo can restore the files. In the
// projects folder itself, all projects count as one.
export function runOpencode(host: HostInfo, args: string[]): Promise<number> {
    const chooseProject = (context: ComposeContext): string | null => {
        const project = projectFolderOfTerminal(process.cwd(), context.projectsDir, host);
        if (project === null) {
            info("OpenCode starts in the projects folder and may change every project in it. To open one project, run this in its folder");
        } else {
            info(`OpenCode starts in ${project}`);
        }
        return project;
    };
    return runInContainer(host, [REQUIRE_HARNESS, "opencode", ...args], process.stdin.isTTY === true, chooseProject, true, true, runComposeInteractive);
}

// Editors talk ACP over stdin and stdout, so nothing else may write to stdout. Both pass
// through the filter in acp-filter.ts, on the host: any process in the container can write
// to the container's stdout, past the bridge.
export function runAcp(host: HostInfo): Promise<number> {
    return runInContainer(host, acpCommand(), false, useProjectsDir, true, false, runComposeFiltered);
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
    return runInContainer(host, command, process.stdin.isTTY === true, () => workdirOnHost, false, false, runComposeInteractive);
}
