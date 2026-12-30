import { spawn, spawnSync } from "node:child_process";

export interface CommandResult {
    status: number;
    stdout: string;
    stderr: string;
}

export interface RunOptions {
    env?: Record<string, string>;
    input?: string;
    timeoutMs?: number;
    cwd?: string;
}

export type CommandRunner = (command: string, args: string[], options?: RunOptions) => CommandResult;

// The log of a build that installs packages can pass the default of 1 MB, which would stop the build.
const MAXIMUM_OUTPUT_BYTES = 64 * 1024 * 1024;

export const runCommand: CommandRunner = (command, args, options = {}) => {
    const result = spawnSync(command, args, {
        encoding: "utf8",
        env: options.env,
        input: options.input,
        timeout: options.timeoutMs,
        cwd: options.cwd,
        maxBuffer: MAXIMUM_OUTPUT_BYTES,
    });
    if (result.error !== undefined) {
        // The program could not start (not installed, not executable) or timed out.
        return { status: 127, stdout: result.stdout ?? "", stderr: String(result.error) };
    }
    return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
};

export function runInteractive(command: string, args: string[], env?: Record<string, string>): Promise<number> {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: "inherit", env });
        child.on("error", reject);
        child.on("close", (exitCode) => {
            resolve(exitCode ?? 1);
        });
    });
}

export type BackgroundCommandRunner = (command: string, args: string[], timeoutMs: number) => Promise<CommandResult>;

// Like runCommand, but other work goes on while the command runs.
export const runCommandInBackground: BackgroundCommandRunner = (command, args, timeoutMs) => {
    return new Promise((resolve) => {
        const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs, windowsHide: true });
        let stdout = "";
        let stderr = "";
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", (text: string) => {
            stdout += text;
        });
        child.stderr.on("data", (text: string) => {
            stderr += text;
        });
        child.on("error", (error) => {
            resolve({ status: 127, stdout, stderr: String(error) });
        });
        child.on("close", (exitCode) => {
            resolve({ status: exitCode ?? 1, stdout, stderr });
        });
    });
};
