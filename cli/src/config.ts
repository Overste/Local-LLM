import fs from "node:fs";
import { CONFIG_OVERRIDE_VARIABLE, DEFAULT_CONTEXT_TOKENS, DEFAULT_OLLAMA_PORT, PROFILE_VARIABLE, TOOL_NAME } from "./constants.ts";
import { configDir, pathFor, type HostInfo } from "./host.ts";
import { isPackageName, LANGUAGE_NAMES } from "./language-packs.ts";
import { HarnessError } from "./output.ts";

export type ModelServerKind = "ollama" | "openai-compatible";

// How the model picks each next token, with Ollama's names, so they pass to Ollama unchanged.
// A value that is not set stays as the base model has it.
export interface SamplingSettings {
    temperature?: number;
    top_p?: number;
    top_k?: number;
    min_p?: number;
}

const SAMPLING_NAMES = ["temperature", "top_p", "top_k", "min_p"];

export interface ModelSettings {
    serverKind: ModelServerKind;
    port: number;
    name: string;
    contextTokens: number;
    ollamaBase: string | null;
    sampling: SamplingSettings;
    // Ollama only: how long the model stays in memory after a request. null leaves it to Ollama: 5
    // minutes, or the server's OLLAMA_KEEP_ALIVE.
    keepAliveMinutes: number | null;
    // How long the model thinks before it answers, such as "none" or "low". null leaves it to the
    // model server. A model knows only some of the values, and Ollama then takes its default.
    reasoningEffort: string | null;
    // Ollama only: how many tokens the model guesses ahead, which is faster but takes memory. null
    // keeps the value of the base model.
    draftTokens: number | null;
}

export interface TunnelSettings {
    sshHost: string;
    sshKey: string;
    useAgent: boolean;
    // The port of the model server on the other machine. null when it is the same as model.port, the
    // port on this computer. Another one is needed when a local Ollama already holds that port.
    remotePort: number | null;
}

// The fields as the user wrote them. parseConfig checks them together with the rest of the config.
export interface ProfileSettings {
    model?: Record<string, unknown>;
    harness?: Record<string, unknown>;
}

export interface HarnessConfig {
    projectsDir: string;
    model: ModelSettings;
    tunnel: TunnelSettings | null;
    rulesFile: string | null;
    // The file with the coding rules of one project, by its folder below projectsDir, such as
    // "my-app". They come after those of rulesFile: see opencode/config/plugins/project-rules.ts.
    projectRules: Record<string, string>;
    // Files and folders of a project that no agent may write, besides those that the plugin
    // protect-files.ts always refuses, such as "LICENSE" or "*.sql".
    protectedFiles: string[];
    timeZone: string;
    // Runtimes the opencode image always holds besides Node, PHP and Python, also when no project uses
    // them: see language-packs.ts.
    languages: string[];
    // Debian packages that the opencode image holds too, such as "ghc" for Haskell.
    packages: string[];
    // The name of the profile to use when --profile and LOCAL_LLM_PROFILE name none.
    profile: string | null;
    // Each profile holds only the fields of model and harness that differ.
    profiles: Record<string, ProfileSettings>;
    // The command that tests each project, by its folder below projectsDir, such as "my-app". A
    // project without one is not tested: see opencode/test-runner.ts.
    testCommands: Record<string, string>;
    harness: HarnessSettings;
}

// The limits OpenCode works within. A config without them gets the defaults below, which suit a
// small local model with a context of about 32k tokens.
export interface HarnessSettings {
    // The most turns each agent may take for one request. Stops a model that repeats itself.
    steps: AgentSteps;
    // The output of one tool call is cut at this many lines or bytes, whichever comes first.
    toolOutputLines: number;
    toolOutputBytes: number;
    // The most tokens the model may write in one answer.
    outputTokens: number;
    // The part of model.contextTokens that OpenCode counts with. OpenCode estimates tokens up to
    // 25% too low for code, so it gets less than the whole context.
    contextShare: number;
    // The part of that share that a conversation may fill before OpenCode summarizes its older part.
    summarizeAt: number;
    // Whether build and plan get the code that a search finds for the first message of a session:
    // see opencode/config/plugins/found-code.ts.
    foundCode: boolean;
    // How long each agent thinks. null leaves it to model.reasoningEffort. See
    // opencode/config/plugins/agent-thinking.ts.
    reasoningEffort: AgentReasoningEffort;
    // When the review agent checks a change of build: see opencode/config/checks/review-change.ts.
    review: ReviewSettings;
    // The most memory that the opencode container may use, and so may the test runner.
    memoryGigabytes: number;
    // A run of the command in testCommands stops after this many minutes.
    testMinutes: number;
}

// The name that OpenCode asks the server for, or null when review uses the model of the other agents.
// Ollama gives a model a small context unless a build sets another, so up builds it as for the others.
export function reviewModelName(config: HarnessConfig): string | null {
    const chosenModel = config.harness.review.model;
    if (chosenModel === null || config.model.serverKind !== "ollama") {
        return chosenModel;
    }
    return `${config.model.name.replace(/:latest$/, "").replaceAll(":", "-")}-review`;
}

export const REVIEW_MOMENTS = ["agent-decides", "always", "never"] as const;

export interface ReviewSettings {
    // "agent-decides": build starts the review itself, or skips it. "always": it starts by itself
    // after each change. The other fields, except model, apply only then.
    when: (typeof REVIEW_MOMENTS)[number];
    // A change of fewer lines is not reviewed on its own.
    minimumLines: number;
    // The most reviews for one message. With 1, build reports the problems and repairs none.
    rounds: number;
    // What the review agent must look at, next to the coding rules and bugs.
    instructions: string | null;
    // A model of its own for the review agent, on the same server. null: the model of the others.
    // For Ollama, up builds the model that the agent uses from this one: see reviewModelName.
    model: string | null;
}

export interface AgentReasoningEffort {
    build: string | null;
    plan: string | null;
    explore: string | null;
    review: string | null;
}

export interface AgentSteps {
    build: number;
    plan: number;
    explore: number;
    review: number;
}

export const AGENT_NAMES = ["build", "plan", "explore", "review"] as const;

export const DEFAULT_HARNESS_SETTINGS: HarnessSettings = {
    steps: { build: 50, plan: 30, explore: 30, review: 20 },
    toolOutputLines: 400,
    toolOutputBytes: 16384,
    outputTokens: 16384,
    contextShare: 0.75,
    summarizeAt: 0.85,
    foundCode: true,
    reasoningEffort: { build: null, plan: null, explore: null, review: null },
    review: { when: "agent-decides", minimumLines: 1, rounds: 2, instructions: null, model: null },
    memoryGigabytes: 8,
    testMinutes: 5,
};

const HARNESS_FIELD_NAMES = [
    "steps",
    "toolOutputLines",
    "toolOutputBytes",
    "outputTokens",
    "contextShare",
    "summarizeAt",
    "foundCode",
    "reasoningEffort",
    "review",
    "memoryGigabytes",
    "testMinutes",
];

const REVIEW_FIELD_NAMES = Object.keys(DEFAULT_HARNESS_SETTINGS.review);
// They go along with each review, so long ones leave less room for the code.
const MAXIMUM_REVIEW_INSTRUCTIONS_LENGTH = 4000;

export const MINIMUM_CONTEXT_TOKENS = 2048;
const MAXIMUM_KEEP_ALIVE_MINUTES = 1440;
const MAXIMUM_DRAFT_TOKENS = 16;
export const SSH_HOST_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._@-]*$/;

export function configFilePath(host: HostInfo): string {
    return pathFor(host).join(configDir(host), "config.json");
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeValue(value: unknown): string {
    if (value === undefined) {
        return "left out";
    }
    return JSON.stringify(value);
}

// A wrong value in the config, with the field that holds it, such as "model.port".
export class ConfigFieldError extends HarnessError {
    readonly field: string;

    constructor(source: string, field: string, problem: string, fix: string) {
        super(`${source}: ${field} ${problem}`, fix);
        this.field = field;
    }
}

// setup keeps a config that exists, so with a wrong one it stops on the same error.
const START_OVER_FIX = `To start over, rename the file and run: ${TOOL_NAME} setup`;

const FIELD_FIXES: Record<string, string> = {
    config: START_OVER_FIX,
    override: 'write an object with only the fields to change, such as { "timeZone": "UTC" }',
    projectsDir: "set projectsDir to the full path of the folder that OpenCode may change",
    model: `set the fields of model as the README describes. ${START_OVER_FIX}`,
    "model.serverKind": 'set model.serverKind to "ollama" for Ollama, or "openai-compatible" for another server',
    "model.port": `set model.port to the port of your model server, by default ${DEFAULT_OLLAMA_PORT} for Ollama; a number has no quotes`,
    "model.name": 'set model.name to "agent" for Ollama, or to the name the model has on your server',
    "model.contextTokens": `set model.contextTokens to the context size, such as ${DEFAULT_CONTEXT_TOKENS}; a number has no quotes`,
    "model.ollamaBase": "set model.ollamaBase to a model from `ollama list`, or to null for another server than Ollama",
    "model.sampling": "set model.sampling to {} to keep the values of the base model",
    "model.keepAliveMinutes":
        "set model.keepAliveMinutes to a number of minutes, such as 30, or to null for Ollama's own time",
    tunnel: "set tunnel to null for a model server on this computer, or to an object with sshHost, sshKey and useAgent",
    "tunnel.sshHost": 'set tunnel.sshHost to the SSH address of the model server, such as "ann@gpu-pc"',
    "tunnel.sshKey": `set tunnel.sshKey to the full path of the tunnel's key, which ${TOOL_NAME} setup creates`,
    "tunnel.useAgent": "set tunnel.useAgent to false, or to true to use the SSH agent",
    "tunnel.remotePort": "set tunnel.remotePort to the port of the model server on the other machine, or to null when it is model.port",
    rulesFile: "set rulesFile to the full path of your coding rules, or to null",
    timeZone: 'set timeZone to a name such as "Europe/Amsterdam"',
    languages: "correct the list, or remove languages: the container then gets only the languages that your projects use",
    packages: 'correct the list: it holds names such as "ghc" or "lua5.4", which you find on https://packages.debian.org/trixie/',
    profile: "set profile to the name of one of the profiles, or to null for none",
    profiles: 'write each profile with only what differs, such as { "big": { "model": { "ollamaBase": "qwen3.8:27b" } } }, or remove profiles',
    testCommands: 'write each project folder with its command, such as { "my-app": "vendor/bin/phpunit" }, or remove testCommands',
    "harness.outputTokens": "lower harness.outputTokens or raise model.contextTokens, or remove harness.outputTokens for its default",
};

function configError(source: string, field: string, problem: string, fix?: string): ConfigFieldError {
    const fieldFix = fix ?? FIELD_FIXES[field] ?? `correct ${field}, or remove it to get its default`;
    return new ConfigFieldError(source, field, problem, fieldFix);
}

function requireRecord(value: unknown, source: string, field: string): Record<string, unknown> {
    if (!isRecord(value)) {
        throw configError(source, field, `must be an object, not ${describeValue(value)}`);
    }
    return value;
}

function requireNonEmptyString(value: unknown, source: string, field: string): string {
    if (typeof value !== "string" || value === "") {
        throw configError(source, field, `must be a non-empty string, not ${describeValue(value)}`);
    }
    return value;
}

// JSON reads "E:\repositories" as a path with a carriage return in it.
function refuseControlCharacters(filePath: string, source: string, field: string): void {
    if (/[\u0000-\u001f]/.test(filePath)) {
        throw configError(
            source,
            field,
            `holds a control character: ${describeValue(filePath)}`,
            'write each backslash in a Windows path twice, such as "E:\\\\projects"',
        );
    }
}

function requireNullableNonEmptyString(value: unknown, source: string, field: string): string | null {
    if (value === null) {
        return null;
    }
    return requireNonEmptyString(value, source, field);
}

function requireBoolean(value: unknown, source: string, field: string): boolean {
    if (typeof value !== "boolean") {
        throw configError(source, field, `must be true or false, not ${describeValue(value)}`);
    }
    return value;
}

function requireInteger(value: unknown, source: string, field: string, minimum: number, maximum: number | null): number {
    const isInteger = typeof value === "number" && Number.isInteger(value);
    const isInRange = isInteger && value >= minimum && (maximum === null || value <= maximum);
    if (!isInteger || !isInRange) {
        const range = maximum === null ? `of at least ${minimum}` : `from ${minimum} to ${maximum}`;
        throw configError(source, field, `must be an integer ${range}, not ${describeValue(value)}`);
    }
    return value;
}

function requireNumber(value: unknown, source: string, field: string, minimum: number, maximum: number): number {
    const isNumber = typeof value === "number" && Number.isFinite(value);
    if (!isNumber || value < minimum || value > maximum) {
        throw configError(source, field, `must be a number from ${minimum} to ${maximum}, not ${describeValue(value)}`);
    }
    return value;
}

function parseSampling(value: unknown, source: string): SamplingSettings {
    // A config from before this field has none: the base model keeps its own values.
    if (value === undefined) {
        return {};
    }
    const sampling = requireRecord(value, source, "model.sampling");

    // A misspelled name would otherwise change nothing, without a word.
    for (const name of Object.keys(sampling)) {
        if (!SAMPLING_NAMES.includes(name)) {
            throw configError(source, `model.sampling.${name}`, `is not a sampling setting; use ${SAMPLING_NAMES.join(", ")}`);
        }
    }

    const result: SamplingSettings = {};
    if (sampling.temperature !== undefined) {
        result.temperature = requireNumber(sampling.temperature, source, "model.sampling.temperature", 0, 2);
    }
    if (sampling.top_p !== undefined) {
        result.top_p = requireNumber(sampling.top_p, source, "model.sampling.top_p", 0, 1);
    }
    if (sampling.top_k !== undefined) {
        result.top_k = requireInteger(sampling.top_k, source, "model.sampling.top_k", 0, null);
    }
    if (sampling.min_p !== undefined) {
        result.min_p = requireNumber(sampling.min_p, source, "model.sampling.min_p", 0, 1);
    }
    return result;
}

function parseKeepAliveMinutes(value: unknown, source: string): number | null {
    // A config from before this field has none.
    if (value === undefined || value === null) {
        return null;
    }
    return requireInteger(value, source, "model.keepAliveMinutes", 1, MAXIMUM_KEEP_ALIVE_MINUTES);
}

const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

function parseReasoningEffort(value: unknown, source: string, field: string): string | null {
    // A config from before this field has none.
    if (value === undefined || value === null) {
        return null;
    }
    if (typeof value !== "string" || !REASONING_EFFORTS.includes(value)) {
        throw configError(source, field, `must be null or one of ${REASONING_EFFORTS.join(", ")}, not ${describeValue(value)}`);
    }
    return value;
}

function parseDraftTokens(value: unknown, source: string): number | null {
    // A config from before this field has none.
    if (value === undefined || value === null) {
        return null;
    }
    return requireInteger(value, source, "model.draftTokens", 0, MAXIMUM_DRAFT_TOKENS);
}

function parseModel(value: unknown, source: string): ModelSettings {
    const model = requireRecord(value, source, "model");

    const serverKind = model.serverKind;
    if (serverKind !== "ollama" && serverKind !== "openai-compatible") {
        throw configError(
            source,
            "model.serverKind",
            `must be "ollama" or "openai-compatible", not ${describeValue(serverKind)}`,
        );
    }

    return {
        serverKind,
        port: requireInteger(model.port, source, "model.port", 1, 65535),
        name: requireNonEmptyString(model.name, source, "model.name"),
        contextTokens: requireInteger(model.contextTokens, source, "model.contextTokens", MINIMUM_CONTEXT_TOKENS, null),
        ollamaBase: requireNullableNonEmptyString(model.ollamaBase, source, "model.ollamaBase"),
        sampling: parseSampling(model.sampling, source),
        keepAliveMinutes: parseKeepAliveMinutes(model.keepAliveMinutes, source),
        reasoningEffort: parseReasoningEffort(model.reasoningEffort, source, "model.reasoningEffort"),
        draftTokens: parseDraftTokens(model.draftTokens, source),
    };
}

function parseTunnel(value: unknown, source: string, host: HostInfo): TunnelSettings | null {
    if (value === null) {
        return null;
    }
    const tunnel = requireRecord(value, source, "tunnel");

    const sshHost = requireNonEmptyString(tunnel.sshHost, source, "tunnel.sshHost");
    if (!SSH_HOST_PATTERN.test(sshHost)) {
        throw configError(
            source,
            "tunnel.sshHost",
            `must match ${SSH_HOST_PATTERN.source}, not ${describeValue(sshHost)}`,
        );
    }

    const sshKey = requireNonEmptyString(tunnel.sshKey, source, "tunnel.sshKey");
    refuseControlCharacters(sshKey, source, "tunnel.sshKey");

    const useAgent = requireBoolean(tunnel.useAgent, source, "tunnel.useAgent");
    if (useAgent && host.os === "win32") {
        throw configError(
            source,
            "tunnel.useAgent",
            "must be false on Windows",
            "set tunnel.useAgent to false; the tunnel key that setup creates needs no agent",
        );
    }

    // A config from before this field has none.
    let remotePort: number | null = null;
    if (tunnel.remotePort !== undefined && tunnel.remotePort !== null) {
        remotePort = requireInteger(tunnel.remotePort, source, "tunnel.remotePort", 1, 65535);
    }

    return { sshHost, sshKey, useAgent, remotePort };
}

function parseLanguages(value: unknown, source: string): string[] {
    // A config from before this field has none: it names no languages.
    if (value === undefined) {
        return [];
    }
    if (!Array.isArray(value)) {
        throw configError(source, "languages", `must be a list such as ["go"], not ${describeValue(value)}`);
    }

    const languages: string[] = [];
    for (const language of value as unknown[]) {
        if (typeof language !== "string" || !LANGUAGE_NAMES.includes(language)) {
            throw configError(source, "languages", `may hold only ${LANGUAGE_NAMES.join(", ")}, not ${describeValue(language)}`);
        }
        if (!languages.includes(language)) {
            languages.push(language);
        }
    }
    return languages;
}

function parsePackages(value: unknown, source: string): string[] {
    // A config from before this field has none.
    if (value === undefined) {
        return [];
    }
    if (!Array.isArray(value)) {
        throw configError(source, "packages", `must be a list such as ["ghc"], not ${describeValue(value)}`);
    }
    const packages: string[] = [];
    for (const name of value as unknown[]) {
        if (typeof name !== "string" || !isPackageName(name)) {
            throw configError(source, "packages", `may hold only names of Debian packages, not ${describeValue(name)}`);
        }
        if (!packages.includes(name)) {
            packages.push(name);
        }
    }
    return packages;
}

// True for "my-app" and "shop/api": a path that stays in the folder it starts from.
function hasOnlyFolderNames(relativePath: string): boolean {
    const names = relativePath.split("/");
    return !relativePath.includes("\\") && names.every((name) => name !== "" && name !== "." && name !== "..");
}

// The name becomes a path in the container, which must stay in the projects folder.
function refuseWrongProject(project: string, source: string, field: string): void {
    if (!hasOnlyFolderNames(project)) {
        throw configError(
            source,
            field,
            `must name each project by its folder in projectsDir, with "/" between folders, not ${describeValue(project)}`,
        );
    }
}

function parseProjectRules(value: unknown, source: string, host: HostInfo): Record<string, string> {
    // A config from before this field has none.
    if (value === undefined) {
        return {};
    }
    const projectRules = requireRecord(value, source, "projectRules");
    const result: Record<string, string> = {};
    for (const [project, rulesFile] of Object.entries(projectRules)) {
        refuseWrongProject(project, source, "projectRules");
        if (typeof rulesFile !== "string" || !pathFor(host).isAbsolute(rulesFile)) {
            throw configError(source, "projectRules", `must hold the full path of a file for ${describeValue(project)}, not ${describeValue(rulesFile)}`);
        }
        refuseControlCharacters(rulesFile, source, "projectRules");
        result[project] = rulesFile;
    }
    return result;
}

function parseProtectedFiles(value: unknown, source: string): string[] {
    // A config from before this field has none.
    if (value === undefined) {
        return [];
    }
    if (!Array.isArray(value)) {
        throw configError(source, "protectedFiles", `must be a list such as ["LICENSE"], not ${describeValue(value)}`);
    }
    const protectedFiles: string[] = [];
    for (const pattern of value as unknown[]) {
        if (typeof pattern !== "string" || !hasOnlyFolderNames(pattern)) {
            throw configError(
                source,
                "protectedFiles",
                `may hold only names and paths in a project, such as "LICENSE", "*.sql" or "config/secrets", not ${describeValue(pattern)}`,
            );
        }
        refuseControlCharacters(pattern, source, "protectedFiles");
        protectedFiles.push(pattern);
    }
    return protectedFiles;
}

function parseTestCommands(value: unknown, source: string): Record<string, string> {
    // A config from before this field has none: no project is tested.
    if (value === undefined) {
        return {};
    }
    const testCommands = requireRecord(value, source, "testCommands");
    const result: Record<string, string> = {};
    for (const [project, command] of Object.entries(testCommands)) {
        refuseWrongProject(project, source, "testCommands");
        if (typeof command !== "string" || command.trim() === "") {
            throw configError(source, "testCommands", `must hold a command for ${describeValue(project)}, not ${describeValue(command)}`);
        }
        result[project] = command;
    }
    return result;
}

function refuseUnknownAgents(settings: Record<string, unknown>, source: string, field: string): void {
    for (const name of Object.keys(settings)) {
        if (!(AGENT_NAMES as readonly string[]).includes(name)) {
            throw configError(source, `${field}.${name}`, `is not an agent; use ${AGENT_NAMES.join(", ")}`);
        }
    }
}

function parseAgentReasoningEffort(value: unknown, source: string): AgentReasoningEffort {
    const result: AgentReasoningEffort = { ...DEFAULT_HARNESS_SETTINGS.reasoningEffort };
    if (value === undefined) {
        return result;
    }
    const efforts = requireRecord(value, source, "harness.reasoningEffort");
    refuseUnknownAgents(efforts, source, "harness.reasoningEffort");
    for (const name of AGENT_NAMES) {
        result[name] = parseReasoningEffort(efforts[name], source, `harness.reasoningEffort.${name}`);
    }
    return result;
}

function parseSteps(value: unknown, source: string): AgentSteps {
    if (value === undefined) {
        return { ...DEFAULT_HARNESS_SETTINGS.steps };
    }
    const steps = requireRecord(value, source, "harness.steps");
    refuseUnknownAgents(steps, source, "harness.steps");

    const result: AgentSteps = { ...DEFAULT_HARNESS_SETTINGS.steps };
    for (const name of AGENT_NAMES) {
        if (steps[name] !== undefined) {
            result[name] = requireInteger(steps[name], source, `harness.steps.${name}`, 1, 1000);
        }
    }
    return result;
}

function parseReviewMoment(value: unknown, source: string): ReviewSettings["when"] {
    for (const moment of REVIEW_MOMENTS) {
        if (value === moment) {
            return moment;
        }
    }
    throw configError(source, "harness.review.when", `must be one of ${REVIEW_MOMENTS.join(", ")}, not ${describeValue(value)}`);
}

function parseReview(value: unknown, source: string): ReviewSettings {
    const result: ReviewSettings = { ...DEFAULT_HARNESS_SETTINGS.review };
    if (value === undefined) {
        return result;
    }
    const review = requireRecord(value, source, "harness.review");
    for (const name of Object.keys(review)) {
        if (!REVIEW_FIELD_NAMES.includes(name)) {
            throw configError(source, `harness.review.${name}`, `is not a review setting; use ${REVIEW_FIELD_NAMES.join(", ")}`);
        }
    }

    if (review.when !== undefined) {
        result.when = parseReviewMoment(review.when, source);
    }
    if (review.minimumLines !== undefined) {
        result.minimumLines = requireInteger(review.minimumLines, source, "harness.review.minimumLines", 1, 10000);
    }
    if (review.rounds !== undefined) {
        result.rounds = requireInteger(review.rounds, source, "harness.review.rounds", 1, 5);
    }
    if (review.model !== undefined) {
        result.model = requireNullableNonEmptyString(review.model, source, "harness.review.model");
    }
    if (review.instructions !== undefined) {
        const field = "harness.review.instructions";
        result.instructions = requireNullableNonEmptyString(review.instructions, source, field);
        if (result.instructions !== null && result.instructions.length > MAXIMUM_REVIEW_INSTRUCTIONS_LENGTH) {
            throw configError(source, field, `must be at most ${MAXIMUM_REVIEW_INSTRUCTIONS_LENGTH} characters long`);
        }
    }
    return result;
}

function parseHarness(value: unknown, source: string, contextTokens: number): HarnessSettings {
    // A config from before this field has none: OpenCode gets the defaults.
    if (value === undefined) {
        return structuredClone(DEFAULT_HARNESS_SETTINGS);
    }
    const harness = requireRecord(value, source, "harness");

    // A misspelled name would otherwise change nothing, without a word.
    for (const name of Object.keys(harness)) {
        if (!HARNESS_FIELD_NAMES.includes(name)) {
            throw configError(source, `harness.${name}`, `is not a harness setting; use ${HARNESS_FIELD_NAMES.join(", ")}`);
        }
    }

    const result: HarnessSettings = {
        ...DEFAULT_HARNESS_SETTINGS,
        steps: parseSteps(harness.steps, source),
        reasoningEffort: parseAgentReasoningEffort(harness.reasoningEffort, source),
        review: parseReview(harness.review, source),
    };
    if (harness.toolOutputLines !== undefined) {
        result.toolOutputLines = requireInteger(harness.toolOutputLines, source, "harness.toolOutputLines", 50, 10000);
    }
    if (harness.toolOutputBytes !== undefined) {
        result.toolOutputBytes = requireInteger(harness.toolOutputBytes, source, "harness.toolOutputBytes", 4096, 1048576);
    }
    if (harness.contextShare !== undefined) {
        result.contextShare = requireNumber(harness.contextShare, source, "harness.contextShare", 0.5, 0.95);
    }
    if (harness.summarizeAt !== undefined) {
        result.summarizeAt = requireNumber(harness.summarizeAt, source, "harness.summarizeAt", 0.5, 0.9);
    }
    if (harness.foundCode !== undefined) {
        result.foundCode = requireBoolean(harness.foundCode, source, "harness.foundCode");
    }
    if (harness.memoryGigabytes !== undefined) {
        result.memoryGigabytes = requireInteger(harness.memoryGigabytes, source, "harness.memoryGigabytes", 2, 256);
    }
    if (harness.testMinutes !== undefined) {
        result.testMinutes = requireInteger(harness.testMinutes, source, "harness.testMinutes", 1, 120);
    }
    if (harness.outputTokens !== undefined) {
        result.outputTokens = requireInteger(harness.outputTokens, source, "harness.outputTokens", 256, null);
    }

    // An answer cannot be longer than the context OpenCode counts with. The default is not checked:
    // a small context, such as 4096 tokens, has always had it, and an override or a saved config
    // carries it along without having chosen it.
    const opencodeTokens = Math.floor(contextTokens * result.contextShare);
    const isDefaultOutput = result.outputTokens === DEFAULT_HARNESS_SETTINGS.outputTokens;
    if (!isDefaultOutput && result.outputTokens >= opencodeTokens) {
        throw configError(
            source,
            "harness.outputTokens",
            `must be less than OpenCode's share of the context, ${opencodeTokens} tokens, not ${result.outputTokens}`,
        );
    }
    return result;
}

// The value of --profile and LOCAL_LLM_PROFILE that uses no profile.
const NO_PROFILE = "none";

// The name becomes part of the name of a model in Ollama.
const PROFILE_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i;

function parseProfile(name: string, value: unknown, base: HarnessConfig, source: string, host: HostInfo): ProfileSettings {
    if (!PROFILE_NAME_PATTERN.test(name) || name === NO_PROFILE) {
        throw configError(source, "profiles", `may have names of letters, digits, ".", "_" and "-", and not "${NO_PROFILE}", not ${describeValue(name)}`);
    }
    const profile = requireRecord(value, source, "profiles");
    for (const field of Object.keys(profile)) {
        if (field !== "model" && field !== "harness") {
            throw configError(source, "profiles", `may change only model and harness, not ${field} as ${name} does`);
        }
    }
    try {
        applyOverride(base, profile, `profile ${name}`, host);
    } catch (error) {
        if (error instanceof HarnessError) {
            throw configError(source, "profiles", `has an error in ${error.what}`, error.fix ?? undefined);
        }
        throw error;
    }
    return profile;
}

// base is the config without its profiles. Checks each profile on top of it, also one that is not used.
function parseProfiles(value: unknown, base: HarnessConfig, source: string, host: HostInfo): Record<string, ProfileSettings> {
    // A config from before this field has none.
    if (value === undefined) {
        return {};
    }
    const profiles: Record<string, ProfileSettings> = {};
    for (const [name, profile] of Object.entries(requireRecord(value, source, "profiles"))) {
        profiles[name] = parseProfile(name, profile, base, source, host);
    }
    return profiles;
}

function parseChosenProfile(value: unknown, profiles: Record<string, ProfileSettings>, source: string): string | null {
    if (value === undefined || value === null) {
        return null;
    }
    if (typeof value !== "string" || !Object.hasOwn(profiles, value)) {
        const names = Object.keys(profiles).join(", ") || "none yet";
        throw configError(source, "profile", `must be null or the name of a profile (${names}), not ${describeValue(value)}`);
    }
    return value;
}

// The settings that count when this profile is used. A profile with a model of its own gets its own
// name in Ollama. So the model of each profile stays there, and none is used with the settings of another.
export function useProfile(config: HarnessConfig, name: string | null, host: HostInfo): HarnessConfig {
    if (name === null) {
        return config;
    }
    if (!Object.hasOwn(config.profiles, name)) {
        const names = Object.keys(config.profiles);
        const fix =
            names.length === 0
                ? `make it with: ${TOOL_NAME} config set profiles.${name} '{"model": {"ollamaBase": "<model>"}}'`
                : `use one of: ${names.join(", ")}, or ${NO_PROFILE}`;
        throw new HarnessError(`there is no profile ${name}`, fix);
    }
    const profile = config.profiles[name];
    const result = applyOverride(config, profile, `profile ${name}`, host);
    const buildsOwnModel = profile.model !== undefined && profile.model.name === undefined && result.model.ollamaBase !== null;
    if (buildsOwnModel) {
        result.model.name = `${config.model.name}-${name}`;
    }
    return result;
}

// The config itself and what each of its profiles makes of it.
export function configsOfProfiles(ownConfig: HarnessConfig, host: HostInfo): HarnessConfig[] {
    const profileNames = [null, ...Object.keys(ownConfig.profiles)];
    return profileNames.map((name) => useProfile(ownConfig, name, host));
}

// The models that up builds in Ollama, for each profile. They are copies with the settings of the agents.
export function builtModelNames(ownConfig: HarnessConfig, host: HostInfo): string[] {
    const names: string[] = [];
    for (const config of configsOfProfiles(ownConfig, host)) {
        if (config.model.ollamaBase !== null) {
            names.push(config.model.name);
        }
        const reviewModel = reviewModelName(config);
        if (config.model.serverKind === "ollama" && reviewModel !== null) {
            names.push(reviewModel);
        }
    }
    return names;
}

function chosenProfile(config: HarnessConfig, host: HostInfo): string | null {
    const name = host.env[PROFILE_VARIABLE];
    if (name === undefined || name === "") {
        return config.profile;
    }
    return name === NO_PROFILE ? null : name;
}

export function parseConfig(value: unknown, source: string, host: HostInfo): HarnessConfig {
    const config = requireRecord(value, source, "config");

    const projectsDir = requireNonEmptyString(config.projectsDir, source, "projectsDir");
    refuseControlCharacters(projectsDir, source, "projectsDir");
    if (!pathFor(host).isAbsolute(projectsDir)) {
        throw configError(source, "projectsDir", `must be an absolute path, not ${describeValue(projectsDir)}`);
    }

    const model = parseModel(config.model, source);

    const rulesFile = requireNullableNonEmptyString(config.rulesFile, source, "rulesFile");
    if (rulesFile !== null) {
        refuseControlCharacters(rulesFile, source, "rulesFile");
    }

    const parsed: HarnessConfig = {
        projectsDir,
        model,
        tunnel: parseTunnel(config.tunnel, source, host),
        rulesFile,
        projectRules: parseProjectRules(config.projectRules, source, host),
        protectedFiles: parseProtectedFiles(config.protectedFiles, source),
        timeZone: requireNonEmptyString(config.timeZone, source, "timeZone"),
        languages: parseLanguages(config.languages, source),
        packages: parsePackages(config.packages, source),
        testCommands: parseTestCommands(config.testCommands, source),
        profile: null,
        profiles: {},
        harness: parseHarness(config.harness, source, model.contextTokens),
    };
    parsed.profiles = parseProfiles(config.profiles, parsed, source, host);
    parsed.profile = parseChosenProfile(config.profile, parsed.profiles, source);
    return parsed;
}

export function applyOverride(base: HarnessConfig, override: unknown, source: string, host: HostInfo): HarnessConfig {
    const overrideFields = requireRecord(override, source, "override");

    const merged: Record<string, unknown> = { ...base };
    if (overrideFields.projectsDir !== undefined) {
        merged.projectsDir = overrideFields.projectsDir;
    }
    if (overrideFields.rulesFile !== undefined) {
        merged.rulesFile = overrideFields.rulesFile;
    }
    if (overrideFields.projectRules !== undefined) {
        merged.projectRules = overrideFields.projectRules;
    }
    if (overrideFields.protectedFiles !== undefined) {
        merged.protectedFiles = overrideFields.protectedFiles;
    }
    if (overrideFields.timeZone !== undefined) {
        merged.timeZone = overrideFields.timeZone;
    }
    if (overrideFields.languages !== undefined) {
        merged.languages = overrideFields.languages;
    }
    if (overrideFields.packages !== undefined) {
        merged.packages = overrideFields.packages;
    }
    if (overrideFields.testCommands !== undefined) {
        merged.testCommands = overrideFields.testCommands;
    }
    if (overrideFields.model !== undefined) {
        const modelOverride = requireRecord(overrideFields.model, source, "model");
        merged.model = { ...base.model, ...modelOverride };
    }
    if (overrideFields.tunnel !== undefined) {
        merged.tunnel = overrideFields.tunnel;
    }
    if (overrideFields.harness !== undefined) {
        const harnessOverride = requireRecord(overrideFields.harness, source, "harness");
        const harness: Record<string, unknown> = { ...base.harness, ...harnessOverride };
        if (harnessOverride.steps !== undefined) {
            const stepsOverride = requireRecord(harnessOverride.steps, source, "harness.steps");
            harness.steps = { ...base.harness.steps, ...stepsOverride };
        }
        if (harnessOverride.reasoningEffort !== undefined) {
            const effortOverride = requireRecord(harnessOverride.reasoningEffort, source, "harness.reasoningEffort");
            harness.reasoningEffort = { ...base.harness.reasoningEffort, ...effortOverride };
        }
        if (harnessOverride.review !== undefined) {
            const reviewOverride = requireRecord(harnessOverride.review, source, "harness.review");
            harness.review = { ...base.harness.review, ...reviewOverride };
        }
        merged.harness = harness;
    }

    return parseConfig(merged, source, host);
}

const JSON_FIX =
    "look for a comma after the last field, a missing comma or quote, or a single backslash in a Windows path " +
    `(write "E:\\\\projects"). ${START_OVER_FIX}`;

function readJsonFile(filePath: string): unknown {
    let text: string;
    try {
        text = fs.readFileSync(filePath, "utf8");
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new HarnessError(`cannot read ${filePath}: ${reason}`);
    }

    try {
        return JSON.parse(text);
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new HarnessError(`${filePath} is not valid JSON: ${reason}`, JSON_FIX);
    }
}

// A JSON file as it was read, before its fields are checked.
export interface ConfigSource {
    filePath: string;
    value: unknown;
}

export function readConfigFile(host: HostInfo): ConfigSource {
    const filePath = configFilePath(host);
    if (!fs.existsSync(filePath)) {
        throw new HarnessError(`no config at ${filePath}`, `run: ${TOOL_NAME} setup`);
    }
    return { filePath, value: readJsonFile(filePath) };
}

// The file that LOCAL_LLM_CONFIG_OVERRIDE names, or null when it names none.
export function readOverrideFile(host: HostInfo): ConfigSource | null {
    const filePath = host.env[CONFIG_OVERRIDE_VARIABLE];
    if (filePath === undefined || filePath === "") {
        return null;
    }
    if (!fs.existsSync(filePath)) {
        throw new HarnessError(
            `no override file at ${filePath} (named by ${CONFIG_OVERRIDE_VARIABLE})`,
            `correct the path in ${CONFIG_OVERRIDE_VARIABLE}, or unset it`,
        );
    }
    return { filePath, value: readJsonFile(filePath) };
}

// The config as the file holds it, without a profile or an override. A command that changes the
// config and saves it starts from this one.
export function loadOwnConfig(host: HostInfo): HarnessConfig {
    const configFile = readConfigFile(host);
    return parseConfig(configFile.value, configFile.filePath, host);
}

export function loadConfig(host: HostInfo): HarnessConfig {
    const ownConfig = loadOwnConfig(host);
    const config = useProfile(ownConfig, chosenProfile(ownConfig, host), host);

    const overrideFile = readOverrideFile(host);
    if (overrideFile === null) {
        return config;
    }
    return applyOverride(config, overrideFile.value, overrideFile.filePath, host);
}

// Writes a new file next to the old one and then puts it in its place, so a crash halfway leaves the
// old config whole. A link, such as one into a folder with dotfiles, keeps pointing at the file.
export function writeConfigFile(host: HostInfo, value: unknown): string {
    const filePath = configFilePath(host);
    fs.mkdirSync(pathFor(host).dirname(filePath), { recursive: true });
    const targetPath = fs.existsSync(filePath) ? fs.realpathSync(filePath) : filePath;
    const newPath = `${targetPath}.${process.pid}.new`;
    try {
        fs.writeFileSync(newPath, `${JSON.stringify(value, null, 4)}\n`);
        if (fs.existsSync(targetPath)) {
            fs.chmodSync(newPath, fs.statSync(targetPath).mode);
        }
        fs.renameSync(newPath, targetPath);
    } finally {
        fs.rmSync(newPath, { force: true });
    }
    return filePath;
}

export function saveConfig(host: HostInfo, config: HarnessConfig): string {
    return writeConfigFile(host, config);
}

// The port that the model server listens on, on the machine where it runs.
export function modelServerPort(config: HarnessConfig): number {
    return config.tunnel?.remotePort ?? config.model.port;
}

// OpenCode estimates tokens up to 25% too low for code, so by default it gets three quarters of
// the context: harness.contextShare.
export function opencodeContextTokens(config: HarnessConfig): number {
    return Math.floor(config.model.contextTokens * config.harness.contextShare);
}

// The found code takes about 5,500 tokens, next to 5,000 for the agent's own instructions and tools.
// In a smaller context, too little would be left for the work itself.
const MINIMUM_TOKENS_FOR_FOUND_CODE = 16384;

// Why the agents get no found code with this config, or null when they get it.
export function foundCodeProblem(config: HarnessConfig): string | null {
    if (!config.harness.foundCode) {
        return "harness.foundCode is false";
    }
    const contextTokens = opencodeContextTokens(config);
    if (contextTokens < MINIMUM_TOKENS_FOR_FOUND_CODE) {
        return `OpenCode's share of the context is ${contextTokens} tokens, and the found code needs ${MINIMUM_TOKENS_FOR_FOUND_CODE}`;
    }
    return null;
}
