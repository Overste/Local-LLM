import fs from "node:fs";
import { changeConfig } from "../commands/config-set.ts";
import { parseConfig, readConfigFile } from "../config.ts";
import { configDir, pathFor, type HostInfo } from "../host.ts";
import { HarnessError } from "../output.ts";
import type { CommandRunner } from "../process-runner.ts";

export interface UiRules {
    // Where the rules are, or where the page puts them when there are none yet.
    filePath: string;
    // Null when the file in the config cannot be read.
    text: string | null;
}

function newRulesFilePath(host: HostInfo): string {
    return pathFor(host).join(configDir(host), "coding-rules.md");
}

export function readRules(host: HostInfo, rulesFile: string | null): UiRules {
    if (rulesFile === null) {
        return { filePath: newRulesFilePath(host), text: "" };
    }
    try {
        return { filePath: rulesFile, text: fs.readFileSync(rulesFile, "utf8") };
    } catch {
        return { filePath: rulesFile, text: null };
    }
}

function createRulesFile(host: HostInfo, text: string, runner: CommandRunner): void {
    const filePath = newRulesFilePath(host);
    try {
        // wx: never replaces a file that is there already.
        fs.writeFileSync(filePath, text, { flag: "wx" });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
            throw new HarnessError(`${filePath} exists already`, "fill in that path as the file with your rules, or remove the file");
        }
        throw error;
    }
    const result = changeConfig(host, [{ field: "rulesFile", value: filePath }], runner);
    if (!result.saved) {
        fs.rmSync(filePath);
        throw result.errors[0];
    }
}

// previousText is what the page showed before the user changed it.
export function saveRules(host: HostInfo, text: string, previousText: string, runner: CommandRunner): void {
    const configFile = readConfigFile(host);
    const { rulesFile } = parseConfig(configFile.value, configFile.filePath, host);
    const current = readRules(host, rulesFile);
    if (current.text === null) {
        throw new HarnessError(`could not read ${current.filePath}`, "choose another file with your rules");
    }
    if (current.text !== previousText) {
        throw new HarnessError(`${current.filePath} changed since you opened this page`, "copy your text, and load the page again");
    }
    if (rulesFile === null) {
        createRulesFile(host, text, runner);
        return;
    }
    // A browser gives each line end as \n.
    const usesWindowsLineEnds = current.text.includes("\r\n");
    fs.writeFileSync(rulesFile, usesWindowsLineEnds ? text.replace(/\r?\n/g, "\r\n") : text);
}
