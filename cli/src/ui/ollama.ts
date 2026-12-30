// The settings of Ollama itself, for the page to show. Local-LLM does not make the Ollama server and other
// programs may use it too, so this only reads them.
import { loadConfig } from "../config.ts";
import type { HostInfo } from "../host.ts";
import { ollamaSettingsPlace, readContainerSettings, readWindowsUserSetting } from "../ollama-settings.ts";
import type { CommandRunner } from "../process-runner.ts";

const SHOWN_SETTINGS = ["OLLAMA_KV_CACHE_TYPE", "OLLAMA_FLASH_ATTENTION", "OLLAMA_NUM_PARALLEL", "OLLAMA_MAX_LOADED_MODELS"];

export interface UiOllama {
    // Where Ollama reads its settings. "unknown" for a place that Local-LLM cannot read, such as a
    // service of Linux, and "elsewhere" for Ollama on another computer.
    place: "container" | "windows" | "unknown" | "elsewhere";
    containerName: string | null;
    // The value of each shown setting, or null when it is not set. Empty when they cannot be read.
    values: Record<string, string | null>;
}

// Null when the model runs on another server than Ollama.
export function readOllama(host: HostInfo, runner: CommandRunner): UiOllama | null {
    const config = loadConfig(host);
    if (config.model.serverKind !== "ollama") {
        return null;
    }
    if (config.tunnel !== null) {
        return { place: "elsewhere", containerName: null, values: {} };
    }

    const place = ollamaSettingsPlace(host, config.model.port, runner);
    const values: Record<string, string | null> = {};
    if (place.kind === "container") {
        const containerValues = readContainerSettings(place.containerName, runner);
        // A container always has some variables, such as PATH. Without any, Docker did not answer.
        if (containerValues.size === 0) {
            return { place: "unknown", containerName: null, values: {} };
        }
        for (const name of SHOWN_SETTINGS) {
            values[name] = containerValues.get(name) ?? null;
        }
        return { place: "container", containerName: place.containerName, values };
    }
    if (place.kind === "windows") {
        for (const name of SHOWN_SETTINGS) {
            values[name] = readWindowsUserSetting(place.regCommand, name, runner);
        }
        return { place: "windows", containerName: null, values };
    }
    return { place: "unknown", containerName: null, values: {} };
}
