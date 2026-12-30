import { configFilePath, isRecord, readConfigFile, writeConfigFile, type ConfigSource } from "../config.ts";
import { findConfigProblems } from "../config-problems.ts";
import { TOOL_NAME } from "../constants.ts";
import type { HostInfo } from "../host.ts";
import { HarnessError, info } from "../output.ts";
import { runCommand, type CommandRunner } from "../process-runner.ts";
import { needsUp } from "../up-settings.ts";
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
    "model.reasoningEffort": "text-or-null",
    "model.draftTokens": "json",
    tunnel: "json",
    "tunnel.sshHost": "text",
    "tunnel.sshKey": "text",
    "tunnel.useAgent": "json",
    "tunnel.remotePort": "json",
    rulesFile: "text-or-null",
    timeZone: "text",
    languages: "json",
    packages: "json",
    profile: "text-or-null",
    profiles: "json",
    testCommands: "json",
    projectRules: "json",
    protectedFiles: "json",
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
    "harness.summarizeAt": "json",
    "harness.foundCode": "json",
    "harness.reasoningEffort": "json",
    "harness.reasoningEffort.build": "text-or-null",
    "harness.reasoningEffort.plan": "text-or-null",
    "harness.reasoningEffort.explore": "text-or-null",
    "harness.reasoningEffort.review": "text-or-null",
    "harness.review": "json",
    "harness.review.when": "text",
    "harness.review.minimumLines": "json",
    "harness.review.rounds": "json",
    "harness.review.instructions": "text-or-null",
    "harness.review.model": "text-or-null",
    "harness.memoryGigabytes": "json",
    "harness.testMinutes": "json",
};

// These settings hold one value for each name, such as "testCommands.my-app" or "profiles.big".
const NAMED_SETTINGS: Record<string, FieldKind> = {
    testCommands: "text",
    projectRules: "text",
    profiles: "json",
};

export interface ConfigChange {
    // Such as "model.port", or "testCommands.my-app" for the command of one project.
    field: string;
    value: unknown;
}

export type ConfigChangeResult =
    | { saved: true; warnings: HarnessError[]; needsUp: boolean }
    | { saved: false; errors: HarnessError[] };

// The setting and the name in a field such as "testCommands.my-app", or null for another field. A
// name may hold a dot, such as "my.app", so it is not split.
function namesOfNamedField(field: string): [string, string] | null {
    for (const setting of Object.keys(NAMED_SETTINGS)) {
        const name = field.slice(setting.length + 1);
        if (field.startsWith(`${setting}.`) && name !== "") {
            return [setting, name];
        }
    }
    return null;
}

function fieldKind(field: string): FieldKind {
    const names = namesOfNamedField(field);
    if (names !== null) {
        return NAMED_SETTINGS[names[0]];
    }
    if (!Object.hasOwn(FIELD_KINDS, field)) {
        throw new HarnessError(
            `${field} is not a setting`,
            `use one of: ${Object.keys(FIELD_KINDS).join(", ")}, ${Object.keys(NAMED_SETTINGS).map((setting) => `${setting}.<name>`).join(", ")}`,
        );
    }
    return FIELD_KINDS[field];
}

function namesInField(field: string): string[] {
    return namesOfNamedField(field) ?? field.split(".");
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
    return { saved: true, warnings: findWarnings(newFile, host), needsUp: needsUp(configBefore, problems.config, host) };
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
