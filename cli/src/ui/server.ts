import { timingSafeEqual } from "node:crypto";
import type { EmbeddedFile } from "../assets.ts";
import type { ConfigChange } from "../commands/config-set.ts";
import { isRecord } from "../config.ts";
import { formatError, HarnessError } from "../output.ts";
import type { UiBuilds } from "./builds.ts";
import type { ContainerLog } from "./containers.ts";
import type { FolderList } from "./folders.ts";
import type { UiHelp } from "./help.ts";
import type { UiInstall } from "./install.ts";
import type { JetBrainsChange } from "./jetbrains.ts";
import { isJobName, type JobRunner, type SetupAnswers } from "./job.ts";
import type { ModelManager } from "./models.ts";
import type { UiOllama } from "./ollama.ts";
import { isPort, parsePlace, type ModelServerPlace, type OtherComputer } from "./other-computer.ts";
import { isSettingChanges, type FieldProblem, type SaveAnswer, type UiSettings } from "./settings.ts";
import type { UiStatus } from "./status.ts";
import type { UiSystem } from "./system.ts";

export interface DockerActions {
    restartContainer: (id: string) => Promise<void>;
    readContainerLog: (id: string) => Promise<ContainerLog>;
    readBuilds: () => Promise<UiBuilds>;
    removeBuilds: (ids: string[]) => Promise<void>;
}

export interface UiServerOptions {
    files: EmbeddedFile[];
    token: string;
    jobs: JobRunner;
    readStatus: () => Promise<UiStatus>;
    readSystem: () => Promise<UiSystem>;
    readSettings: () => Promise<UiSettings>;
    readOllama: () => UiOllama | null;
    readHelp: () => UiHelp;
    listFolder: (path: string | null) => FolderList;
    addToJetBrains: () => JetBrainsChange;
    models: ModelManager;
    docker: DockerActions;
    otherComputer: OtherComputer;
    saveSettings: (changes: ConfigChange[]) => SaveAnswer;
    readInstall: () => Promise<UiInstall>;
    // The problems of the answers, or an empty list.
    checkInstall: (answers: SetupAnswers) => FieldProblem[];
    saveRules: (text: string, previousText: string) => void;
}

const MAXIMUM_REQUEST_BYTES = 64 * 1024;

// Such as "gemma4:e4b", or "hf.co/someone/some-model:Q4_K_M".
const MODEL_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*(:[a-z0-9._-]+)?$/i;

const CONTENT_TYPES: Record<string, string> = {
    html: "text/html; charset=utf-8",
    css: "text/css; charset=utf-8",
    js: "text/javascript; charset=utf-8",
    svg: "image/svg+xml",
};

const SECURITY_HEADERS: Record<string, string> = {
    // The page loads nothing from the internet and no other site can show it in a frame.
    "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "no-store",
};

export function jsonResponse(status: number, value: unknown): Response {
    return Response.json(value, { status, headers: SECURITY_HEADERS });
}

// A request that the page would not send. The server answers with this status.
export class RequestError extends Error {
    readonly status: number;

    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

export function hasToken(request: Request, token: string): boolean {
    const expected = Buffer.from(`Bearer ${token}`);
    const received = Buffer.from(request.headers.get("Authorization") ?? "");
    return received.length === expected.length && timingSafeEqual(received, expected);
}

// A website can point its own name at 127.0.0.1 and then reach this server from the browser. The
// browser then still sends the name of that website, which these two checks refuse.
function comesFromThisPage(request: Request, port: number): boolean {
    const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    const host = request.headers.get("Host") ?? "";
    if (!allowedHosts.includes(host)) {
        return false;
    }
    const origin = request.headers.get("Origin");
    return origin === null || origin === `http://${host}`;
}

export function fileResponse(files: EmbeddedFile[], urlPath: string): Response {
    const filePath = urlPath === "/" ? "index.html" : urlPath.slice(1);
    const file = files.find((candidate) => candidate.path === filePath);
    if (file === undefined) {
        return jsonResponse(404, { error: "not found" });
    }
    const extension = filePath.slice(filePath.lastIndexOf(".") + 1);
    return new Response(file.content, { headers: { ...SECURITY_HEADERS, "Content-Type": CONTENT_TYPES[extension] } });
}

// A form on another site cannot send this content type without asking first.
function requireJson(request: Request): void {
    if (request.headers.get("Content-Type") !== "application/json") {
        throw new RequestError(415, "send application/json");
    }
}

// The value of one name in the JSON object that the page sends.
export async function readBodyField(request: Request, fieldName: string): Promise<unknown> {
    requireJson(request);
    let body: unknown;
    try {
        body = await request.json();
    } catch {
        throw new RequestError(400, "the body is not valid JSON");
    }
    if (typeof body !== "object" || body === null) {
        return undefined;
    }
    return (body as Record<string, unknown>)[fieldName];
}

async function startJob(request: Request, jobs: JobRunner): Promise<Response> {
    const name = await readBodyField(request, "name");
    if (!isJobName(name)) {
        throw new RequestError(400, "unknown job");
    }
    if (!jobs.start(name)) {
        throw new RequestError(409, "another job still runs");
    }
    return jsonResponse(202, { job: jobs.currentJob });
}

async function saveSettings(request: Request, options: UiServerOptions): Promise<Response> {
    const changes = await readBodyField(request, "changes");
    if (!isSettingChanges(changes)) {
        throw new RequestError(400, "changes must be a list of settings that the page may change");
    }
    return jsonResponse(200, options.saveSettings(changes));
}

async function saveRules(request: Request, options: UiServerOptions): Promise<Response> {
    const rules = await readBodyField(request, "rules");
    if (!isRecord(rules) || typeof rules.text !== "string" || typeof rules.previousText !== "string") {
        throw new RequestError(400, "rules must have a text and a previousText");
    }
    options.saveRules(rules.text, rules.previousText);
    return jsonResponse(200, {});
}

function requireModelName(name: unknown): string {
    if (typeof name !== "string" || !MODEL_NAME_PATTERN.test(name)) {
        throw new RequestError(400, "this is not the name of a model");
    }
    return name;
}

async function readModelName(request: Request): Promise<string> {
    return requireModelName(await readBodyField(request, "name"));
}

async function startInstall(request: Request, options: UiServerOptions): Promise<Response> {
    const body = await readBodyField(request, "answers");
    if (!isRecord(body) || typeof body.projectsDir !== "string") {
        throw new RequestError(400, "answers must have a projectsDir and a modelName");
    }
    const answers: SetupAnswers = { projectsDir: body.projectsDir.trim(), modelName: requireModelName(body.modelName) };
    const errors = options.checkInstall(answers);
    if (errors.length > 0) {
        return jsonResponse(200, { started: false, errors });
    }
    if (!options.jobs.startSetup(answers)) {
        throw new RequestError(409, "another job still runs");
    }
    return jsonResponse(202, { started: true });
}

async function answerAboutModels(request: Request, models: ModelManager): Promise<Response> {
    const url = new URL(request.url);
    const action = `${request.method} ${url.pathname}`;
    if (action === "GET /api/models") {
        return jsonResponse(200, await models.read());
    }
    if (action === "GET /api/models/search") {
        const text = url.searchParams.get("text") ?? "";
        return jsonResponse(200, { models: await models.search(text, url.searchParams.getAll("ability")) });
    }
    if (action === "GET /api/models/versions") {
        return jsonResponse(200, { versions: await models.versions(url.searchParams.get("name") ?? "") });
    }
    if (action === "POST /api/models/download") {
        models.startDownload(await readModelName(request));
        return jsonResponse(202, {});
    }
    if (action === "POST /api/models/pause") {
        models.pauseDownload();
        return jsonResponse(200, {});
    }
    if (action === "POST /api/models/remove") {
        await models.remove(await readModelName(request));
        return jsonResponse(200, {});
    }
    return jsonResponse(404, { error: "not found" });
}

// Such as a restart of a container that up makes anew at the same moment.
function refuseDuringJob(jobs: JobRunner): void {
    if (jobs.isBusy()) {
        throw new RequestError(409, "another job still runs");
    }
}

async function answerAboutDocker(request: Request, options: UiServerOptions): Promise<Response> {
    const url = new URL(request.url);
    const action = `${request.method} ${url.pathname}`;
    if (action === "GET /api/docker/builds") {
        return jsonResponse(200, await options.docker.readBuilds());
    }
    if (action === "GET /api/docker/log") {
        return jsonResponse(200, await options.docker.readContainerLog(url.searchParams.get("id") ?? ""));
    }
    if (action === "POST /api/docker/restart") {
        const id = await readBodyField(request, "id");
        if (typeof id !== "string") {
            throw new RequestError(400, "id must be that of a container");
        }
        refuseDuringJob(options.jobs);
        await options.docker.restartContainer(id);
        return jsonResponse(200, {});
    }
    if (action === "POST /api/docker/remove-builds") {
        const ids = await readBodyField(request, "ids");
        if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
            throw new RequestError(400, "ids must be a list of images");
        }
        refuseDuringJob(options.jobs);
        await options.docker.removeBuilds(ids);
        return jsonResponse(200, {});
    }
    return jsonResponse(404, { error: "not found" });
}

function requirePlace(value: unknown): ModelServerPlace {
    const place = parsePlace(value);
    if (place === null) {
        throw new RequestError(400, "a place must have an SSH address such as ann@192.168.1.20, a serverKind and a port");
    }
    return place;
}

async function trustOtherComputer(request: Request, otherComputer: OtherComputer): Promise<Response> {
    const hostKey = await readBodyField(request, "hostKey");
    if (!isRecord(hostKey) || typeof hostKey.fingerprint !== "string") {
        throw new RequestError(400, "hostKey must have a place and a fingerprint");
    }
    await otherComputer.trust(requirePlace(hostKey.place).address, hostKey.fingerprint);
    return jsonResponse(200, {});
}

async function useOtherComputer(request: Request, options: UiServerOptions): Promise<Response> {
    const choice = await readBodyField(request, "choice");
    if (!isRecord(choice) || (choice.projectsDir !== null && typeof choice.projectsDir !== "string")) {
        throw new RequestError(400, "choice must have a place, a modelName and a projectsDir");
    }
    const place = requirePlace(choice.place);
    const modelName = requireModelName(choice.modelName);
    // Before the config changes: the job after it could not start.
    if (options.jobs.isBusy()) {
        throw new RequestError(409, "another job still runs");
    }
    const result = await options.otherComputer.use({ place, modelName, projectsDir: choice.projectsDir });
    if (result.saved) {
        if (result.isFirstInstall) {
            options.jobs.startSetupOfConfig();
        } else {
            options.jobs.start("start");
        }
    }
    return jsonResponse(200, result);
}

async function answerAboutOtherComputer(request: Request, options: UiServerOptions): Promise<Response> {
    const otherComputer = options.otherComputer;
    const action = `${request.method} ${new URL(request.url).pathname}`;
    if (action === "GET /api/other-computer") {
        return jsonResponse(200, otherComputer.read());
    }
    if (action === "POST /api/other-computer/access") {
        const port = await readBodyField(request, "port");
        if (!isPort(port)) {
            throw new RequestError(400, "port must be a whole number from 1 to 65535");
        }
        return jsonResponse(200, { line: otherComputer.accessLine(port) });
    }
    if (action === "POST /api/other-computer/connect") {
        return jsonResponse(200, await otherComputer.connect(requirePlace(await readBodyField(request, "place"))));
    }
    if (action === "POST /api/other-computer/trust") {
        return trustOtherComputer(request, otherComputer);
    }
    if (action === "POST /api/other-computer/use") {
        return useOtherComputer(request, options);
    }
    if (action === "POST /api/other-computer/leave") {
        otherComputer.leave();
        return jsonResponse(200, {});
    }
    return jsonResponse(404, { error: "not found" });
}

async function answer(request: Request, port: number, options: UiServerOptions): Promise<Response> {
    if (!comesFromThisPage(request, port)) {
        return jsonResponse(403, { error: "wrong Host or Origin" });
    }
    const urlPath = new URL(request.url).pathname;
    if (!urlPath.startsWith("/api/")) {
        if (request.method !== "GET") {
            return jsonResponse(405, { error: "use GET" });
        }
        return fileResponse(options.files, urlPath);
    }

    if (!hasToken(request, options.token)) {
        return jsonResponse(401, { error: "wrong token" });
    }
    if (urlPath === "/api/status" && request.method === "GET") {
        return jsonResponse(200, await options.readStatus());
    }
    if (urlPath === "/api/system" && request.method === "GET") {
        return jsonResponse(200, await options.readSystem());
    }
    if (urlPath === "/api/ollama" && request.method === "GET") {
        return jsonResponse(200, { ollama: options.readOllama() });
    }
    if (urlPath === "/api/help" && request.method === "GET") {
        return jsonResponse(200, options.readHelp());
    }
    if (urlPath === "/api/folders" && request.method === "GET") {
        return jsonResponse(200, options.listFolder(new URL(request.url).searchParams.get("path")));
    }
    if (urlPath === "/api/help/jetbrains" && request.method === "POST") {
        requireJson(request);
        return jsonResponse(200, options.addToJetBrains());
    }
    if (urlPath === "/api/job" && request.method === "GET") {
        return jsonResponse(200, { job: options.jobs.currentJob, lastCheck: options.jobs.lastCheck });
    }
    if (urlPath === "/api/job" && request.method === "POST") {
        return startJob(request, options.jobs);
    }
    if (urlPath === "/api/install" && request.method === "GET") {
        return jsonResponse(200, await options.readInstall());
    }
    if (urlPath === "/api/install" && request.method === "POST") {
        return startInstall(request, options);
    }
    if (urlPath === "/api/settings" && request.method === "GET") {
        return jsonResponse(200, await options.readSettings());
    }
    if (urlPath === "/api/settings" && request.method === "POST") {
        return saveSettings(request, options);
    }
    if (urlPath === "/api/rules" && request.method === "POST") {
        return saveRules(request, options);
    }
    if (urlPath === "/api/models" || urlPath.startsWith("/api/models/")) {
        return answerAboutModels(request, options.models);
    }
    if (urlPath.startsWith("/api/docker/")) {
        return answerAboutDocker(request, options);
    }
    if (urlPath === "/api/other-computer" || urlPath.startsWith("/api/other-computer/")) {
        return answerAboutOtherComputer(request, options);
    }
    return jsonResponse(404, { error: "not found" });
}

export interface UiServer {
    port: number;
    // The time of the last request with the right token, in milliseconds.
    lastUsedAt: () => number;
    stop: () => Promise<void>;
}

export function startUiServer(options: UiServerOptions): UiServer {
    let lastUsedAt = Date.now();
    const server = Bun.serve({
        // Only this computer can connect.
        hostname: "127.0.0.1",
        port: 0,
        maxRequestBodySize: MAXIMUM_REQUEST_BYTES,
        // Removing old builds can take minutes. This is the highest value of Bun, in seconds.
        idleTimeout: 255,
        async fetch(request, bunServer) {
            const response = await answer(request, Number(bunServer.port), options);
            if (hasToken(request, options.token)) {
                lastUsedAt = Date.now();
            }
            return response;
        },
        error(error) {
            if (error instanceof RequestError) {
                return jsonResponse(error.status, { error: error.message });
            }
            // Such as a config file that got an error in it since the page opened.
            if (error instanceof HarnessError) {
                return jsonResponse(500, { error: formatError(error) });
            }
            process.stderr.write(`${error.stack ?? String(error)}\n`);
            return jsonResponse(500, { error: error.message });
        },
    });
    return {
        port: Number(server.port),
        lastUsedAt: () => lastUsedAt,
        stop: () => server.stop(true),
    };
}
