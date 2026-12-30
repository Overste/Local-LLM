import { TOOL_NAME } from "../constants.ts";
import { HarnessError, info } from "../output.ts";
import type { CommandRunner } from "../process-runner.ts";

// The containers that up starts. A container of opencode ends with its own session.
export const SERVICES_OF_UP = ["relay", "ollama-proxy", "test-runner", "tunnel"];

// Asks Docker for the containers by their labels instead of docker compose, so it also works while
// the config has an error. The restart policy unless-stopped keeps them stopped until the next up.
export function runDown(runCommand: CommandRunner): void {
    const format = '{{.ID}} {{.Label "com.docker.compose.service"}}';
    const projectFilter = `label=com.docker.compose.project=${TOOL_NAME}`;
    const listing = runCommand("docker", ["ps", "--filter", projectFilter, "--format", format]);
    if (listing.status !== 0) {
        throw new HarnessError(`\`docker ps\` failed with status ${listing.status}: ${listing.stderr.trim()}`, "start Docker");
    }

    const containerIds: string[] = [];
    for (const line of listing.stdout.trim().split("\n")) {
        const [containerId, service] = line.trim().split(" ");
        if (SERVICES_OF_UP.includes(service)) {
            containerIds.push(containerId);
        }
    }
    if (containerIds.length === 0) {
        info("nothing runs, so there is nothing to stop");
        return;
    }

    info("stopping the containers");
    const result = runCommand("docker", ["stop", ...containerIds]);
    if (result.status !== 0) {
        throw new HarnessError(`\`docker stop\` failed with status ${result.status}: ${result.stderr.trim()}`);
    }
    info(`stopped. The model server still runs. To start again, run: ${TOOL_NAME} up`);
}
