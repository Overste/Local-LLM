import { PathFieldError } from "../commands/config-check.ts";
import { changeConfig, type ConfigChange } from "../commands/config-set.ts";
import { ConfigFieldError, isRecord, modelsOfProfiles, parseConfig, readConfigFile, type HarnessConfig } from "../config.ts";
import { findLanguages } from "../found-languages.ts";
import { pathFor, type HostInfo, type OperatingSystem } from "../host.ts";
import { listModels } from "../model-server.ts";
import type { HarnessError } from "../output.ts";
import type { CommandRunner } from "../process-runner.ts";
import { readRules, type UiRules } from "./rules.ts";
import type { Problem } from "./status.ts";

export interface UiSettings {
    filePath: string;
    os: OperatingSystem;
    config: HarnessConfig;
    // The models on the server, without the one that up builds. Empty when the server does not answer.
    models: string[];
    rules: UiRules;
    foundLanguages: FoundLanguage[];
}

export interface FoundLanguage {
    language: string;
    // The file in the projects folder that shows it, such as "shop/backend/go.mod".
    file: string;
}

export interface FieldProblem extends Problem {
    // Null for an error that belongs to no single field.
    field: string | null;
}

export type SaveAnswer =
    | { saved: true; warnings: Problem[]; needsUp: boolean }
    | { saved: false; errors: FieldProblem[] };

// The tunnel needs an SSH key and a line on the other computer, which only setup arranges.
function isOfTunnel(field: string): boolean {
    return field === "tunnel" || field.startsWith("tunnel.");
}

export function isSettingChanges(value: unknown): value is ConfigChange[] {
    if (!Array.isArray(value)) {
        return false;
    }
    return value.every((change) => {
        return isRecord(change) && typeof change.field === "string" && change.value !== undefined && !isOfTunnel(change.field);
    });
}

async function modelsToChoose(config: HarnessConfig, host: HostInfo): Promise<string[]> {
    let names: string[];
    try {
        names = await listModels(config);
    } catch {
        return [];
    }
    const builtNames = modelsOfProfiles(config, host)
        .filter((model) => model.ollamaBase !== null)
        .map((model) => model.name);
    return names.filter((name) => !builtNames.includes(name.replace(/:latest$/, ""))).sort();
}

export function foundLanguages(projectsDir: string, host: HostInfo): FoundLanguage[] {
    const found: FoundLanguage[] = [];
    for (const [language, filePath] of findLanguages(projectsDir, host)) {
        const file = pathFor(host).relative(projectsDir, filePath).replaceAll("\\", "/");
        found.push({ language, file });
    }
    return found.sort((first, second) => first.language.localeCompare(second.language));
}

// Reads the config file itself, without the file that LOCAL_LLM_CONFIG_OVERRIDE names: the page
// changes the config file.
export async function readSettings(host: HostInfo): Promise<UiSettings> {
    const configFile = readConfigFile(host);
    const config = parseConfig(configFile.value, configFile.filePath, host);
    return {
        filePath: configFile.filePath,
        os: host.os,
        config,
        models: await modelsToChoose(config, host),
        rules: readRules(host, config.rulesFile),
        foundLanguages: foundLanguages(config.projectsDir, host),
    };
}

function fieldOf(error: HarnessError): string | null {
    if (error instanceof ConfigFieldError || error instanceof PathFieldError) {
        return error.field;
    }
    return null;
}

export function saveSettings(host: HostInfo, changes: ConfigChange[], runner: CommandRunner): SaveAnswer {
    const result = changeConfig(host, changes, runner);
    if (!result.saved) {
        return { saved: false, errors: result.errors.map((error) => ({ field: fieldOf(error), what: error.what, fix: error.fix })) };
    }
    return {
        saved: true,
        warnings: result.warnings.map((warning) => ({ what: warning.what, fix: warning.fix })),
        needsUp: result.needsUp,
    };
}
