import fs from "node:fs";
import os from "node:os";
import { TOOL_NAME } from "./constants.ts";
import { pathFor, type HostInfo } from "./host.ts";
import { HarnessError } from "./output.ts";
import { runCommand } from "./process-runner.ts";

export function tunnelKeyPath(host: HostInfo): string {
    return pathFor(host).join(host.homeDir, ".ssh", `${TOOL_NAME}-tunnel`);
}

// The line for the machine with the model. The key gives access to this port and to nothing else.
export function authorizedKeysLine(publicKey: string, port: number): string {
    return `restrict,port-forwarding,permitopen="127.0.0.1:${port}",command="/bin/false" ${publicKey.trim()}`;
}

// Makes the key when it does not exist yet, and gives its public half.
export function makeTunnelKey(host: HostInfo, keyPath: string): string {
    if (!fs.existsSync(keyPath)) {
        fs.mkdirSync(pathFor(host).dirname(keyPath), { recursive: true, mode: 0o700 });
        const comment = `${TOOL_NAME}-tunnel@${os.hostname()}`;
        const keygen = runCommand("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", comment, "-f", keyPath]);
        if (keygen.status !== 0) {
            throw new HarnessError(
                `ssh-keygen failed with status ${keygen.status}: ${keygen.stderr.trim()}`,
                "install the OpenSSH client, which holds ssh and ssh-keygen",
            );
        }
    }
    const publicKeyPath = `${keyPath}.pub`;
    if (!fs.existsSync(publicKeyPath)) {
        throw new HarnessError(`${publicKeyPath} does not exist`, `run: ssh-keygen -y -f ${keyPath} > ${publicKeyPath}`);
    }
    return fs.readFileSync(publicKeyPath, "utf8");
}
