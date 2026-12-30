// The containers that the page shows, restarts and reads the log of: those of Local-LLM itself, and
// the Ollama container that up would start. No other container is ever listed or touched.
import { stripVTControlCharacters } from "node:util";
import { SERVICES_OF_UP } from "../commands/down.ts";
import type { HarnessConfig } from "../config.ts";
import { TOOL_NAME } from "../constants.ts";
import { isOllamaContainer } from "../ollama-container.ts";
import { HarnessError } from "../output.ts";
import type { BackgroundCommandRunner } from "../process-runner.ts";

const LIST_TIMEOUT_MS = 10_000;
// Docker gives a container 10 seconds to stop before it ends it.
const RESTART_TIMEOUT_MS = 60_000;
// Read many more lines than shown: an open page asks Ollama something every few seconds, and those
// lines are left out.
const READ_LOG_LINES = 10_000;
const SHOWN_LOG_LINES = 2000;
// Such as: [GIN] 2026/12/30 - 17:57:50 | 200 |  2.11ms |  172.17.0.1 | GET      "/api/tags"
const STATUS_REQUEST_PATTERN = /^\[GIN\] .*\| 200 \|.*\| GET\s+"\/api\/(version|tags|ps)"$/;
const OLLAMA_SERVICE = "ollama";

export interface Container {
    id: string;
    // The name in compose.yaml, or "ollama".
    service: string;
    // Docker's own word, such as "running" or "exited".
    state: string;
    // False for a session of the agent: it ends with its own terminal or editor.
    canRestart: boolean;
}

// inspectOutput has a line for each container, with the fields of INSPECT_FORMAT.
export function parseContainers(inspectOutput: string, config: HarnessConfig | null): Container[] {
    const containers: Container[] = [];
    for (const line of inspectOutput.split("\n")) {
        const fields = line.trim().split("\t");
        if (fields.length !== 6) {
            continue;
        }
        const [id, state, image, portBindingsJson, project, composeService] = fields.map((field) => field.replace(/^=/, ""));
        if (project === TOOL_NAME) {
            containers.push({ id, service: composeService, state, canRestart: SERVICES_OF_UP.includes(composeService) });
        } else if (config !== null && isOllamaContainer(image, portBindingsJson, config)) {
            containers.push({ id, service: OLLAMA_SERVICE, state, canRestart: true });
        }
    }
    return containers.sort((first, second) => first.service.localeCompare(second.service));
}

// The = keeps an empty label at the end of the line from being trimmed away.
const INSPECT_FORMAT = [
    "{{.Id}}",
    "{{.State.Status}}",
    "{{.Config.Image}}",
    "{{json .HostConfig.PortBindings}}",
    '={{index .Config.Labels "com.docker.compose.project"}}',
    '={{index .Config.Labels "com.docker.compose.service"}}',
].join("\t");

// Null when Docker does not answer.
export async function listContainers(config: HarnessConfig | null, runner: BackgroundCommandRunner): Promise<Container[] | null> {
    const listing = await runner("docker", ["ps", "--all", "--quiet", "--no-trunc"], LIST_TIMEOUT_MS);
    if (listing.status !== 0) {
        return null;
    }
    const ids = listing.stdout.split("\n").map((id) => id.trim()).filter((id) => id !== "");
    if (ids.length === 0) {
        return [];
    }
    // The status is 1 when a container went away since the listing. The others are still printed.
    const details = await runner("docker", ["inspect", "--type", "container", "--format", INSPECT_FORMAT, ...ids], LIST_TIMEOUT_MS);
    return parseContainers(details.stdout, config);
}

// Looks the container up again, so the page cannot name another one.
async function requireContainer(id: string, config: HarnessConfig | null, runner: BackgroundCommandRunner): Promise<Container> {
    const containers = await listContainers(config, runner);
    const container = containers?.find((candidate) => candidate.id === id);
    if (container === undefined || !container.canRestart) {
        throw new HarnessError(`this container is gone, or it is not one that ${TOOL_NAME} manages`);
    }
    return container;
}

// Also starts a container that is stopped.
export async function restartContainer(id: string, config: HarnessConfig | null, runner: BackgroundCommandRunner): Promise<void> {
    const container = await requireContainer(id, config, runner);
    const result = await runner("docker", ["restart", container.id], RESTART_TIMEOUT_MS);
    if (result.status !== 0) {
        throw new HarnessError(`\`docker restart\` failed for ${container.service}: ${result.stderr.trim()}`);
    }
}

export interface ContainerLog {
    // The oldest line first.
    text: string;
    // True when successful requests for the state of Ollama are left out. This page makes them itself.
    leavesOutStatusRequests: boolean;
}

// output holds the lines of docker logs --timestamps, first all of stdout and then all of stderr.
// Each line starts with a time of a fixed length, so sorting the lines puts them in order.
export function parseLog(output: string): ContainerLog {
    const datedLines = stripVTControlCharacters(output).split("\n").filter((line) => line.trim() !== "");
    datedLines.sort((first, second) => first.slice(0, first.indexOf(" ")).localeCompare(second.slice(0, second.indexOf(" "))));
    const lines = datedLines.map((line) => line.slice(line.indexOf(" ") + 1).trimEnd());
    const shownLines = lines.filter((line) => !STATUS_REQUEST_PATTERN.test(line));
    return {
        text: shownLines.slice(-SHOWN_LOG_LINES).join("\n"),
        leavesOutStatusRequests: shownLines.length < lines.length,
    };
}

export async function readContainerLog(id: string, config: HarnessConfig | null, runner: BackgroundCommandRunner): Promise<ContainerLog> {
    const container = await requireContainer(id, config, runner);
    const result = await runner("docker", ["logs", "--timestamps", "--tail", String(READ_LOG_LINES), container.id], LIST_TIMEOUT_MS);
    if (result.status !== 0) {
        throw new HarnessError(`\`docker logs\` failed for ${container.service}: ${result.stderr.trim()}`);
    }
    return parseLog(`${result.stdout}\n${result.stderr}`);
}
