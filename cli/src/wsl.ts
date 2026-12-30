import type { HostInfo } from "./host.ts";
import { TOOL_NAME } from "./constants.ts";
import type { CommandRunner } from "./process-runner.ts";

// The full path, because Windows folders may be missing from PATH.
export const WINDOWS_WSL_PROGRAM = "/mnt/c/Windows/System32/wsl.exe";

// The name of the WSL distro that Local-LLM runs in, or null outside WSL.
export function wslDistro(host: HostInfo): string | null {
    if (host.os !== "linux") {
        return null;
    }
    return host.env.WSL_DISTRO_NAME ?? null;
}

// The projects folder as an editor on Windows names it. In WSL, /mnt/e/projects is E:\projects, and
// /home/ann/projects is \\wsl.localhost\Ubuntu\home\ann\projects. An editor in WSL works without
// this name, so a failure is reported and does not stop the start.
export function windowsProjectsDir(projectsDir: string, host: HostInfo, runCommand: CommandRunner): string {
    if (wslDistro(host) === null) {
        return projectsDir;
    }
    // From /, because wslpath also fails when Linux no longer finds the folder that it starts in.
    const result = runCommand("wslpath", ["-w", projectsDir], { cwd: "/" });
    const windowsPath = result.stdout.trim();
    if (result.status !== 0 || windowsPath === "") {
        process.stderr.write(
            `${TOOL_NAME}: could not find the Windows name of ${projectsDir}, so an editor that opens a project by its Windows path does not work: wslpath failed with status ${result.status}: ${result.stderr.trim()}\n`,
        );
        return projectsDir;
    }
    return windowsPath;
}
