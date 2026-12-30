import { configFilePath, isRecord, readConfigFile, writeConfigFile, type ConfigSource, type HarnessConfig } from "../config.ts";
import { findConfigProblems } from "../config-problems.ts";
import { TOOL_NAME } from "../constants.ts";
import { hasTestCommands } from "../docker.ts";
import type { HostInfo } from "../host.ts";
import { HarnessError, info } from "../output.ts";
import { runCommand, type CommandRunner } from "../process-runner.ts";
import { findPathErrors, findWarnings, formatProblems } from "./config-check.ts";

// How config set reads the text on the command line. A name or a path may look like a number or like
// true, so the text fields keep it as it is.
type FieldKind = "text" | "text-or-null" | "json";

const FIELD_KINDS: Record<string, FieldKind> = {
    projectsDir: "text",
    model: "json",
    "model.serverKind": "text",
    "model.port": "json",
    "model.name": "text",
    "model.contextTokens": "json",
    "model.ollamaBase": "text-or-null",
    "model.sampling": "json",
    "model.sampling.temperature": "json",
    "model.sampling.top_p": "json",
    "model.sampling.top_k": "json",
    "model.sampling.min_p": "json",
    "model.keepAliveMinutes": "json",
    tunnel: "json",
    "tunnel.sshHost": "text",
    "tunnel.sshKey": "text",
    "tunnel.useAgent": "json",
    rulesFile: "text-or-null",
    timeZone: "text",
    languages: "json",
    testCommands: "json",
    harness: "json",
    "harness.steps": "json",
    "harness.steps.build": "json",
    "harness.steps.plan": "json",
    "harness.steps.explore": "json",
    "harness.steps.review": "json",
    "harness.toolOutputLines": "json",
    "harness.toolOutputBytes": "json",
    "harness.outputTokens": "json",
    "harness.contextShare": "json",
    "harness.foundCode": "json",
};

const TEST_COMMAND_PREFIX = "testCommands.";

export interface ConfigChange {
    // Such as "model.port", or "testCommands.my-app" for the command of one project.
    field: string;
    value: unknown;
}

export type ConfigChangeResult =
    | { saved: true; warnings: HarnessError[]; needsUp: boolean }
    | { saved: false; errors: HarnessError[] };

function fieldKind(field: string): FieldKind {
    if (field.startsWith(TEST_COMMAND_PREFIX) && field.length > TEST_COMMAND_PREFIX.length) {
        return "text";
    }
    if (!Object.hasOwn(FIELD_KINDS, field)) {
        throw new HarnessError(
            `${field} is not a setting`,
            `use one of: ${Object.keys(FIELD_KINDS).join(", ")}, ${TEST_COMMAND_PREFIX}<project>`,
        );
    }
    return FIELD_KINDS[field];
}

// A project folder may hold a dot, such as "my.app", so its name is not split.
function namesInField(field: string): string[] {
    if (field.startsWith(TEST_COMMAND_PREFIX)) {
        return ["testCommands", field.slice(TEST_COMMAND_PREFIX.length)];
    }
    return field.split(".");
}

export function parseFieldValue(field: string, text: string): unknown {
    const kind = fieldKind(field);
    if (kind === "text") {
        return text;
    }
    if (kind === "text-or-null") {
        return text === "null" ? null : text;
    }
    try {
        return JSON.parse(text);
    } catch {
        // The check of the config then names the field, the wrong value and how to fix it.
        return text;
    }
}

function setField(config: Record<string, unknown>, change: ConfigChange): void {
    const names = namesInField(change.field);
    const lastName = names[names.length - 1];
    let parent = config;
    for (const name of names.slice(0, -1)) {
        const child = parent[name];
        if (isRecord(child)) {
            parent = child;
        } else {
            const newChild: Record<string, unknown> = {};
            parent[name] = newChild;
            parent = newChild;
        }
    }
    parent[lastName] = change.value;
}

// The settings that only up puts to use. The others apply from the next start of OpenCode.
function settingsForUp(config: HarnessConfig): unknown {
    const { keepAliveMinutes: _keepAliveMinutes, ...model } = config.model;
    if (!hasTestCommands(config)) {
        return { model, tunnel: config.tunnel };
    }
    // The test runner sees the projects folder, and its image holds the extra languages.
    return {
        model,
        tunnel: config.tunnel,
        testCommands: config.testCommands,
        projectsDir: config.projectsDir,
        languages: config.languages,
        timeZone: config.timeZone,
    };
}

export function needsUp(before: HarnessConfig, after: HarnessConfig): boolean {
    return !Bun.deepEquals(settingsForUp(before), settingsForUp(after));
}

// Changes the fields in the config file, and saves it only when the whole file is right afterwards.
// Everything else in the file stays as it is, also a name that this version does not know.
export function changeConfig(host: HostInfo, changes: ConfigChange[], runner: CommandRunner): ConfigChangeResult {
    const configFile = readConfigFile(host);
    if (!isRecord(configFile.value)) {
        return { saved: false, errors: findConfigProblems(configFile, host).errors };
    }

    const newValue = structuredClone(configFile.value);
    for (const change of changes) {
        fieldKind(change.field);
        setField(newValue, change);
    }

    const newFile: ConfigSource = { filePath: configFile.filePath, value: newValue };
    const problems = findConfigProblems(newFile, host);
    if (problems.errors.length > 0) {
        return { saved: false, errors: problems.errors };
    }
    const pathErrors = findPathErrors(problems.config, host, runner);
    if (pathErrors.length > 0) {
        return { saved: false, errors: pathErrors };
    }

    writeConfigFile(host, newValue);
    const configBefore = findConfigProblems(configFile, host).config;
    return { saved: true, warnings: findWarnings(newFile, host), needsUp: needsUp(configBefore, problems.config) };
}

// The arguments are pairs of a field and its value.
export function runConfigSet(host: HostInfo, args: string[]): number {
    const changes: ConfigChange[] = [];
    for (let index = 0; index < args.length; index += 2) {
        const field = args[index];
        changes.push({ field, value: parseFieldValue(field, args[index + 1]) });
    }

    const result = changeConfig(host, changes, runCommand);
    if (!result.saved) {
        process.stderr.write(formatProblems("ERROR", result.errors));
        process.stderr.write("\nNothing is saved.\n");
        return 1;
    }

    process.stderr.write(formatProblems("WARN", result.warnings));
    info(`saved the settings in ${configFilePath(host)}`);
    if (result.needsUp) {
        info(`to use them, run: ${TOOL_NAME} up`);
    }
    return 0;
}
