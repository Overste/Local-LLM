import fs from "node:fs";
import path from "node:path";
import { configFilePath, loadConfig, type HarnessConfig, type TunnelSettings } from "./config.ts";
import { TOOL_NAME } from "./constants.ts";
import { detectDockerRuntime, type ComposeContext, type UserIds } from "./docker.ts";
import { readFoundLanguages } from "./found-languages.ts";
import { EMBEDDED_FILES } from "./generated/assets.ts";
import { filesDir, writeEmbeddedFiles } from "./assets.ts";
import { configDir, dataDir, pathFor, type HostInfo } from "./host.ts";
import { validateProjectsDir } from "./network-drive.ts";
import { HarnessError } from "./output.ts";
import type { CommandRunner } from "./process-runner.ts";
import { renderAgentFile, renderOpencodeConfig } from "./render.ts";
import { windowsProjectsDir } from "./wsl.ts";

const OPENCODE_TEMPLATE_PATH = "opencode/opencode.json.tmpl";
const AGENTS_FOLDER = "opencode/config/agents/";

// A compiled binary runs from a virtual file system; only a run from source sits in the repo.
export function runsFromSource(): boolean {
    return !import.meta.path.startsWith("/$bunfs/") && !import.meta.path.startsWith("B:\\~BUN\\");
}

export function toolPaths(host: HostInfo, config: HarnessConfig): string[] {
    const paths = toolPathsForRulesFile(host, config.rulesFile);
    paths.push(...Object.values(config.projectRules));
    // The tunnel key logs in to the model server, so the agent may not read or replace it.
    if (config.tunnel !== null) {
        paths.push(config.tunnel.sshKey);
        paths.push(`${config.tunnel.sshKey}.pub`);
    }
    return paths;
}

// Setup asks for the projects folder before it has a config, so it passes the rules file alone.
export function toolPathsForRulesFile(host: HostInfo, rulesFile: string | null): string[] {
    const paths = [configDir(host), dataDir(host), process.execPath];
    if (rulesFile !== null) {
        paths.push(rulesFile);
    }
    if (runsFromSource()) {
        paths.push(path.resolve(import.meta.dir, "..", ".."));
    }
    return paths;
}

function readRules(rulesFile: string, missingFix: string, notAFileFix: string): string {
    if (!fs.existsSync(rulesFile)) {
        throw new HarnessError(`the rules file ${rulesFile} does not exist`, missingFix);
    }
    if (!fs.statSync(rulesFile).isFile()) {
        throw new HarnessError(`the rules file ${rulesFile} is not a file`, notAFileFix);
    }
    return fs.readFileSync(rulesFile, "utf8");
}

export function readRulesFile(host: HostInfo, config: HarnessConfig): string {
    if (config.rulesFile === null) {
        return "";
    }
    return readRules(
        config.rulesFile,
        `fix rulesFile in ${configFilePath(host)}, or set it to null`,
        `set rulesFile in ${configFilePath(host)} to a text file, or set it to null`,
    );
}

// The text of the rules of each project.
export function readProjectRules(host: HostInfo, config: HarnessConfig): Record<string, string> {
    const rulesByProject: Record<string, string> = {};
    for (const [project, rulesFile] of Object.entries(config.projectRules)) {
        rulesByProject[project] = readRules(
            rulesFile,
            `fix the file of "${project}" in projectRules in ${configFilePath(host)}, or remove it there`,
            `name a text file for "${project}" in projectRules in ${configFilePath(host)}, or remove it there`,
        );
    }
    return rulesByProject;
}

export function checkTunnelFiles(host: HostInfo, tunnel: TunnelSettings): void {
    if (!fs.existsSync(tunnel.sshKey)) {
        throw new HarnessError(
            `the tunnel key ${tunnel.sshKey} does not exist`,
            `run: ${TOOL_NAME} setup, which creates it, or set tunnel.sshKey in ${configFilePath(host)}`,
        );
    }
    const knownHostsPath = pathFor(host).join(host.homeDir, ".ssh", "known_hosts");
    if (!fs.existsSync(knownHostsPath)) {
        throw new HarnessError(
            `${knownHostsPath} does not exist, so the tunnel cannot check the identity of ${tunnel.sshHost}`,
            `run: ${TOOL_NAME} setup, or log in once with: ssh ${tunnel.sshHost}`,
        );
    }
}

function findOpencodeTemplate(): string {
    for (const file of EMBEDDED_FILES) {
        if (file.path === OPENCODE_TEMPLATE_PATH) {
            return file.content;
        }
    }
    throw new HarnessError(`the embedded file ${OPENCODE_TEMPLATE_PATH} is missing from this build of ${TOOL_NAME}`);
}

// Writes the agent files into the run folder, with the steps of the config. compose.yaml mounts
// that folder, read-only, as OpenCode's agents. Each file is overwritten in place: a running
// container keeps seeing the folder.
export function writeAgentFiles(agentsDir: string, config: HarnessConfig): void {
    fs.mkdirSync(agentsDir, { recursive: true });
    for (const file of EMBEDDED_FILES) {
        if (!file.path.startsWith(AGENTS_FOLDER)) {
            continue;
        }
        const fileName = file.path.slice(AGENTS_FOLDER.length);
        const targetPath = path.join(agentsDir, fileName);
        fs.writeFileSync(targetPath, renderAgentFile(fileName, file.content, config));
        // OpenCode in the container may run as another user than the owner of the file.
        fs.chmodSync(targetPath, 0o644);
    }
}

function currentUserIds(): UserIds | null {
    if (typeof process.getuid !== "function" || typeof process.getgid !== "function") {
        return null;
    }
    return { uid: process.getuid(), gid: process.getgid() };
}

export function prepareRun(host: HostInfo, runCommand: CommandRunner): ComposeContext {
    const config = loadConfig(host);
    const hostPath = pathFor(host);

    const projectsDir = validateProjectsDir(
        config.projectsDir,
        { host, toolPaths: toolPaths(host, config) },
        runCommand,
    );
    fs.mkdirSync(projectsDir, { recursive: true });

    const runtime = detectDockerRuntime(host, runCommand);

    const embeddedFilesDir = filesDir(host);
    writeEmbeddedFiles(EMBEDDED_FILES, embeddedFilesDir);

    const runDir = hostPath.join(dataDir(host), "run");
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(hostPath.join(runDir, "opencode.json"), renderOpencodeConfig(findOpencodeTemplate(), config));
    fs.writeFileSync(hostPath.join(runDir, "opencode-rules.md"), readRulesFile(host, config));
    fs.writeFileSync(hostPath.join(runDir, "project-rules.json"), JSON.stringify(readProjectRules(host, config)));
    fs.writeFileSync(hostPath.join(runDir, "test-commands.json"), JSON.stringify(config.testCommands));
    writeAgentFiles(hostPath.join(runDir, "agents"), config);

    return {
        host,
        config,
        projectsDir,
        windowsProjectsDir: windowsProjectsDir(projectsDir, host, runCommand),
        runtime,
        filesDir: embeddedFilesDir,
        runDir,
        userIds: currentUserIds(),
        foundLanguages: readFoundLanguages(host, runDir),
    };
}
