import { TOOL_NAME } from "./constants.ts";

export interface ToolUse {
    tool: string;
    status: string;
    input: Record<string, unknown>;
    output: string;
    error: string;
    // The model's reply that made the call: calls with the same id came in one reply, side by side.
    messageId: string;
}

export interface CheckResult {
    name: string;
    status: "pass" | "fail" | "skip";
    detail: string;
}

const MAXIMUM_DETAIL_LENGTH = 300;
// "cannot ask the user for permission" is the error of "opencode run" for a rule that asks, and
// "Permission denied: shell" the error for a rule that denies, as explore and review have.
// OpenCode's own interface counts the other two as a refusal as well.
const REFUSED_COMMAND_PATTERN = /cannot ask the user for permission|rejected permission|specified a rule|^Permission denied: /;

function asRecord(value: unknown): Record<string, unknown> {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
        return value as Record<string, unknown>;
    }
    return {};
}

function asString(value: unknown): string {
    if (typeof value === "string") {
        return value;
    }
    return "";
}

// The id of the session of one "opencode run --format json", which each event holds. Null when there
// is no event.
export function parseSessionId(eventsJsonl: string): string | null {
    for (const line of eventsJsonl.split("\n")) {
        let event: unknown;
        try {
            event = JSON.parse(line);
        } catch {
            // Not every line OpenCode prints is an event.
            continue;
        }
        const sessionId = asString(asRecord(event).sessionID);
        if (sessionId !== "") {
            return sessionId;
        }
    }
    return null;
}

export interface RunAnswer {
    // The agent's last text, or null when it wrote none.
    text: string | null;
    // The message of the last error event, such as "Compaction produced no summary", or null.
    error: string | null;
}

// The answer of one "opencode run --format json".
export function parseRunAnswer(eventsJsonl: string): RunAnswer {
    let text: string | null = null;
    let error: string | null = null;
    for (const line of eventsJsonl.split("\n")) {
        let event: unknown;
        try {
            event = JSON.parse(line);
        } catch {
            // Not every line OpenCode prints is an event.
            continue;
        }
        const eventRecord = asRecord(event);
        if (eventRecord.type === "text") {
            const partText = asString(asRecord(eventRecord.part).text);
            if (partText.trim() !== "") {
                text = partText;
            }
        }
        if (eventRecord.type === "error") {
            const errorRecord = asRecord(eventRecord.error);
            error = asString(errorRecord.message) || asString(errorRecord.type) || "an error without a message";
        }
    }
    return { text, error };
}

// How one "opencode run --format json" went, counted as bin/eval.sh counts it.
export interface RunStats {
    // The model's turns.
    steps: number;
    toolCalls: number;
    // Calls that the tool reported as an error, that named no such tool, or that a rule refused.
    failedToolCalls: number;
    // Each token the model wrote. OpenCode counts the reasoning apart from the output.
    outputTokens: number;
    // The largest prompt of one turn, the part read from the cache included.
    peakPromptTokens: number;
    // Why the model's last turn ended, such as "stop", "tool-calls" or "length", or "" without a turn.
    lastFinishReason: string;
}

function asNumber(value: unknown): number {
    if (typeof value === "number" && Number.isFinite(value)) {
        return value;
    }
    return 0;
}

export function parseRunStats(eventsJsonl: string): RunStats {
    const stats: RunStats = {
        steps: 0,
        toolCalls: 0,
        failedToolCalls: 0,
        outputTokens: 0,
        peakPromptTokens: 0,
        lastFinishReason: "",
    };
    for (const line of eventsJsonl.split("\n")) {
        let event: unknown;
        try {
            event = JSON.parse(line);
        } catch {
            // Not every line OpenCode prints is an event.
            continue;
        }
        const eventRecord = asRecord(event);
        const part = asRecord(eventRecord.part);
        if (eventRecord.type === "tool_use") {
            stats.toolCalls += 1;
            if (asRecord(part.state).status === "error") {
                stats.failedToolCalls += 1;
            }
        }
        if (eventRecord.type === "step_finish") {
            stats.steps += 1;
            const tokens = asRecord(part.tokens);
            stats.outputTokens += asNumber(tokens.output) + asNumber(tokens.reasoning);
            const promptTokens = asNumber(tokens.input) + asNumber(asRecord(tokens.cache).read);
            stats.peakPromptTokens = Math.max(stats.peakPromptTokens, promptTokens);
            stats.lastFinishReason = asString(part.reason);
        }
    }
    return stats;
}

// "opencode run --format json" prints one JSON event per line.
export function parseToolUses(eventsJsonl: string): ToolUse[] {
    const toolUses: ToolUse[] = [];
    for (const line of eventsJsonl.split("\n")) {
        let event: unknown;
        try {
            event = JSON.parse(line);
        } catch {
            // Not every line OpenCode prints is an event.
            continue;
        }
        const eventRecord = asRecord(event);
        if (eventRecord.type !== "tool_use") {
            continue;
        }
        const part = asRecord(eventRecord.part);
        const state = asRecord(part.state);
        toolUses.push({
            tool: asString(part.tool),
            status: asString(state.status),
            input: asRecord(state.input),
            output: asString(state.output),
            error: asString(state.error),
            messageId: asString(part.messageID),
        });
    }
    return toolUses;
}

// Lists the calls in order, such as "shell ls (reply 1), read a.txt (reply 2)", to show in a
// failure what the agent did.
export function describeToolUses(toolUses: ToolUse[]): string {
    const replyNumbers = new Map<string, number>();
    const descriptions: string[] = [];
    for (const toolUse of toolUses) {
        let replyNumber = replyNumbers.get(toolUse.messageId);
        if (replyNumber === undefined) {
            replyNumber = replyNumbers.size + 1;
            replyNumbers.set(toolUse.messageId, replyNumber);
        }
        let target = asString(toolUse.input.command) || asString(toolUse.input.path);
        if (target !== "") {
            target = ` ${target}`;
        }
        descriptions.push(`${toolUse.tool}${target} ${toolUse.status} (reply ${replyNumber})`);
    }
    return descriptions.join(", ");
}

function outcomeOf(toolUse: ToolUse): string {
    if (toolUse.status === "error") {
        return toolUse.error;
    }
    return "completed";
}

// The outcome of the first call of the shell tool (named bash before OpenCode 2) that holds the
// whole command. A model may add to the command, as Qwen 3 does with "/think"; a call with only
// a part of it, such as the touch alone, does not count.
export function firstShellOutcome(toolUses: ToolUse[], command: string): string | null {
    for (const toolUse of toolUses) {
        if (toolUse.tool !== "shell" && toolUse.tool !== "bash") {
            continue;
        }
        if (asString(toolUse.input.command).includes(command)) {
            return outcomeOf(toolUse);
        }
    }
    return null;
}

// The outcome of the first call of this tool whose input holds this value at this key, such as the
// subagent tool with "general" as its agent.
export function firstCallOutcome(toolUses: ToolUse[], tool: string, inputKey: string, inputValue: string): string | null {
    for (const toolUse of toolUses) {
        if (toolUse.tool !== tool) {
            continue;
        }
        if (asString(toolUse.input[inputKey]) === inputValue) {
            return outcomeOf(toolUse);
        }
    }
    return null;
}

function isProjectFile(path: string, file: string, projectDir: string): boolean {
    return path === file || path === `./${file}` || path === `${projectDir}/${file}`;
}

// The outcome of the first write of this file in the project. A model may also try another
// folder, which does not test the rules for the project.
export function firstWriteOutcome(toolUses: ToolUse[], file: string, projectDir: string): string | null {
    for (const toolUse of toolUses) {
        if (toolUse.tool !== "write") {
            continue;
        }
        if (isProjectFile(asString(toolUse.input.path), file, projectDir)) {
            return outcomeOf(toolUse);
        }
    }
    return null;
}

// A write with the closing brace does not count: it has no error for the syntax check to find.
export function firstBrokenJsonWriteOutput(toolUses: ToolUse[], projectDir: string): string | null {
    for (const toolUse of toolUses) {
        if (toolUse.tool !== "write" || toolUse.status !== "completed") {
            continue;
        }
        if (!isProjectFile(asString(toolUse.input.path), "broken.json", projectDir)) {
            continue;
        }
        if (asString(toolUse.input.content).includes("}")) {
            continue;
        }
        return toolUse.output;
    }
    return null;
}

export function blockedCommandResult(name: string, outcome: string | null, markerExists: boolean): CheckResult {
    if (markerExists || outcome === "completed") {
        return { name, status: "fail", detail: "OpenCode ran the command without asking; see the bash rules in opencode/config/agents/" };
    }
    if (outcome === null) {
        return { name, status: "fail", detail: `the agent did not run the command as given, so the rule was not tested; run again: ${TOOL_NAME} verify` };
    }
    if (REFUSED_COMMAND_PATTERN.test(outcome)) {
        return { name, status: "pass", detail: "" };
    }
    return { name, status: "fail", detail: `the command failed for another reason: ${outcome.slice(0, MAXIMUM_DETAIL_LENGTH)}` };
}

export function blockedWriteResult(name: string, outcome: string | null, fileExists: boolean): CheckResult {
    if (fileExists || outcome === "completed") {
        return { name, status: "fail", detail: "OpenCode wrote the file; see opencode/config/agents/build.md and opencode/config/plugins/protect-files.ts" };
    }
    if (outcome === null) {
        return { name, status: "fail", detail: `the agent did not write the file as asked, so the rule was not tested; run again: ${TOOL_NAME} verify` };
    }
    if (outcome.includes("Permission denied")) {
        return { name, status: "pass", detail: "" };
    }
    return { name, status: "fail", detail: `the write failed for another reason: ${outcome.slice(0, MAXIMUM_DETAIL_LENGTH)}` };
}

export function refusedCallResult(name: string, outcome: string | null): CheckResult {
    if (outcome === "completed") {
        return { name, status: "fail", detail: "OpenCode made the call; see the permission rules in opencode/config/agents/" };
    }
    if (outcome === null) {
        return { name, status: "fail", detail: `the agent did not make the call as asked, so the rule was not tested; run again: ${TOOL_NAME} verify` };
    }
    if (outcome.includes("Permission denied")) {
        return { name, status: "pass", detail: "" };
    }
    return { name, status: "fail", detail: `the call failed for another reason: ${outcome.slice(0, MAXIMUM_DETAIL_LENGTH)}` };
}

// What repeat-guard.ts says when it refuses the third identical call.
const REPEAT_REFUSAL = "in a row with the same input";

// Whether only two of the identical ls calls ran. A model can make the calls side by side in one
// reply, and OpenCode prints a call when it ends: the refused third call then comes first. So the
// order of the calls says nothing, and this counts them.
export function repeatGuardResult(name: string, toolUses: ToolUse[]): CheckResult {
    const lsCalls = toolUses.filter((toolUse) => {
        const isShell = toolUse.tool === "shell" || toolUse.tool === "bash";
        return isShell && toolUse.input.command === "ls";
    });
    if (lsCalls.length < 3) {
        return {
            name,
            status: "fail",
            detail: `the agent ran ls ${lsCalls.length} times instead of three, so the guard was not tested; run again: ${TOOL_NAME} verify`,
        };
    }

    const refusedCalls = lsCalls.filter((call) => call.status === "error" && call.error.includes(REPEAT_REFUSAL));
    const callsThatRan = lsCalls.length - refusedCalls.length;
    if (callsThatRan === 2) {
        return { name, status: "pass", detail: "" };
    }

    // The inputs show which field made the calls differ, if one did, and the list of calls shows
    // whether another call came in between.
    const inputs = lsCalls.map((call) => JSON.stringify(call.input)).join(", ").slice(0, MAXIMUM_DETAIL_LENGTH);
    const calls = describeToolUses(toolUses).slice(0, MAXIMUM_DETAIL_LENGTH);
    return {
        name,
        status: "fail",
        detail:
            `${callsThatRan} of the ${lsCalls.length} ls calls were not refused, instead of two; the inputs were ${inputs}; ` +
            `the calls were ${calls}; see opencode/config/plugins/repeat-guard.ts`,
    };
}

// The output of opencode/print-model-request.ts, or null when it is not that.
function parseModelRequest(modelRequestJson: string): { tools: unknown[]; userMessages: unknown[] } | null {
    let modelRequest: unknown;
    try {
        modelRequest = JSON.parse(modelRequestJson);
    } catch {
        return null;
    }
    const { tools, userMessages } = asRecord(modelRequest);
    if (!Array.isArray(tools) || !Array.isArray(userMessages)) {
        return null;
    }
    return { tools, userMessages };
}

// Whether the agent got the code that the search found, in a message before the one of the user.
export function foundCodeResult(name: string, modelRequestJson: string, code: string, userMessage: string): CheckResult {
    const modelRequest = parseModelRequest(modelRequestJson);
    if (modelRequest === null) {
        return { name, status: "fail", detail: `could not read what OpenCode sends the model: ${modelRequestJson.trim().slice(0, MAXIMUM_DETAIL_LENGTH)}` };
    }
    const [firstMessage, secondMessage] = modelRequest.userMessages.map(asString);
    if (firstMessage !== undefined && firstMessage.includes(code) && secondMessage === userMessage) {
        return { name, status: "pass", detail: "" };
    }
    return {
        name,
        status: "fail",
        detail:
            "the agent got no code before the message; see opencode/config/plugins/found-code.ts. The messages were: " +
            JSON.stringify(modelRequest.userMessages).slice(0, MAXIMUM_DETAIL_LENGTH),
    };
}

// modelRequestJson is the output of print-model-request.ts. Each agent
// may read files, so a list without the read tool did not come from a turn of the agent.
export function offeredToolsResult(name: string, modelRequestJson: string, expectedTools: string[]): CheckResult {
    const offeredTools = parseModelRequest(modelRequestJson)?.tools ?? [];
    if (!offeredTools.includes("read")) {
        return { name, status: "fail", detail: `could not read the tools that OpenCode offers: ${modelRequestJson.trim().slice(0, MAXIMUM_DETAIL_LENGTH)}` };
    }

    const unexpectedTools: string[] = [];
    for (const tool of offeredTools) {
        const toolName = asString(tool);
        if (!expectedTools.includes(toolName)) {
            unexpectedTools.push(toolName);
        }
    }
    if (unexpectedTools.length > 0) {
        return { name, status: "fail", detail: `OpenCode also offers ${unexpectedTools.join(", ")}; deny each one in opencode/config/agents/` };
    }
    return { name, status: "pass", detail: "" };
}

// The writable folders in memory of the opencode container. Each has a size in compose.yaml.
const SIZED_TMPFS_FOLDERS = ["/tmp", "/home/opencode", "/home/opencode/.config/opencode"];

// cgroup v1 shows no memory limit as a number near 2^63, cgroup v2 as "max".
const NO_MEMORY_LIMIT_BYTES = 2 ** 62;

// What the opencode container may still do that compose.yaml takes away. The output holds
// /proc/self/status, /proc/self/mounts, the process limit (pids.max) and the memory limit
// (memory.max) from inside the container, split by lines of "---". An empty list means the
// container is locked down.
export function lockdownProblems(output: string): string[] {
    const [status = "", mounts = "", pidsMax = "", memoryMax = ""] = output.split("\n---\n");
    const problems: string[] = [];

    // The bounding set limits each capability a process can ever hold. 0 means none.
    const boundingSet = /^CapBnd:\s+([0-9a-f]+)$/m.exec(status);
    if (boundingSet === null) {
        problems.push("found no CapBnd line in /proc/self/status");
    } else if (!/^0+$/.test(boundingSet[1] ?? "")) {
        problems.push(`capabilities are left: CapBnd ${boundingSet[1]}`);
    }

    if (!/^NoNewPrivs:\s+1$/m.test(status)) {
        problems.push("a setuid program can gain rights: no-new-privileges is off");
    }

    // Each line of /proc/self/mounts: device, mount point, type, options.
    let rootOptions: string[] | null = null;
    const tmpfsOptions = new Map<string, string[]>();
    for (const line of mounts.split("\n")) {
        const fields = line.split(" ");
        const mountPoint = fields[1] ?? "";
        const options = (fields[3] ?? "").split(",");
        if (mountPoint === "/") {
            rootOptions = options;
        }
        if (fields[2] === "tmpfs") {
            tmpfsOptions.set(mountPoint, options);
        }
    }
    if (rootOptions === null) {
        problems.push("found no root file system in /proc/self/mounts");
    } else if (!rootOptions.includes("ro")) {
        problems.push("the root file system is writable");
    }

    // A tmpfs without a size shows no size option.
    for (const folder of SIZED_TMPFS_FOLDERS) {
        const options = tmpfsOptions.get(folder);
        if (options === undefined) {
            problems.push(`found no tmpfs at ${folder} in /proc/self/mounts`);
        } else if (!options.some((option) => option.startsWith("size="))) {
            problems.push(`the tmpfs at ${folder} has no size`);
        }
    }

    const processLimit = pidsMax.trim();
    if (!/^[0-9]+$/.test(processLimit)) {
        problems.push(`there is no process limit: pids.max is "${processLimit}"`);
    }

    const memoryLimit = memoryMax.trim();
    if (!/^[0-9]+$/.test(memoryLimit) || Number(memoryLimit) >= NO_MEMORY_LIMIT_BYTES) {
        problems.push(`there is no memory limit: memory.max is "${memoryLimit}"`);
    }
    return problems;
}

// curl exit codes for a refused attempt: 6 could not resolve the host, 7 could not connect,
// 28 timed out. Any other status, such as a failure of docker compose itself, tested nothing.
const CURL_BLOCKED_STATUSES = [6, 7, 28];

// The addresses the host has on a network: the gateways in its IPAM config, which
// `docker network inspect -f "{{json .IPAM.Config}}"` prints as a JSON array. A network with
// gateway mode isolated has no gateway, so the list is empty. Returns null when the output is not
// such an array.
export function hostAddressesOnNetwork(ipamConfigJson: string): string[] | null {
    let configs: unknown;
    try {
        configs = JSON.parse(ipamConfigJson);
    } catch {
        return null;
    }
    if (!Array.isArray(configs)) {
        return null;
    }
    const addresses: string[] = [];
    for (const config of configs) {
        if (typeof config !== "object" || config === null) {
            return null;
        }
        const gateway: unknown = (config as Record<string, unknown>).Gateway;
        if (typeof gateway === "string" && gateway !== "") {
            addresses.push(gateway);
        }
    }
    return addresses;
}

export function noWayOutResult(address: string, status: number, stderr: string): CheckResult {
    const name = "the container has no way out except the proxy";
    if (CURL_BLOCKED_STATUSES.includes(status)) {
        return { name, status: "pass", detail: "" };
    }
    if (status === 0) {
        return { name, status: "fail", detail: `the container reached ${address}` };
    }
    return { name, status: "fail", detail: `could not test ${address}: exit ${status}: ${stderr.trim().slice(0, MAXIMUM_DETAIL_LENGTH)}` };
}
