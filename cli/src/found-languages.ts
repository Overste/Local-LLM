// Finds which extra languages the projects use, so the container gets them without a setting. Only
// "up" and "opencode" look for them. The other commands use what was found last, because an editor
// that starts OpenCode should not wait minutes for a new image.
import fs from "node:fs";
import type { Dirent } from "node:fs";
import { TOOL_NAME } from "./constants.ts";
import { composeFileArgs, runCompose, type ComposeContext } from "./docker.ts";
import { pathFor, type HostInfo } from "./host.ts";
import { extraPackages, LANGUAGE_NAMES, LANGUAGE_OF_PROJECT_FILE } from "./language-packs.ts";
import { HarnessError, info } from "./output.ts";
import type { CommandResult, CommandRunner } from "./process-runner.ts";

// A project lies in the projects folder or in a folder with other projects, and can hold its code in
// a folder of its own, such as shop/backend/go.mod.
const SEARCHED_LEVELS = 2;
const SKIPPED_FOLDER_NAMES = ["node_modules", "vendor"];

// A folder that cannot be read, or that is gone by now, must not stop the start of OpenCode.
function readFolder(folder: string): Dirent[] {
    try {
        return fs.readdirSync(folder, { withFileTypes: true });
    } catch {
        return [];
    }
}

// The languages of the projects, each with the file that shows it. Symbolic links are not followed.
export function findLanguages(projectsDir: string, host: HostInfo): Map<string, string> {
    const hostPath = pathFor(host);
    const fileOfLanguage = new Map<string, string>();

    const searchFolder = (folder: string, levelsBelow: number): void => {
        for (const entry of readFolder(folder)) {
            const entryPath = hostPath.join(folder, entry.name);
            const language = LANGUAGE_OF_PROJECT_FILE.get(entry.name);
            if (entry.isFile() && language !== undefined && !fileOfLanguage.has(language)) {
                fileOfLanguage.set(language, entryPath);
            }
            const isSkipped = entry.name.startsWith(".") || SKIPPED_FOLDER_NAMES.includes(entry.name);
            if (entry.isDirectory() && !isSkipped && levelsBelow > 0) {
                searchFolder(entryPath, levelsBelow - 1);
            }
        }
    };

    searchFolder(projectsDir, SEARCHED_LEVELS);
    return fileOfLanguage;
}

function foundLanguagesFilePath(host: HostInfo, runDir: string): string {
    return pathFor(host).join(runDir, "found-languages.json");
}

// Empty before the first search. A name that this version does not know is left out.
export function readFoundLanguages(host: HostInfo, runDir: string): string[] {
    let saved: unknown;
    try {
        saved = JSON.parse(fs.readFileSync(foundLanguagesFilePath(host, runDir), "utf8"));
    } catch {
        return [];
    }
    if (!Array.isArray(saved)) {
        return [];
    }
    return LANGUAGE_NAMES.filter((language) => saved.includes(language));
}

function saveFoundLanguages(context: ComposeContext): void {
    fs.writeFileSync(foundLanguagesFilePath(context.host, context.runDir), JSON.stringify(context.foundLanguages));
}

function packagesOf(context: ComposeContext): string {
    return extraPackages([...context.config.languages, ...context.foundLanguages], context.config.packages);
}

const SHOWN_BUILD_LINES = 30;

function runBuild(context: ComposeContext, sshConfigExists: boolean, runCommand: CommandRunner): CommandResult {
    const fileArgs = composeFileArgs(context, ["opencode"], sshConfigExists);
    return runCompose(context, [...fileArgs, "build", "opencode"], runCommand);
}

// The log of a build is long, and says at its end what went wrong.
function endOfBuildLog(result: CommandResult): string {
    return result.stderr.trim().split("\n").slice(-SHOWN_BUILD_LINES).join("\n");
}

// What apt-get prints, in the log of the build, for a package that Debian does not have, or no longer has.
const UNKNOWN_PACKAGE_PATTERN = /Unable to locate package (\S+)|Package '?([^\s']+)'? has no installation candidate/;

// Builds the image of the agent. "up" does it, because an editor that starts OpenCode does not show
// that it waits for a build, nor why one failed. Without a change this takes a second.
export function buildImage(context: ComposeContext, sshConfigExists: boolean, runCommand: CommandRunner): void {
    const result = runBuild(context, sshConfigExists, runCommand);
    if (result.status === 0) {
        return;
    }
    const unknownPackage = UNKNOWN_PACKAGE_PATTERN.exec(`${result.stdout}\n${result.stderr}`);
    if (unknownPackage !== null) {
        throw new HarnessError(
            `Debian has no package ${unknownPackage[1] ?? unknownPackage[2]}`,
            "correct its name in packages in the config, or remove it there; https://packages.debian.org/trixie/ has a search",
        );
    }
    throw new HarnessError(`could not build the container of the agent: ${endOfBuildLog(result)}`);
}

// Looks for the languages again, and builds the image when they changed. When that fails, such as
// without internet, OpenCode starts with the image it had, and the next start tries again.
export function updateFoundLanguages(context: ComposeContext, sshConfigExists: boolean, runCommand: CommandRunner): ComposeContext {
    const fileOfLanguage = findLanguages(context.projectsDir, context.host);
    const foundLanguages = [...fileOfLanguage.keys()].sort();
    if (Bun.deepEquals(foundLanguages, context.foundLanguages)) {
        return context;
    }

    const newContext: ComposeContext = { ...context, foundLanguages };
    if (packagesOf(newContext) === packagesOf(context)) {
        saveFoundLanguages(newContext);
        return newContext;
    }

    for (const [language, file] of fileOfLanguage) {
        if (!context.foundLanguages.includes(language) && !context.config.languages.includes(language)) {
            info(`found ${file}, so the container gets ${language}`);
        }
    }
    info("building the container for the languages of your projects; this takes a few minutes, once");
    const result = runBuild(newContext, sshConfigExists, runCommand);
    if (result.status !== 0) {
        process.stderr.write(
            `${TOOL_NAME}: could not build the container for these languages, so it stays as it was; the next start tries again: ${endOfBuildLog(result)}\n`,
        );
        return context;
    }
    saveFoundLanguages(newContext);
    return newContext;
}
