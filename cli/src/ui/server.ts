import { timingSafeEqual } from "node:crypto";
import type { EmbeddedFile } from "../assets.ts";
import { isJobName, type JobRunner } from "./job.ts";
import type { UiStatus } from "./status.ts";

export interface UiServerOptions {
    files: EmbeddedFile[];
    token: string;
    jobs: JobRunner;
    readStatus: () => Promise<UiStatus>;
}

const MAXIMUM_REQUEST_BYTES = 64 * 1024;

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

function jsonResponse(status: number, value: unknown): Response {
    return Response.json(value, { status, headers: SECURITY_HEADERS });
}

function hasToken(request: Request, token: string): boolean {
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

function fileResponse(files: EmbeddedFile[], urlPath: string): Response {
    const filePath = urlPath === "/" ? "index.html" : urlPath.slice(1);
    const file = files.find((candidate) => candidate.path === filePath);
    if (file === undefined) {
        return jsonResponse(404, { error: "not found" });
    }
    const extension = filePath.slice(filePath.lastIndexOf(".") + 1);
    return new Response(file.content, { headers: { ...SECURITY_HEADERS, "Content-Type": CONTENT_TYPES[extension] } });
}

async function startJob(request: Request, jobs: JobRunner): Promise<Response> {
    // A form on another site cannot send this content type without asking first.
    if (request.headers.get("Content-Type") !== "application/json") {
        return jsonResponse(415, { error: "send application/json" });
    }
    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return jsonResponse(400, { error: "the body is not valid JSON" });
    }
    const name = typeof body === "object" && body !== null ? (body as Record<string, unknown>).name : undefined;
    if (!isJobName(name)) {
        return jsonResponse(400, { error: "unknown job" });
    }
    if (!jobs.start(name)) {
        return jsonResponse(409, { error: "another job still runs" });
    }
    return jsonResponse(202, { job: jobs.currentJob });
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
    if (urlPath === "/api/job" && request.method === "GET") {
        return jsonResponse(200, { job: options.jobs.currentJob, lastCheck: options.jobs.lastCheck });
    }
    if (urlPath === "/api/job" && request.method === "POST") {
        return startJob(request, options.jobs);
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
        // docker ps and the model server may each take some seconds to answer.
        idleTimeout: 60,
        async fetch(request, bunServer) {
            const response = await answer(request, Number(bunServer.port), options);
            if (hasToken(request, options.token)) {
                lastUsedAt = Date.now();
            }
            return response;
        },
        error(error) {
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
