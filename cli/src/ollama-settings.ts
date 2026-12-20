// Ollama settings that make the context take less of the GPU's memory. They belong to the
// model server, which other programs use too, so setup only sets them after the user agrees.
import type { HostInfo } from "./host.ts";
import type { CommandRunner } from "./process-runner.ts";

export interface OllamaSetting {
    name: string;
    value: string;
}

// Flash attention computes the same result with less memory. A q8_0 cache holds the context
// in half the memory of the default f16, with a quality loss that is hard to measure.
export const MEMORY_SAVING_SETTINGS: OllamaSetting[] = [
    { name: "OLLAMA_FLASH_ATTENTION", value: "1" },
    { name: "OLLAMA_KV_CACHE_TYPE", value: "q8_0" },
];

// Where Ollama reads its settings from. Only the Windows user environment can be set safely
// from here; on Linux and macOS the user gets the commands.
export type OllamaSettingsPlace =
    | { kind: "windows"; regCommand: string; setxCommand: string }
    | { kind: "manual"; instructions: string };

function linuxInstructions(): string {
    const lines = MEMORY_SAVING_SETTINGS.map((setting) => `Environment="${setting.name}=${setting.value}"`);
    return (
        "run `sudo systemctl edit ollama`, add under [Service] the lines " +
        lines.join(" and ") +
        ", then `sudo systemctl restart ollama`"
    );
}

function macInstructions(): string {
    const commands = MEMORY_SAVING_SETTINGS.map((setting) => `launchctl setenv ${setting.name} ${setting.value}`);
    return `run ${commands.join(" and ")}, then quit Ollama and start it again`;
}

// Under WSL, Ollama runs on Windows unless an Ollama process runs in WSL itself.
export function ollamaSettingsPlace(host: HostInfo, runner: CommandRunner): OllamaSettingsPlace {
    if (host.os === "win32") {
        return { kind: "windows", regCommand: "reg", setxCommand: "setx" };
    }
    if (host.os === "darwin") {
        return { kind: "manual", instructions: macInstructions() };
    }
    const insideWsl = host.env.WSL_DISTRO_NAME !== undefined;
    if (insideWsl) {
        const ollamaRunsInWsl = runner("pgrep", ["-x", "ollama"]).status === 0;
        if (!ollamaRunsInWsl) {
            return { kind: "windows", regCommand: "reg.exe", setxCommand: "setx.exe" };
        }
    }
    return { kind: "manual", instructions: linuxInstructions() };
}

// `reg query HKCU\Environment /v NAME` prints a line such as "    NAME    REG_SZ    value".
export function parseRegQuery(output: string, name: string): string | null {
    for (const line of output.split(/\r?\n/)) {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 3 && parts[0] === name && parts[1]?.startsWith("REG_")) {
            return parts.slice(2).join(" ");
        }
    }
    return null;
}

export function readWindowsUserSetting(regCommand: string, name: string, runner: CommandRunner): string | null {
    const result = runner(regCommand, ["query", "HKCU\\Environment", "/v", name]);
    if (result.status !== 0) {
        return null;
    }
    return parseRegQuery(result.stdout, name);
}

export function missingSettings(currentValues: Map<string, string | null>): OllamaSetting[] {
    const missing: OllamaSetting[] = [];
    for (const setting of MEMORY_SAVING_SETTINGS) {
        if (currentValues.get(setting.name) !== setting.value) {
            missing.push(setting);
        }
    }
    return missing;
}

// Returns the problem, or null when it worked.
export function writeWindowsUserSetting(setxCommand: string, setting: OllamaSetting, runner: CommandRunner): string | null {
    const result = runner(setxCommand, [setting.name, setting.value]);
    if (result.status !== 0) {
        return `${setxCommand} ${setting.name} ${setting.value} failed: ${(result.stderr || result.stdout).trim()}`;
    }
    return null;
}
