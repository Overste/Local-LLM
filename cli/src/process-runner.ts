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

export const runCommand: CommandRunner = (command, args, options = {}) => {
    const result = spawnSync(command, args, {
        encoding: "utf8",
        env: options.env,
        input: options.input,
        timeout: options.timeoutMs,
        cwd: options.cwd,
    });
    if (result.error !== undefined) {
        // The program could not start (not installed, not executable) or timed out.
        return { status: 127, stdout: result.stdout ?? "", stderr: String(result.error) };
    }
    return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
};

// Collects stdout and stderr without blocking, so a server keeps answering meanwhile.
// stdin is closed: "opencode run" waits for an open stdin to end.
export function runCaptured(command: string, args: string[], env?: Record<string, string>): Promise<CommandResult> {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], env });
        let stdout = "";
        let stderr = "";
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
            stdout += chunk;
        });
        child.stderr.on("data", (chunk: string) => {
            stderr += chunk;
        });
        child.on("error", reject);
        child.on("close", (exitCode) => {
            resolve({ status: exitCode ?? 1, stdout, stderr });
        });
    });
}

export function runInteractive(command: string, args: string[], env?: Record<string, string>): Promise<number> {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: "inherit", env });
        child.on("error", reject);
        child.on("close", (exitCode) => {
            resolve(exitCode ?? 1);
        });
    });
}
