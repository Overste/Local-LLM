import type { HostInfo } from "./host.ts";
import type { CommandRunner } from "./process-runner.ts";

export interface MissingProgram {
    name: string;
    // The command that installs it, or the page that tells how.
    install: string;
}

// The status of runCommand for a program that could not start.
const NOT_FOUND_STATUS = 127;

function isInstalled(command: string, runner: CommandRunner): boolean {
    return runner(command, ["--version"]).status !== NOT_FOUND_STATUS;
}

// Windows has one tool that installs all of them. Elsewhere it depends on the system, so there the
// user gets the page of the program.
function installHint(host: HostInfo, wingetPackage: string, page: string): string {
    if (host.os === "win32") {
        return `winget install --id ${wingetPackage} --exact`;
    }
    return page;
}

// What this tool needs and does not find, so the user can install all of it at once.
export function missingPrograms(host: HostInfo, modelServerAnswers: boolean, runner: CommandRunner): MissingProgram[] {
    const missing: MissingProgram[] = [];
    if (!isInstalled("docker", runner)) {
        missing.push({
            name: "Docker",
            install: installHint(host, "Docker.DockerDesktop", "https://docs.docker.com/get-started/get-docker/"),
        });
    }
    if (!isInstalled("git", runner)) {
        missing.push({ name: "git, for new-project", install: installHint(host, "Git.Git", "https://git-scm.com/downloads") });
    }
    if (!modelServerAnswers) {
        missing.push({
            name: "a model server that answers, such as Ollama (start it when you have one; not needed for a model on another machine)",
            install: installHint(host, "Ollama.Ollama", "https://ollama.com/download"),
        });
    }
    return missing;
}
