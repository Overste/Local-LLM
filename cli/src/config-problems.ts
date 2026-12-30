import {
    applyOverride,
    ConfigFieldError,
    DEFAULT_HARNESS_SETTINGS,
    isRecord,
    parseConfig,
    type ConfigSource,
    type HarnessConfig,
    type ModelSettings,
    type TunnelSettings,
} from "./config.ts";
import type { HostInfo } from "./host.ts";
import { HarnessError } from "./output.ts";

export interface FieldProblems {
    errors: HarnessError[];
    // The config with a stand-in for each wrong value, so the checks after this one can go on.
    config: HarnessConfig;
}

const STAND_IN_MODEL: ModelSettings = {
    serverKind: "ollama",
    port: 11434,
    name: "agent",
    // Large, so that no value for harness.outputTokens looks too high next to it.
    contextTokens: 1_000_000_000,
    ollamaBase: null,
    sampling: {},
    keepAliveMinutes: null,
    reasoningEffort: null,
    draftTokens: null,
};

const STAND_IN_TUNNEL: TunnelSettings = { sshHost: "model-server", sshKey: "key", useAgent: false, remotePort: null };

function standInConfig(host: HostInfo): HarnessConfig {
    return {
        projectsDir: host.homeDir,
        model: STAND_IN_MODEL,
        tunnel: STAND_IN_TUNNEL,
        rulesFile: null,
        timeZone: "UTC",
        languages: [],
        packages: [],
        profile: null,
        profiles: {},
        testCommands: {},
        projectRules: {},
        protectedFiles: [],
        harness: DEFAULT_HARNESS_SETTINGS,
    };
}

function readField(source: unknown, names: string[]): unknown {
    let value = source;
    for (const name of names) {
        if (!isRecord(value)) {
            return undefined;
        }
        value = value[name];
    }
    return value;
}

// Puts the stand-in in the place of a wrong field. A field without a stand-in is one that does not
// exist, or one that may be left out: it is removed.
function replaceField(config: Record<string, unknown>, field: string, standIn: HarnessConfig): void {
    const names = field.split(".");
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

    const replacement = readField(standIn, names);
    if (replacement === undefined) {
        delete parent[lastName];
    } else {
        parent[lastName] = structuredClone(replacement);
    }
}

// Parsing stops at the first wrong field. This replaces that field and parses again, until nothing
// is wrong, so one run finds every wrong field with the same rules that every command uses.
function findFieldProblems(
    source: ConfigSource,
    host: HostInfo,
    parse: (value: unknown) => HarnessConfig,
): FieldProblems {
    const standIn = standInConfig(host);
    const errors: HarnessError[] = [];
    const replacedFields: string[] = [];
    let value = structuredClone(source.value);

    while (true) {
        try {
            return { errors, config: parse(value) };
        } catch (error) {
            // A field that is still wrong with its stand-in would keep this going forever.
            if (!(error instanceof ConfigFieldError) || replacedFields.includes(error.field)) {
                throw error;
            }
            errors.push(error);
            replacedFields.push(error.field);

            if (!isRecord(value)) {
                value = structuredClone(standIn);
            } else {
                replaceField(value, error.field, standIn);
            }
        }
    }
}

export function findConfigProblems(source: ConfigSource, host: HostInfo): FieldProblems {
    return findFieldProblems(source, host, (value) => parseConfig(value, source.filePath, host));
}

export function findOverrideProblems(source: ConfigSource, base: HarnessConfig, host: HostInfo): FieldProblems {
    return findFieldProblems(source, host, (value) => applyOverride(base, value, source.filePath, host));
}

function unknownNames(value: unknown, knownNames: string[], filePath: string, parentField: string): HarnessError[] {
    if (!isRecord(value)) {
        return [];
    }
    const warnings: HarnessError[] = [];
    for (const name of Object.keys(value)) {
        if (!knownNames.includes(name)) {
            warnings.push(
                new HarnessError(
                    `${filePath}: ${parentField}${name} is not a setting, so it changes nothing`,
                    `remove it, or correct its name; the names here are ${knownNames.join(", ")}`,
                ),
            );
        }
    }
    return warnings;
}

function unknownProfileNames(source: ConfigSource): HarnessError[] {
    const profiles = readField(source.value, ["profiles"]);
    if (!isRecord(profiles)) {
        return [];
    }
    return Object.keys(profiles).flatMap((name) => {
        const model = readField(profiles, [name, "model"]);
        return unknownNames(model, Object.keys(STAND_IN_MODEL), source.filePath, `profiles.${name}.model.`);
    });
}

// Unknown names in harness and in model.sampling are errors: parseConfig refuses those.
export function findUnknownFields(source: ConfigSource, host: HostInfo): HarnessError[] {
    const configNames = Object.keys(standInConfig(host));
    return [
        ...unknownNames(source.value, configNames, source.filePath, ""),
        ...unknownNames(readField(source.value, ["model"]), Object.keys(STAND_IN_MODEL), source.filePath, "model."),
        ...unknownNames(readField(source.value, ["tunnel"]), Object.keys(STAND_IN_TUNNEL), source.filePath, "tunnel."),
        ...unknownProfileNames(source),
    ];
}

// The container falls back to UTC, without a word, for a time zone it does not know.
export function findTimeZoneProblem(source: ConfigSource): HarnessError | null {
    const timeZone = readField(source.value, ["timeZone"]);
    if (typeof timeZone !== "string" || timeZone === "") {
        return null;
    }
    try {
        new Intl.DateTimeFormat("en", { timeZone });
        return null;
    } catch {
        return new HarnessError(
            `${source.filePath}: timeZone "${timeZone}" is not a known time zone`,
            'set timeZone to a name such as "Europe/Amsterdam"; the container uses UTC for a name it does not know',
        );
    }
}
