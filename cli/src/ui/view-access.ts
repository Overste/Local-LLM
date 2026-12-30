import type { NetworkInterfaceInfo } from "node:os";
import type { HostInfo } from "../host.ts";
import type { CommandRunner } from "../process-runner.ts";
import { runsInWsl } from "./open-browser.ts";

const WSLINFO_TIMEOUT_MS = 5000;

// The networks that Docker makes on this computer. No other device can reach them.
const DOCKER_NETWORK_PATTERN = /^(docker|br-|veth)/;

// The number that Windows gives every WSL machine.
const WSL_MACHINE_ID = "{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}";

export interface ViewAccess {
    runsInWsl: boolean;
    isMirrored: boolean;
    addresses: string[];
    port: number;
}

export function networkAddresses(interfaces: Record<string, NetworkInterfaceInfo[] | undefined>): string[] {
    const addresses: string[] = [];
    for (const [name, entries] of Object.entries(interfaces)) {
        if (DOCKER_NETWORK_PATTERN.test(name)) {
            continue;
        }
        for (const entry of entries ?? []) {
            if (entry.family === "IPv4" && !entry.internal) {
                addresses.push(entry.address);
            }
        }
    }
    return addresses;
}

// In the mirrored mode, WSL has the network addresses of Windows itself. By default it has a network of
// its own, behind Windows. An older WSL has no wslinfo, and no mirrored mode either.
export function readsMirroredNetwork(host: HostInfo, runner: CommandRunner): boolean {
    if (!runsInWsl(host)) {
        return false;
    }
    const result = runner("wslinfo", ["--networking-mode"], { timeoutMs: WSLINFO_TIMEOUT_MS });
    return result.status === 0 && result.stdout.trim() === "mirrored";
}

function describeAddresses(addresses: string[], port: number): string {
    if (addresses.length === 0) {
        return "    this computer has no network address now, so connect it to your network first";
    }
    return addresses.map((address) => `    open there: http://${address}:${port}/`).join("\n");
}

// The lines that say how another device opens the page.
export function describeViewAccess(access: ViewAccess): string {
    const port = access.port;
    if (!access.runsInWsl) {
        return describeAddresses(access.addresses, port);
    }
    if (access.isMirrored) {
        return [
            describeAddresses(access.addresses, port),
            "    the first time, run this in PowerShell as administrator, so that Windows lets it through:",
            `      New-NetFirewallHyperVRule -Name LocalLLMView -DisplayName "Local-LLM view" -Direction Inbound -VMCreatorId "${WSL_MACHINE_ID}" -Protocol TCP -LocalPorts ${port} -Action Allow -Profiles Private`,
        ].join("\n");
    }
    const wslAddress = access.addresses[0];
    if (wslAddress === undefined) {
        return "    WSL has no network address now, so other devices cannot reach it";
    }
    return [
        `    open there: http://<address of this PC>:${port}/ (ipconfig in Windows shows it as IPv4 Address)`,
        "    WSL is behind Windows. So run this in PowerShell as administrator, and again when the address of WSL changes, such as after a restart:",
        `      netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=${port} connectaddress=${wslAddress} connectport=${port}`,
        "    and only the first time:",
        `      New-NetFirewallRule -Name LocalLLMView -DisplayName "Local-LLM view" -Direction Inbound -Protocol TCP -LocalPort ${port} -Action Allow -Profile Private -RemoteAddress LocalSubnet`,
    ].join("\n");
}
