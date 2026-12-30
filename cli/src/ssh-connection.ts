// Tries the SSH connection to a model server on another machine before the config names it. The tunnel
// container makes the same connection later: see tunnel/entrypoint.sh.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathFor, type HostInfo } from "./host.ts";
import { portInUse } from "./model-server.ts";
import { runCommandInBackground } from "./process-runner.ts";

const CONNECT_TIMEOUT_SECONDS = 10;
const LOGIN_TIMEOUT_MS = 20_000;
const LOOK_AGAIN_MS = 200;

const COMMON_OPTIONS = [
    "-o", "BatchMode=yes",
    "-o", `ConnectTimeout=${CONNECT_TIMEOUT_SECONDS}`,
    // A connection that is open already would say nothing about this key.
    "-o", "ControlMaster=no",
    "-o", "ControlPath=none",
];

export type ConnectionProblem =
    | "unreachable"
    // known_hosts does not hold the machine yet.
    | "unknown-machine"
    // known_hosts holds another key for this address.
    | "changed-machine"
    | "key-refused"
    | "forwarding-refused"
    | "no-model-server";

export type ConnectionResult<Answer> =
    | { connected: true; answer: Answer }
    | { connected: false; problem: ConnectionProblem; detail: string };

export interface HostKey {
    // The line for known_hosts.
    knownHostsLine: string;
    // Such as "SHA256:Zk1...".
    fingerprint: string;
}

// ssh has one exit status for everything, so only its text tells what went wrong.
export function loginProblem(sshOutput: string): ConnectionProblem {
    if (sshOutput.includes("REMOTE HOST IDENTIFICATION HAS CHANGED")) {
        return "changed-machine";
    }
    if (sshOutput.includes("Host key verification failed")) {
        return "unknown-machine";
    }
    if (sshOutput.includes("Permission denied")) {
        return "key-refused";
    }
    return "unreachable";
}

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address() as net.AddressInfo;
            server.close(() => resolve(port));
        });
    });
}

// Opens the tunnel for a moment. askModelServer gets the port on this computer that leads to it.
export async function tryTunnel<Answer>(
    sshHost: string,
    keyPath: string,
    remotePort: number,
    askModelServer: (localPort: number) => Promise<Answer>,
): Promise<ConnectionResult<Answer>> {
    const localPort = await freePort();
    const args = [
        "-N",
        "-i", keyPath,
        ...COMMON_OPTIONS,
        "-o", "IdentitiesOnly=yes",
        "-o", "ExitOnForwardFailure=yes",
        "-o", "StrictHostKeyChecking=yes",
        "-L", `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`,
        sshHost,
    ];
    const ssh = spawn("ssh", args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let output = "";
    let hasEnded = false;
    ssh.stderr.setEncoding("utf8");
    ssh.stderr.on("data", (text: string) => {
        output += text;
    });
    ssh.on("error", (error) => {
        output += String(error);
        hasEnded = true;
    });
    ssh.on("close", () => {
        hasEnded = true;
    });

    try {
        // ssh opens the port on this computer only after it logged in.
        const deadline = Date.now() + LOGIN_TIMEOUT_MS;
        while (!hasEnded && Date.now() < deadline && !(await portInUse(localPort))) {
            await Bun.sleep(LOOK_AGAIN_MS);
        }
        if (hasEnded || Date.now() >= deadline) {
            return { connected: false, problem: loginProblem(output), detail: output.trim() };
        }
        try {
            return { connected: true, answer: await askModelServer(localPort) };
        } catch (error) {
            const isRefused = output.includes("administratively prohibited");
            const detail = output.trim() === "" ? String(error) : output.trim();
            return { connected: false, problem: isRefused ? "forwarding-refused" : "no-model-server", detail };
        }
    } finally {
        ssh.kill();
    }
}

// Asks the machine for its key without logging in. Null when it does not answer. The caller has to let
// the user compare the fingerprint: anything on the network could answer here.
export async function readHostKey(sshHost: string): Promise<HostKey | null> {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "local-llm-host-key-"));
    const filePath = path.join(folder, "known_hosts");
    try {
        const args = [
            ...COMMON_OPTIONS,
            "-o", "StrictHostKeyChecking=accept-new",
            // The quotes are for a path with a space in it.
            "-o", `UserKnownHostsFile="${filePath}"`,
            // The page shows a command that prints the fingerprint of this kind of key.
            "-o", "HostKeyAlgorithms=ssh-ed25519",
            "-o", "PreferredAuthentications=none",
            sshHost,
            "true",
        ];
        await runCommandInBackground("ssh", args, LOGIN_TIMEOUT_MS);
        if (!fs.existsSync(filePath)) {
            return null;
        }
        const listed = await runCommandInBackground("ssh-keygen", ["-l", "-f", filePath], LOGIN_TIMEOUT_MS);
        const fingerprint = /SHA256:\S+/.exec(listed.stdout);
        if (fingerprint === null) {
            return null;
        }
        return { knownHostsLine: fs.readFileSync(filePath, "utf8").trim(), fingerprint: fingerprint[0] };
    } finally {
        fs.rmSync(folder, { recursive: true, force: true });
    }
}

export function addToKnownHosts(host: HostInfo, hostKey: HostKey): void {
    const hostPath = pathFor(host);
    const filePath = hostPath.join(host.homeDir, ".ssh", "known_hosts");
    fs.mkdirSync(hostPath.dirname(filePath), { recursive: true, mode: 0o700 });
    let separator = "";
    if (fs.existsSync(filePath)) {
        const text = fs.readFileSync(filePath, "utf8");
        if (text !== "" && !text.endsWith("\n")) {
            separator = "\n";
        }
    }
    fs.appendFileSync(filePath, `${separator}${hostKey.knownHostsLine}\n`, { mode: 0o600 });
}
