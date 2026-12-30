import fs from "node:fs";
import os from "node:os";
import { parseArgs } from "node:util";
import {
    configFilePath,
    DEFAULT_HARNESS_SETTINGS,
    MINIMUM_CONTEXT_TOKENS,
    SSH_HOST_PATTERN,
    loadOwnConfig,
    saveConfig,
    type HarnessConfig,
    type HarnessSettings,
    type ModelServerKind,
    type ModelSettings,
    type SamplingSettings,
    type TunnelSettings,
} from "../config.ts";
import {
    DEFAULT_CONTEXT_TOKENS,
    DEFAULT_KEEP_ALIVE_MINUTES,
    DEFAULT_OLLAMA_PORT,
    DEFAULT_OPENAI_COMPATIBLE_PORT,
    TOOL_NAME,
} from "../constants.ts";
import { detectDockerRuntime } from "../docker.ts";
import { editorSnippets } from "../editors.ts";
import { pathFor, type HostInfo } from "../host.ts";
import { endpointAnswers, listModels, modelServerUrl, unreachableEndpointError } from "../model-server.ts";
import { validateProjectsDir } from "../network-drive.ts";
import { HarnessError, info } from "../output.ts";
import { runsFromSource, toolPathsForRulesFile } from "../prepare.ts";
import { suggestedProjectsDir, type ProjectsDirContext } from "../projects-dir.ts";
import { runCommand, type CommandRunner } from "../process-runner.ts";
import { ask, confirm } from "../prompt.ts";
import { runNewProject } from "./new-project.ts";
import { runtimeOtherNote, runUp } from "./up.ts";
import { runVerify } from "./verify.ts";
import { cpuPercent, largestContextOnGpu, SMALLEST_CHECKED_CONTEXT_TOKENS } from "../gpu-fit.ts";
import {
    containerInstructions,
    MEMORY_SAVING_SETTINGS,
    missingSettings,
    readContainerSettings,
    ollamaSettingsPlace,
    readWindowsUserSetting,
    writeWindowsUserSetting,
} from "../ollama-settings.ts";
import { bareRepositorySettingIsMissing, setBareRepositorySetting } from "../git-settings.ts";
import { nvidiaMemoryGigabytes } from "../gpu-memory.ts";
import { missingPrograms } from "../missing-programs.ts";
import { describeCatalogModel, MODEL_CATALOG, suggestedModel } from "../model-catalog.ts";
import { downloadOllamaModel, isCloudModelName, type DownloadProgress } from "../model-download.ts";
import { detectModelServer, detectOllamaBase, sameModelName, type DetectedServer } from "../setup-detect.ts";

const SSH_CHECK_TIMEOUT_MS = 30000;
const BYTES_PER_GIGABYTE = 1_000_000_000;

export type Checked<T> = { ok: true; value: T } | { ok: false; problem: string };

export interface SetupOptions {
    // True: setup takes the answer it found or suggests for each question and asks nothing.
    acceptDefaults: boolean;
    // The answers to suggest instead of what setup finds itself. Null when the user named none.
    projectsDir: string | null;
    modelName: string | null;
}

// Null when the user typed the options in a wrong way.
export function parseSetupOptions(args: string[]): SetupOptions | null {
    try {
        const { values } = parseArgs({
            args,
            options: {
                yes: { type: "boolean", default: false },
                "projects-dir": { type: "string" },
                model: { type: "string" },
            },
        });
        return {
            acceptDefaults: values.yes,
            projectsDir: values["projects-dir"] ?? null,
            modelName: values.model ?? null,
        };
    } catch {
        return null;
    }
}

export function expandHome(input: string, host: HostInfo): string {
    if (input === "~") {
        return host.homeDir;
    }
    if (input.startsWith("~/") || input.startsWith("~\\")) {
        return pathFor(host).join(host.homeDir, input.slice(2));
    }
    return input;
}

export function isValidSshHost(value: string): boolean {
    return SSH_HOST_PATTERN.test(value);
}

export function parsePort(value: string): number | null {
    if (!/^\d+$/.test(value)) {
        return null;
    }
    const port = Number.parseInt(value, 10);
    if (port < 1 || port > 65535) {
        return null;
    }
    return port;
}

export function parseContextTokens(value: string): number | null {
    if (!/^\d+$/.test(value)) {
        return null;
    }
    const tokens = Number.parseInt(value, 10);
    if (tokens < MINIMUM_CONTEXT_TOKENS) {
        return null;
    }
    return tokens;
}

// Qwen's values for precise coding with Qwen3.6, from its model card. Ollama's qwen3.6 has
// temperature 1, Qwen's value for general use. Other models keep their own values.
export function recommendedSampling(baseModel: string): SamplingSettings {
    if (baseModel.toLowerCase().startsWith("qwen3.6")) {
        return { temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0 };
    }
    return {};
}

export function tunnelKeyPath(host: HostInfo): string {
    return pathFor(host).join(host.homeDir, ".ssh", `${TOOL_NAME}-tunnel`);
}

export function authorizedKeysLine(publicKey: string, port: number): string {
    return `restrict,port-forwarding,permitopen="127.0.0.1:${port}",command="/bin/false" ${publicKey.trim()}`;
}

function print(text: string): void {
    process.stderr.write(`${text}\n`);
}

function withoutDefaultsFix(): string {
    return `run ${TOOL_NAME} setup without --yes and answer the question yourself`;
}

function takeDefault<T>(question: string, defaultAnswer: string | undefined, check: (answer: string) => Checked<T>): T {
    if (defaultAnswer === undefined) {
        throw new HarnessError(`setup found no answer to "${question}"`, withoutDefaultsFix());
    }
    const result = check(defaultAnswer);
    if (!result.ok) {
        throw new HarnessError(`the answer setup found to "${question}" does not work: ${result.problem}`, withoutDefaultsFix());
    }
    let shownAnswer = defaultAnswer;
    if (shownAnswer === "") {
        shownAnswer = "(none)";
    }
    info(`${question}: ${shownAnswer}`);
    return result.value;
}

// Asks until the check accepts the answer. A default that fails the check is not offered again: with closed input it would loop forever.
async function askUntilValid<T>(
    question: string,
    defaultAnswer: string | undefined,
    check: (answer: string) => Checked<T>,
    options: SetupOptions,
): Promise<T> {
    if (options.acceptDefaults) {
        return takeDefault(question, defaultAnswer, check);
    }
    let currentDefault = defaultAnswer;
    for (;;) {
        const answer = await ask(question, currentDefault);
        const result = check(answer);
        if (result.ok) {
            return result.value;
        }
        process.stderr.write(`${result.problem}\n`);
        if (answer === currentDefault) {
            currentDefault = undefined;
        }
    }
}

// The rules file is not known yet; askRulesFile checks it against the projects folder later.
function contextWithoutRulesFile(host: HostInfo): ProjectsDirContext {
    return { host, toolPaths: toolPathsForRulesFile(host, null) };
}

export function defaultProjectsDir(host: HostInfo): string {
    return suggestedProjectsDir(contextWithoutRulesFile(host), null);
}

export function checkProjectsDirAnswer(answer: string, host: HostInfo, runner: CommandRunner): Checked<string> {
    const projectsDir = expandHome(answer, host);
    if (!pathFor(host).isAbsolute(projectsDir)) {
        return { ok: false, problem: `${projectsDir} is not an absolute path` };
    }
    try {
        return { ok: true, value: validateProjectsDir(projectsDir, contextWithoutRulesFile(host), runner) };
    } catch (error) {
        if (error instanceof HarnessError) {
            return { ok: false, problem: `${error.what}\n  fix: ${error.fix ?? "choose another folder"}` };
        }
        throw error;
    }
}

async function askProjectsDir(host: HostInfo, options: SetupOptions): Promise<string> {
    return askUntilValid(
        "Projects folder (the only folder OpenCode can change)",
        options.projectsDir ?? defaultProjectsDir(host),
        (answer) => checkProjectsDirAnswer(answer, host, runCommand),
        options,
    );
}

async function askTunnel(host: HostInfo, options: SetupOptions): Promise<TunnelSettings | null> {
    const location = await askUntilValid("Where does the model server run? (here/ssh)", "here", (answer) => {
        if (answer === "here" || answer === "ssh") {
            return { ok: true, value: answer };
        }
        return { ok: false, problem: `answer "here" or "ssh", not "${answer}"` };
    }, options);
    if (location === "here") {
        return null;
    }

    const sshHost = await askUntilValid("SSH address of the model server (for example ann@gpu-pc)", undefined, (answer) => {
        if (isValidSshHost(answer)) {
            return { ok: true, value: answer };
        }
        return { ok: false, problem: `"${answer}" is not a valid SSH address` };
    }, options);
    return { sshHost, sshKey: tunnelKeyPath(host), useAgent: false };
}

async function askModel(
    host: HostInfo,
    tunnel: TunnelSettings | null,
    detectedServer: DetectedServer | null,
    configPath: string,
    projectsDir: string,
    options: SetupOptions,
): Promise<ModelSettings> {
    // A server found on this machine says nothing about one behind a tunnel.
    let localServer: DetectedServer | null = null;
    if (tunnel === null) {
        localServer = detectedServer;
    }

    let defaultServerKind: ModelServerKind = "ollama";
    if (localServer !== null) {
        defaultServerKind = localServer.serverKind;
    }
    const serverKind = await askUntilValid<ModelServerKind>(
        "Model server (ollama/openai-compatible)",
        defaultServerKind,
        (answer) => {
            if (answer === "ollama" || answer === "openai-compatible") {
                return { ok: true, value: answer };
            }
            return { ok: false, problem: `answer "ollama" or "openai-compatible", not "${answer}"` };
        },
        options,
    );

    let defaultPort = DEFAULT_OPENAI_COMPATIBLE_PORT;
    if (serverKind === "ollama") {
        defaultPort = DEFAULT_OLLAMA_PORT;
    }
    if (localServer !== null && localServer.serverKind === serverKind) {
        defaultPort = localServer.port;
    }
    const port = await askUntilValid("Port of the model server", String(defaultPort), (answer) => {
        const parsedPort = parsePort(answer);
        if (parsedPort === null) {
            return { ok: false, problem: `"${answer}" is not a port from 1 to 65535` };
        }
        return { ok: true, value: parsedPort };
    }, options);

    const model: ModelSettings = {
        serverKind,
        port,
        name: "agent",
        contextTokens: DEFAULT_CONTEXT_TOKENS,
        ollamaBase: null,
        sampling: {},
        keepAliveMinutes: null,
        reasoningEffort: null,
        draftTokens: null,
    };

    // With a tunnel the port is only open after "up", so the models cannot be listed yet.
    let modelNames: string[] = [];
    if (tunnel === null) {
        const draftConfig: HarnessConfig = {
            projectsDir,
            model,
            tunnel: null,
            rulesFile: null,
            timeZone: "UTC",
            languages: [],
            testCommands: {},
            projectRules: {},
            protectedFiles: [],
            packages: [],
            profile: null,
            profiles: {},
            harness: DEFAULT_HARNESS_SETTINGS,
        };
        if (!(await endpointAnswers(draftConfig))) {
            throw unreachableEndpointError(draftConfig, configPath);
        }
        modelNames = await listModels(draftConfig);
        if (modelNames.length === 0) {
            info("the server has no models yet");
        } else {
            info(`models on the server: ${modelNames.join(", ")}`);
        }
    }

    const anyName = (answer: string): Checked<string> => ({ ok: true, value: answer });
    let defaultContextTokens = DEFAULT_CONTEXT_TOKENS;
    if (serverKind === "ollama") {
        let defaultBase: string | undefined;
        if (options.modelName !== null) {
            defaultBase = options.modelName;
        } else if (tunnel === null) {
            const choice = await detectOllamaBase(port, model.name);
            if (choice !== null) {
                defaultBase = choice.base;
                info(`suggested model: ${choice.base}, ${choice.reason}`);
                if (choice.contextTokens !== null) {
                    defaultContextTokens = choice.contextTokens;
                }
            } else {
                defaultBase = suggestModelToDownload();
            }
        }
        model.ollamaBase = await askUntilValid("Model to build the agent from", defaultBase, checkOllamaBase, options);
        if (tunnel === null) {
            await downloadMissingModel(port, model.ollamaBase, modelNames, options);
        }
        model.sampling = recommendedSampling(model.ollamaBase);
        model.keepAliveMinutes = DEFAULT_KEEP_ALIVE_MINUTES;
        if (Object.keys(model.sampling).length > 0) {
            info(`sampling for ${model.ollamaBase}: ${JSON.stringify(model.sampling)}, as its maker advises for coding`);
        }
        if (tunnel === null) {
            const gpuCheck = await contextThatFitsOnGpu(model, defaultContextTokens);
            defaultContextTokens = gpuCheck.contextTokens;
            if (gpuCheck.partOnCpu) {
                await offerOllamaMemorySettings(host, port, options);
            }
        }
    } else {
        // Only a server with a single model gives a safe default. The first of several is often
        // a small autocomplete or embedding model, so with several the user types a name.
        let defaultModelName: string | undefined;
        if (options.modelName !== null) {
            defaultModelName = options.modelName;
        } else if (modelNames.length === 1) {
            defaultModelName = modelNames[0];
        }
        model.name = await askUntilValid("Model name", defaultModelName, anyName, options);
    }

    model.contextTokens = await askUntilValid(
        "Context size in tokens",
        String(defaultContextTokens),
        (answer) => {
            const tokens = parseContextTokens(answer);
            if (tokens === null) {
                return { ok: false, problem: `"${answer}" is not a whole number of at least ${MINIMUM_CONTEXT_TOKENS}` };
            }
            return { ok: true, value: tokens };
        },
        options,
    );
    return model;
}

export function checkOllamaBase(name: string): Checked<string> {
    if (isCloudModelName(name)) {
        return { ok: false, problem: `${name} runs on ollama.com, so your code would leave this computer` };
    }
    return { ok: true, value: name };
}

// Shows the models that setup knows, and returns the name of the one that fits this computer best.
function suggestModelToDownload(): string {
    const gpuGigabytes = nvidiaMemoryGigabytes(runCommand);
    if (gpuGigabytes === null) {
        info("found no NVIDIA graphics card, so the smallest model is the suggestion");
    } else {
        info(`found an NVIDIA graphics card with ${gpuGigabytes} GB of memory`);
    }
    info("models that setup can download; any other name from https://ollama.com/library works too:");
    for (const model of MODEL_CATALOG) {
        print(`      ${describeCatalogModel(model)}`);
    }
    return suggestedModel(gpuGigabytes).name;
}

function progressText(progress: DownloadProgress): string {
    if (progress.totalBytes === 0) {
        return progress.status;
    }
    const percent = Math.floor((100 * progress.completedBytes) / progress.totalBytes);
    const completedGigabytes = (progress.completedBytes / BYTES_PER_GIGABYTE).toFixed(1);
    const totalGigabytes = (progress.totalBytes / BYTES_PER_GIGABYTE).toFixed(1);
    return `${percent}% (${completedGigabytes} of ${totalGigabytes} GB)`;
}

// In a terminal one line that changes. Elsewhere a line for each percent: the page of the ui command
// reads those.
function downloadReporter(): (progress: DownloadProgress) => void {
    const isTerminal = process.stderr.isTTY === true;
    let lastText = "";
    let lastPercent = -1;
    return (progress) => {
        const text = progressText(progress);
        if (isTerminal) {
            if (text !== lastText) {
                process.stderr.write(`\r\x1b[K      ${text}`);
                lastText = text;
            }
            return;
        }
        if (progress.totalBytes === 0) {
            return;
        }
        const percent = Math.floor((100 * progress.completedBytes) / progress.totalBytes);
        if (percent > lastPercent) {
            print(`      ${text}`);
            lastPercent = percent;
        }
    };
}

async function downloadMissingModel(port: number, name: string, modelNames: string[], options: SetupOptions): Promise<void> {
    if (modelNames.some((modelName) => sameModelName(modelName, name))) {
        return;
    }
    let sizeText = "";
    const catalogModel = MODEL_CATALOG.find((model) => model.name === name);
    if (catalogModel !== undefined) {
        sizeText = ` (${catalogModel.downloadGigabytes} GB)`;
    }
    if (!(await confirmUnlessAccepted(`${name} is not on the server yet. Download it now${sizeText}?`, options))) {
        throw new HarnessError(`the model ${name} is not on the server`, `run: ollama pull ${name}, then ${TOOL_NAME} setup again`);
    }

    info(`downloading ${name}; when you stop it with Ctrl+C, the next try goes on from there`);
    try {
        await downloadOllamaModel(`http://127.0.0.1:${port}`, name, downloadReporter());
    } finally {
        if (process.stderr.isTTY === true) {
            process.stderr.write("\n");
        }
    }
    info(`downloaded ${name}`);
}

interface GpuCheck {
    contextTokens: number;
    // True when the model with the start value did not fit, so part of it would run on the CPU.
    partOnCpu: boolean;
}

// Offers the largest context with which the model stays in the GPU's memory, so no part runs on the CPU.
async function contextThatFitsOnGpu(model: ModelSettings, startTokens: number): Promise<GpuCheck> {
    const base = model.ollamaBase;
    if (base === null) {
        return { contextTokens: startTokens, partOnCpu: false };
    }
    const serverUrl = modelServerUrl({ projectsDir: "", model, tunnel: null, rulesFile: null, timeZone: "UTC", languages: [], testCommands: {}, projectRules: {}, protectedFiles: [], packages: [], profile: null, profiles: {}, harness: DEFAULT_HARNESS_SETTINGS });
    const fit = await largestContextOnGpu(serverUrl, base, model.sampling, startTokens, info);
    if (fit.kind === "fits") {
        if (fit.contextTokens < startTokens) {
            info(`suggested context: ${fit.contextTokens} tokens, the largest that fits in the GPU's memory`);
            return { contextTokens: fit.contextTokens, partOnCpu: true };
        }
        info(`${base} with ${startTokens} tokens of context fits in the GPU's memory`);
        return { contextTokens: fit.contextTokens, partOnCpu: false };
    }
    if (fit.kind === "too-large") {
        info(
            `${base} does not fit in the GPU's memory, even with ${SMALLEST_CHECKED_CONTEXT_TOKENS} tokens of context: ` +
                `${cpuPercent(fit.use)}% runs on the CPU, which makes it several times slower. A smaller base model is faster`,
        );
        return { contextTokens: startTokens, partOnCpu: true };
    }
    if (fit.kind === "no-gpu") {
        info(`Ollama runs ${base} on the CPU only, so the context size does not depend on a GPU`);
        return { contextTokens: startTokens, partOnCpu: false };
    }
    info(`could not check whether ${base} fits in the GPU's memory: ${fit.problem}`);
    return { contextTokens: startTokens, partOnCpu: false };
}

async function confirmUnlessAccepted(question: string, options: SetupOptions): Promise<boolean> {
    if (options.acceptDefaults) {
        info(`${question} yes`);
        return true;
    }
    return confirm(question);
}

// Ollama only reads these settings when it starts, so the user restarts it afterwards.
async function offerOllamaMemorySettings(host: HostInfo, port: number, options: SetupOptions): Promise<void> {
    const place = ollamaSettingsPlace(host, port, runCommand);
    if (place.kind === "manual") {
        info(`to make the context take less memory, set Ollama's memory settings: ${place.instructions}`);
        return;
    }
    if (place.kind === "container") {
        const missingInContainer = missingSettings(readContainerSettings(place.containerName, runCommand));
        if (missingInContainer.length === 0) {
            info(`Ollama's memory settings are already set in the container ${place.containerName}`);
            return;
        }
        info(`to make the context take less memory: ${containerInstructions(place.containerName, missingInContainer)}`);
        return;
    }

    const currentValues = new Map<string, string | null>();
    for (const setting of MEMORY_SAVING_SETTINGS) {
        currentValues.set(setting.name, readWindowsUserSetting(place.regCommand, setting.name, runCommand));
    }
    const missing = missingSettings(currentValues);
    if (missing.length === 0) {
        info("Ollama's memory settings are already set on Windows; if Ollama started before they were set, restart it");
        return;
    }

    const settingsText = missing.map((setting) => `${setting.name}=${setting.value}`).join(" and ");
    const question = `Set ${settingsText} for Ollama on Windows? They make the context take less of the GPU's memory`;
    if (!(await confirmUnlessAccepted(question, options))) {
        return;
    }
    for (const setting of missing) {
        const problem = writeWindowsUserSetting(place.setxCommand, setting, runCommand);
        if (problem !== null) {
            info(`could not set ${setting.name}: ${problem}`);
            return;
        }
    }
    info(
        "set; quit Ollama in the Windows system tray and start it again, so it reads them. " +
            `Then run ${TOOL_NAME} setup again: it checks once more whether the model fits`,
    );
}

// An existing config is kept, but its context is checked: a model that spills to the CPU is
// several times slower, and the context is the part setup can change.
async function checkContextOfConfig(host: HostInfo, config: HarnessConfig, options: SetupOptions): Promise<HarnessConfig> {
    if (config.model.serverKind !== "ollama" || config.tunnel !== null || config.model.ollamaBase === null) {
        return config;
    }
    if (!(await endpointAnswers(config))) {
        return config;
    }
    const currentTokens = config.model.contextTokens;
    const gpuCheck = await contextThatFitsOnGpu(config.model, currentTokens);
    if (gpuCheck.contextTokens < currentTokens) {
        const question = `Lower the context from ${currentTokens} to ${gpuCheck.contextTokens} tokens, so the model fits in the GPU's memory?`;
        if (await confirmUnlessAccepted(question, options)) {
            config.model.contextTokens = gpuCheck.contextTokens;
            info(`saved the settings in ${saveConfig(host, config)}`);
        }
    }
    if (gpuCheck.partOnCpu) {
        await offerOllamaMemorySettings(host, config.model.port, options);
    }
    return config;
}

export function checkRulesFile(
    input: string,
    projectsDir: string,
    host: HostInfo,
    runner: CommandRunner,
): Checked<string | null> {
    if (input === "") {
        return { ok: true, value: null };
    }
    const rulesFile = expandHome(input, host);
    if (!pathFor(host).isAbsolute(rulesFile)) {
        return { ok: false, problem: `${rulesFile} is not an absolute path` };
    }
    if (!fs.existsSync(rulesFile)) {
        return { ok: false, problem: `${rulesFile} does not exist` };
    }
    // The agent must not be able to change its own rules, so the file cannot sit in the projects folder.
    try {
        validateProjectsDir(projectsDir, { host, toolPaths: toolPathsForRulesFile(host, rulesFile) }, runner);
    } catch (error) {
        if (error instanceof HarnessError) {
            return { ok: false, problem: `${rulesFile} cannot be the rules file: ${error.what}` };
        }
        throw error;
    }
    return { ok: true, value: rulesFile };
}

async function askRulesFile(host: HostInfo, projectsDir: string, options: SetupOptions): Promise<string | null> {
    return askUntilValid<string | null>(
        "Path to a markdown file with your coding rules, or Enter to skip",
        "",
        (input) => checkRulesFile(input, projectsDir, host, runCommand),
        options,
    );
}

type KeptSettings = Pick<HarnessConfig, "languages" | "packages" | "profile" | "profiles" | "testCommands" | "projectRules" | "protectedFiles" | "harness">;

// Setup asks nothing about these settings, so a new config keeps the ones the old
// config named.
function settingsOfExistingConfig(host: HostInfo): KeptSettings {
    try {
        const existing = loadOwnConfig(host);
        return {
            languages: existing.languages,
            packages: existing.packages,
            profile: existing.profile,
            profiles: existing.profiles,
            testCommands: existing.testCommands,
            projectRules: existing.projectRules,
            protectedFiles: existing.protectedFiles,
            harness: existing.harness,
        };
    } catch {
        return { languages: [], testCommands: {}, projectRules: {}, protectedFiles: [], packages: [], profile: null, profiles: {}, harness: DEFAULT_HARNESS_SETTINGS };
    }
}

// Only a list: detectDockerRuntime stops setup when Docker is missing, and setup can go on without the others.
async function showMissingPrograms(host: HostInfo): Promise<void> {
    const modelServerAnswers = (await detectModelServer()) !== null;
    const missing = missingPrograms(host, modelServerAnswers, runCommand);
    if (missing.length === 0) {
        return;
    }
    info("not found on this computer:");
    for (const program of missing) {
        print(`      ${program.name}`);
        print(`        install: ${program.install}`);
    }
}

// It is a setting of all git repositories of the user, so --yes does not change it.
async function offerGitSetting(options: SetupOptions): Promise<void> {
    if (!bareRepositorySettingIsMissing(runCommand)) {
        return;
    }
    if (options.acceptDefaults) {
        info("to stop git from running programs that a folder in a project names, run: git config --global safe.bareRepository explicit");
        return;
    }
    const question =
        "Set safe.bareRepository=explicit for git? A folder in a project can then not make git on this computer " +
        "run a program. Answer n when you work with bare repositories";
    if (!(await confirm(question))) {
        return;
    }
    const problem = setBareRepositorySetting(runCommand);
    if (problem !== null) {
        info(`could not set safe.bareRepository: ${problem}`);
    }
}

async function createConfig(host: HostInfo, options: SetupOptions): Promise<HarnessConfig> {
    const configPath = configFilePath(host);
    const detectedServer = await detectModelServer();
    if (detectedServer !== null) {
        info(`found a model server on this machine: ${detectedServer.serverKind} at port ${detectedServer.port}`);
    } else if (options.acceptDefaults) {
        throw new HarnessError(
            `no model server answers on this machine at port ${DEFAULT_OLLAMA_PORT} (Ollama) ` +
                `or ${DEFAULT_OPENAI_COMPATIBLE_PORT} (OpenAI-compatible)`,
            `start the model server, or run ${TOOL_NAME} setup without --yes to give its port or SSH address`,
        );
    }

    const projectsDir = await askProjectsDir(host, options);
    const tunnel = await askTunnel(host, options);
    const model = await askModel(host, tunnel, detectedServer, configPath, projectsDir, options);
    const rulesFile = await askRulesFile(host, projectsDir, options);
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

    const keptSettings = settingsOfExistingConfig(host);

    const config: HarnessConfig = { projectsDir, model, tunnel, rulesFile, timeZone, ...keptSettings };
    const savedPath = saveConfig(host, config);
    info(`saved the settings in ${savedPath}`);
    return config;
}

function checkTunnelLogin(tunnel: TunnelSettings): void {
    const result = runCommand(
        "ssh",
        ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", tunnel.sshHost, "true"],
        { timeoutMs: SSH_CHECK_TIMEOUT_MS },
    );
    if (result.status === 0) {
        return;
    }
    throw new HarnessError(
        `\`ssh ${tunnel.sshHost} true\` failed with status ${result.status}: ${result.stderr.trim()}`,
        `run: ssh-keygen -t ed25519 if you have no key, then ssh-copy-id ${tunnel.sshHost}. ` +
            "Windows has no ssh-copy-id; there, in PowerShell, run: " +
            `Get-Content $env:USERPROFILE\\.ssh\\id_ed25519.pub | ssh ${tunnel.sshHost} "mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys"`,
    );
}

async function createTunnelKey(host: HostInfo, config: HarnessConfig, tunnel: TunnelSettings, executablePath: string): Promise<void> {
    if (fs.existsSync(tunnel.sshKey)) {
        return;
    }

    const wantsKey = await confirm(`Create ${tunnel.sshKey}, a key only for the tunnel?`);
    if (!wantsKey) {
        throw new HarnessError(
            `the SSH key ${tunnel.sshKey} does not exist`,
            `set tunnel.sshKey in ${configFilePath(host)} to the key that logs in to ${tunnel.sshHost}`,
        );
    }

    fs.mkdirSync(pathFor(host).dirname(tunnel.sshKey), { recursive: true, mode: 0o700 });
    const comment = `${TOOL_NAME}-tunnel@${os.hostname()}`;
    const keygen = runCommand("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", comment, "-f", tunnel.sshKey]);
    if (keygen.status !== 0) {
        throw new HarnessError(`ssh-keygen failed with status ${keygen.status}: ${keygen.stderr.trim()}`);
    }

    const publicKey = fs.readFileSync(`${tunnel.sshKey}.pub`, "utf8");
    print(`Add this line to ~/.ssh/authorized_keys on ${tunnel.sshHost}:`);
    print(authorizedKeysLine(publicKey, config.model.port));

    const lineIsAdded = await confirm(`Is the line in ~/.ssh/authorized_keys on ${tunnel.sshHost}?`);
    if (!lineIsAdded) {
        throw new HarnessError(
            `the tunnel key is not on ${tunnel.sshHost} yet`,
            `add the line above to ~/.ssh/authorized_keys on ${tunnel.sshHost}, then run: ${executablePath} up`,
        );
    }
}

// To stdout, because it is what the user asked for. stderr holds the progress.
function printEditorSnippets(host: HostInfo, executablePath: string): void {
    const print = (text: string): void => {
        process.stdout.write(`${text}\n`);
    };
    if (runsFromSource()) {
        print(
            `Note: the command here is Bun, because ${TOOL_NAME} runs from source. In an editor, put the full path of ` +
                "src/main.ts before acp in args, or use the built executable.",
        );
    }
    for (const entry of editorSnippets(executablePath, host)) {
        print("");
        print(`== ${entry.editor} ==`);
        if (entry.settingsFile !== "") {
            print(`File: ${entry.settingsFile}`);
        }
        print(entry.snippet);
        print(entry.note);
    }
    print("");
}

export async function runSetup(host: HostInfo, options: SetupOptions): Promise<number> {
    const executablePath = process.execPath;

    const configPath = configFilePath(host);
    if (!fs.existsSync(configPath)) {
        await showMissingPrograms(host);
    } else if (options.projectsDir !== null || options.modelName !== null) {
        throw new HarnessError(
            `${configPath} exists already, and setup keeps its settings`,
            `change them with: ${TOOL_NAME} config set projectsDir <folder> model.ollamaBase <model>`,
        );
    }
    const runtime = detectDockerRuntime(host, runCommand);
    if (runtime.kind === "other") {
        info(runtimeOtherNote(runtime.operatingSystem));
    }

    await offerGitSetting(options);

    let config: HarnessConfig;
    if (fs.existsSync(configPath)) {
        info(`Using the settings in ${configPath}`);
        config = await checkContextOfConfig(host, loadOwnConfig(host), options);
    } else {
        config = await createConfig(host, options);
    }

    if (config.tunnel !== null) {
        checkTunnelLogin(config.tunnel);
        await createTunnelKey(host, config, config.tunnel, executablePath);
    }

    await runUp(host);
    const verifyStatus = await runVerify(host, { agentChecks: true });
    if (verifyStatus !== 0) {
        print(
            `Warning: verify failed; the FAIL lines above name the checks. Fix them, then run again: ${TOOL_NAME} verify. ` +
                "The editor config follows.",
        );
        printEditorSnippets(host, executablePath);
        return 1;
    }

    printEditorSnippets(host, executablePath);
    if (options.acceptDefaults) {
        return 0;
    }
    if (await confirm("Create a new project now?")) {
        return runNewProject(host, null);
    }
    return 0;
}
