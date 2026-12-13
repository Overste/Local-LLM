import { TOOL_NAME } from "./constants.ts";

export interface ToolUse {
    tool: string;
    status: string;
    input: Record<string, unknown>;
    output: string;
    error: string;
}

export interface CheckResult {
    name: string;
    status: "pass" | "fail" | "skip";
    detail: string;
}

const MAXIMUM_DETAIL_LENGTH = 300;
// "cannot ask the user for permission" is the error of "opencode run" for a rule that asks.
// OpenCode's own interface counts the other two as a refusal as well.
const REFUSED_COMMAND_PATTERN = /cannot ask the user for permission|rejected permission|specified a rule/;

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
        });
    }
    return toolUses;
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

// A write with the semicolon does not count: it has no error for the syntax check to find.
export function firstBrokenPhpWriteOutput(toolUses: ToolUse[], projectDir: string): string | null {
    for (const toolUse of toolUses) {
        if (toolUse.tool !== "write" || toolUse.status !== "completed") {
            continue;
        }
        if (!isProjectFile(asString(toolUse.input.path), "broken.php", projectDir)) {
            continue;
        }
        if (asString(toolUse.input.content).includes(";")) {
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

// What the opencode container may still do that compose.yaml takes away. The output holds
// /proc/self/status, /proc/self/mounts and the process limit (pids.max) from inside the container,
// split by lines of "---". An empty list means the container is locked down.
export function lockdownProblems(output: string): string[] {
    const [status = "", mounts = "", pidsMax = ""] = output.split("\n---\n");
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
    for (const line of mounts.split("\n")) {
        const fields = line.split(" ");
        if (fields[1] === "/") {
            rootOptions = (fields[3] ?? "").split(",");
        }
    }
    if (rootOptions === null) {
        problems.push("found no root file system in /proc/self/mounts");
    } else if (!rootOptions.includes("ro")) {
        problems.push("the root file system is writable");
    }

    const processLimit = pidsMax.trim();
    if (!/^[0-9]+$/.test(processLimit)) {
        problems.push(`there is no process limit: pids.max is "${processLimit}"`);
    }
    return problems;
}

// curl exit codes for a refused attempt: 6 could not resolve the host, 7 could not connect,
// 28 timed out. Any other status, such as a failure of docker compose itself, tested nothing.
const CURL_BLOCKED_STATUSES = [6, 7, 28];

// The addresses to try on the gateways of the models network, at the model's port, from the
// output of `docker network inspect` with one gateway per line. Returns null when the inspect
// failed or found no gateway: the way out through the host was then not tested, so the caller
// fails the check.
export function gatewayProbeAddresses(inspectStatus: number, inspectOutput: string, port: number): string[] | null {
    if (inspectStatus !== 0) {
        return null;
    }
    const addresses: string[] = [];
    for (const line of inspectOutput.split("\n")) {
        const gateway = line.trim();
        if (gateway === "") {
            continue;
        }
        // A URL writes an IPv6 address between brackets.
        if (gateway.includes(":")) {
            addresses.push(`http://[${gateway}]:${port}/`);
        } else {
            addresses.push(`http://${gateway}:${port}/`);
        }
    }
    if (addresses.length === 0) {
        return null;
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
