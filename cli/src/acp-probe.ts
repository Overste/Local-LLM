// Opens a session as an editor does, so that verify can test the connection without an editor.

import { spawn } from "node:child_process";
import os from "node:os";

const INITIALIZE_ID = 1;
const NEW_SESSION_ID = 2;
const MAXIMUM_LOG_LENGTH = 300;

const INITIALIZE_REQUEST = {
    jsonrpc: "2.0",
    id: INITIALIZE_ID,
    method: "initialize",
    params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "local-llm verify", version: "1" } },
};

function newSessionRequest(projectFolder: string): Record<string, unknown> {
    return { jsonrpc: "2.0", id: NEW_SESSION_ID, method: "session/new", params: { cwd: projectFolder, mcpServers: [] } };
}

// Starts the command, opens a session in the folder and stops the command again. Returns what went
// wrong, or null when the session opened.
export function sessionProblem(command: string[], projectFolder: string, timeoutMs: number): Promise<string | null> {
    return new Promise((resolve) => {
        const [program, ...args] = command;
        // Not from the folder of the terminal, because an editor does not start there either.
        const child = spawn(program, args, { stdio: ["pipe", "pipe", "pipe"], cwd: os.homedir() });
        let problem: string | null = "the agent stopped before the session opened";
        let log = "";
        let unfinishedLine = "";

        const timer = setTimeout(() => {
            problem = `no session within ${timeoutMs / 1000} seconds`;
            child.kill();
        }, timeoutMs);

        function send(message: Record<string, unknown>): void {
            child.stdin.write(`${JSON.stringify(message)}\n`);
        }

        function finish(result: string | null): void {
            problem = result;
            // The agent stops when the editor closes its side.
            child.stdin.end();
        }

        function handleLine(line: string): void {
            let message: { id?: unknown; result?: { sessionId?: unknown }; error?: { message?: unknown } };
            try {
                message = JSON.parse(line);
            } catch {
                finish(`the editor would get a line that is not JSON: ${line.slice(0, MAXIMUM_LOG_LENGTH)}`);
                return;
            }
            if (message.id !== INITIALIZE_ID && message.id !== NEW_SESSION_ID) {
                return;
            }
            if (message.error !== undefined) {
                finish(`the agent answered: ${String(message.error.message)}`);
            } else if (message.id === INITIALIZE_ID) {
                send(newSessionRequest(projectFolder));
            } else if (typeof message.result?.sessionId === "string") {
                finish(null);
            } else {
                finish("the agent opened a session without an id");
            }
        }

        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
            const lines = (unfinishedLine + chunk).split("\n");
            unfinishedLine = lines.pop() ?? "";
            for (const line of lines) {
                if (line.trim() !== "") {
                    handleLine(line);
                }
            }
        });
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (text: string) => {
            log += text;
        });
        // A program that stopped cannot read the next message. The close event reports it.
        child.stdin.on("error", () => {});
        child.on("error", (error) => {
            clearTimeout(timer);
            resolve(`could not start ${program}: ${error.message}`);
        });
        child.on("close", () => {
            clearTimeout(timer);
            if (problem !== null && log.trim() !== "") {
                problem = `${problem}; its log ends with: ${log.trim().slice(-MAXIMUM_LOG_LENGTH)}`;
            }
            resolve(problem);
        });

        send(INITIALIZE_REQUEST);
    });
}
