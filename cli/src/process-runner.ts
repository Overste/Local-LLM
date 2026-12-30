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

export function runInteractive(command: string, args: string[], env?: Record<string, string>): Promise<number> {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: "inherit", env });
        child.on("error", reject);
        child.on("close", (exitCode) => {
            resolve(exitCode ?? 1);
        });
    });
}
