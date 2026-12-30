import fs from "node:fs";
import { useProfile, type HarnessConfig } from "./config.ts";
import { hasTestCommands } from "./docker.ts";
import { dataDir, pathFor, type HostInfo } from "./host.ts";

// The settings that need up. The others apply from the next start of OpenCode. languages and packages
// do too, but the build then takes minutes in which an editor shows nothing.
function settingsForUp(config: HarnessConfig): unknown {
    const { keepAliveMinutes: _keepAliveMinutes, reasoningEffort: _reasoningEffort, ...model } = config.model;
    // Ollama's model for the review is built by up. undefined leaves the field out, as in the file of
    // an up from before this setting.
    const reviewBase = config.model.serverKind === "ollama" ? config.harness.review.model : null;
    const reviewModel = reviewBase ?? undefined;
    if (!hasTestCommands(config)) {
        return { model, reviewModel, tunnel: config.tunnel, languages: config.languages, packages: config.packages };
    }
    // The test runner sees the projects folder.
    return {
        model,
        reviewModel,
        tunnel: config.tunnel,
        testCommands: config.testCommands,
        projectsDir: config.projectsDir,
        languages: config.languages,
        packages: config.packages,
        timeZone: config.timeZone,
        memoryGigabytes: config.harness.memoryGigabytes,
        testMinutes: config.harness.testMinutes,
    };
}

// Both are the config as the file holds it, so before the profile that it chooses.
export function needsUp(before: HarnessConfig, after: HarnessConfig, host: HostInfo): boolean {
    const settingsBefore = settingsForUp(useProfile(before, before.profile, host));
    const settingsAfter = settingsForUp(useProfile(after, after.profile, host));
    return !Bun.deepEquals(settingsBefore, settingsAfter);
}

function lastUpFilePath(host: HostInfo): string {
    return pathFor(host).join(dataDir(host), "run", "last-up.json");
}

// up calls this at its end, so the ui command can tell when the config changed since then.
export function saveLastUpSettings(host: HostInfo, config: HarnessConfig): void {
    fs.writeFileSync(lastUpFilePath(host), `${JSON.stringify(settingsForUp(config), null, 4)}\n`);
}

// True when the containers still use other settings than the config holds. False when up did not
// save its settings: an older version of this tool did not.
export function changedSinceLastUp(host: HostInfo, config: HarnessConfig): boolean {
    let text: string;
    try {
        text = fs.readFileSync(lastUpFilePath(host), "utf8");
    } catch {
        return false;
    }
    // Written and read as JSON, so both sides leave out the same undefined fields.
    return text !== `${JSON.stringify(settingsForUp(config), null, 4)}\n`;
}
