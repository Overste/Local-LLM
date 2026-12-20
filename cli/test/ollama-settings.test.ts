import { expect, test } from "bun:test";
import {
    missingSettings,
    ollamaSettingsPlace,
    parseRegQuery,
    readWindowsUserSetting,
    writeWindowsUserSetting,
} from "../src/ollama-settings.ts";
import type { CommandResult } from "../src/process-runner.ts";
import { linuxHost, windowsHost } from "./hosts.ts";

function runnerAnswering(status: number, stdout = ""): (command: string, args: string[]) => CommandResult {
    return () => ({ status, stdout, stderr: "" });
}

test("ollamaSettingsPlace uses reg and setx on Windows", () => {
    expect(ollamaSettingsPlace(windowsHost, runnerAnswering(1))).toEqual({
        kind: "windows",
        regCommand: "reg",
        setxCommand: "setx",
    });
});

test("ollamaSettingsPlace uses reg.exe and setx.exe in WSL when Ollama runs on Windows", () => {
    const wslHost = { ...linuxHost, env: { ...linuxHost.env, WSL_DISTRO_NAME: "Ubuntu" } };
    expect(ollamaSettingsPlace(wslHost, runnerAnswering(1)).kind).toBe("windows");
    // pgrep finds an Ollama inside WSL: its settings are in systemd.
    expect(ollamaSettingsPlace(wslHost, runnerAnswering(0)).kind).toBe("manual");
});

test("ollamaSettingsPlace gives systemd instructions on plain Linux", () => {
    const place = ollamaSettingsPlace(linuxHost, runnerAnswering(1));
    expect(place.kind).toBe("manual");
    if (place.kind === "manual") {
        expect(place.instructions).toContain('Environment="OLLAMA_KV_CACHE_TYPE=q8_0"');
    }
});

test("parseRegQuery reads the value", () => {
    const output = "\r\nHKEY_CURRENT_USER\\Environment\r\n    OLLAMA_KV_CACHE_TYPE    REG_SZ    q8_0\r\n\r\n";
    expect(parseRegQuery(output, "OLLAMA_KV_CACHE_TYPE")).toBe("q8_0");
    expect(parseRegQuery(output, "OLLAMA_FLASH_ATTENTION")).toBeNull();
});

test("readWindowsUserSetting returns null when the value does not exist", () => {
    expect(readWindowsUserSetting("reg", "OLLAMA_FLASH_ATTENTION", runnerAnswering(1))).toBeNull();
});

test("missingSettings lists the settings without the wanted value", () => {
    const current = new Map<string, string | null>([
        ["OLLAMA_FLASH_ATTENTION", "1"],
        ["OLLAMA_KV_CACHE_TYPE", "f16"],
    ]);
    expect(missingSettings(current)).toEqual([{ name: "OLLAMA_KV_CACHE_TYPE", value: "q8_0" }]);
});

test("writeWindowsUserSetting calls setx with name and value", () => {
    const calls: string[] = [];
    const runner = (command: string, args: string[]): CommandResult => {
        calls.push([command, ...args].join(" "));
        return { status: 0, stdout: "SUCCESS", stderr: "" };
    };
    expect(writeWindowsUserSetting("setx.exe", { name: "OLLAMA_FLASH_ATTENTION", value: "1" }, runner)).toBeNull();
    expect(calls).toEqual(["setx.exe OLLAMA_FLASH_ATTENTION 1"]);
});
