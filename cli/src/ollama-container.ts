// Finds and starts a stopped Ollama container. Docker does not start a container with the restart
// policy unless-stopped again after the user stopped it, also not when Docker itself restarts.
import type { HarnessConfig } from "./config.ts";
import { HarnessError, info } from "./output.ts";
import type { CommandRunner } from "./process-runner.ts";

const OLLAMA_IMAGE = "ollama/ollama";
const LOOPBACK_ADDRESS = "127.0.0.1";

interface PortBinding {
    HostIp: string;
    HostPort: string;
}

// PortBindings is the JSON that docker inspect prints, such as
// {"11434/tcp":[{"HostIp":"127.0.0.1","HostPort":"11434"}]}, or null without published ports.
function publishesOnlyOnLoopback(portBindingsJson: string, port: number): boolean {
    const portBindings = JSON.parse(portBindingsJson) as Record<string, PortBinding[] | null> | null;
    const matchingBindings: PortBinding[] = [];
    for (const bindings of Object.values(portBindings ?? {})) {
        for (const binding of bindings ?? []) {
            if (binding.HostPort === String(port)) {
                matchingBindings.push(binding);
            }
        }
    }
    return matchingBindings.length > 0 && matchingBindings.every((binding) => binding.HostIp === LOOPBACK_ADDRESS);
}

function isOllamaImage(image: string): boolean {
    return image === OLLAMA_IMAGE || image.startsWith(`${OLLAMA_IMAGE}:`) || image.startsWith(`${OLLAMA_IMAGE}@`);
}

// Whether this is a container that up would start for this config.
export function isOllamaContainer(image: string, portBindingsJson: string, config: HarnessConfig): boolean {
    if (config.model.serverKind !== "ollama" || config.tunnel !== null) {
        return false;
    }
    return isOllamaImage(image) && publishesOnlyOnLoopback(portBindingsJson, config.model.port);
}

// The names of the stopped containers of Ollama's own image that publish the port on this computer
// only. One that also publishes it to the network is left out: containers could reach it past the
// proxy. The filter publish= of docker ps does not find a stopped container, so this reads the
// ports each container was created with.
export function stoppedOllamaContainers(port: number, runner: CommandRunner): string[] {
    const listing = runner("docker", ["ps", "-aq", "--filter", "status=exited", "--filter", "status=created"]);
    const ids = listing.stdout.split("\n").map((id) => id.trim()).filter((id) => id !== "");
    if (listing.status !== 0 || ids.length === 0) {
        return [];
    }

    const format = "{{.Name}}\t{{.Config.Image}}\t{{json .HostConfig.PortBindings}}";
    const details = runner("docker", ["inspect", "--type", "container", "--format", format, ...ids]);
    if (details.status !== 0) {
        return [];
    }

    const names: string[] = [];
    for (const line of details.stdout.split("\n")) {
        const [name, image, portBindingsJson] = line.trim().split("\t");
        if (name === undefined || image === undefined || portBindingsJson === undefined) {
            continue;
        }
        if (isOllamaImage(image) && publishesOnlyOnLoopback(portBindingsJson, port)) {
            // docker inspect puts a slash before the name.
            names.push(name.replace(/^\//, ""));
        }
    }
    return names;
}

// Starts the Ollama container of this computer when it is the only one that fits. It never creates,
// changes or removes a container. The caller has checked that nothing answers at the port.
export function startStoppedOllamaContainer(config: HarnessConfig, runner: CommandRunner): void {
    if (config.model.serverKind !== "ollama" || config.tunnel !== null) {
        return;
    }
    const names = stoppedOllamaContainers(config.model.port, runner);
    if (names.length > 1) {
        info(`several stopped Ollama containers use port ${config.model.port}: ${names.join(", ")}. Start one with docker start`);
        return;
    }
    const name = names[0];
    if (name === undefined) {
        return;
    }

    info(`starting the Ollama container ${name}`);
    const result = runner("docker", ["start", name]);
    if (result.status !== 0) {
        throw new HarnessError(`\`docker start ${name}\` failed with status ${result.status}: ${result.stderr.trim()}`);
    }
}
