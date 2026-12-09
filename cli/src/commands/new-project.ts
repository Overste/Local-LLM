import fs from "node:fs";
import { loadConfig } from "../config.ts";
import { TOOL_NAME } from "../constants.ts";
import { pathFor, type HostInfo } from "../host.ts";
import { HarnessError, info } from "../output.ts";
import { runCommand } from "../process-runner.ts";
import { ask, confirm } from "../prompt.ts";
import { runOpencode } from "./opencode.ts";

const PROJECT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function isValidProjectName(name: string): boolean {
    return PROJECT_NAME_PATTERN.test(name);
}

// The first commit needs a git identity.
async function ensureGitIdentity(key: string, question: string): Promise<void> {
    const current = runCommand("git", ["config", "--global", key]);
    if (current.stdout.trim() !== "") {
        return;
    }
    const answer = await ask(question);
    const result = runCommand("git", ["config", "--global", key, answer]);
    if (result.status !== 0) {
        throw new HarnessError(`git config --global ${key} failed with status ${result.status}: ${result.stderr.trim()}`);
    }
}

function createRepository(projectDir: string): string | null {
    const init = runCommand("git", ["-C", projectDir, "init", "-q", "-b", "main"]);
    if (init.status !== 0) {
        return init.stderr.trim();
    }
    // The review agent compares changes with HEAD, so a first commit must exist.
    const commit = runCommand("git", ["-C", projectDir, "commit", "-q", "--allow-empty", "-m", "Start project"]);
    if (commit.status !== 0) {
        return commit.stderr.trim();
    }
    return null;
}

export async function runNewProject(host: HostInfo, name: string | null): Promise<number> {
    const config = loadConfig(host);

    const gitVersion = runCommand("git", ["--version"]);
    if (gitVersion.status !== 0) {
        throw new HarnessError("the git command was not found", "install git: https://git-scm.com/downloads");
    }

    let projectName = name;
    if (projectName === null) {
        projectName = await ask("Project name");
    }
    if (!isValidProjectName(projectName)) {
        throw new HarnessError(
            `'${projectName}' is not a valid project name`,
            "use letters, digits, dots, dashes and underscores",
        );
    }

    const projectDir = pathFor(host).join(config.projectsDir, projectName);
    if (fs.existsSync(projectDir)) {
        throw new HarnessError(`${projectDir} already exists`, `open it with: ${TOOL_NAME} opencode ${projectName}`);
    }

    await ensureGitIdentity("user.name", "Your name for git commits");
    await ensureGitIdentity("user.email", "Your email for git commits");

    fs.mkdirSync(projectDir, { recursive: true });
    const gitError = createRepository(projectDir);
    if (gitError !== null) {
        // A folder left behind would make a rerun stop at "already exists".
        fs.rmSync(projectDir, { recursive: true, force: true });
        throw new HarnessError(
            `git could not make the first commit, so ${projectDir} was removed: ${gitError}`,
            `fix the git error, then run: ${TOOL_NAME} new-project ${projectName}`,
        );
    }
    info(`Created ${projectDir}`);
    process.stderr.write("OpenCode has no internet: install dependencies there yourself, outside OpenCode.\n");

    if (await confirm("Start OpenCode in this project now?")) {
        return runOpencode(host, [projectName]);
    }
    process.stderr.write(`Start it later with: ${TOOL_NAME} opencode ${projectName}\n`);
    return 0;
}
