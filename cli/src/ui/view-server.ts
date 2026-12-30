import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import os from "node:os";
import type { EmbeddedFile } from "../assets.ts";
import { HarnessError } from "../output.ts";
import { fileResponse, hasToken, jsonResponse, readBodyField, RequestError } from "./server.ts";
import type { UiSystem } from "./system.ts";
import type { UiView } from "./view.ts";

// The server for other devices on the network. It is not the server of the page on this computer with
// fewer rights: it is another one, that gets no function that changes, starts or stops something.
export interface ViewServerOptions {
    files: EmbeddedFile[];
    password: string;
    port: number;
    readView: () => Promise<UiView>;
    readSystem: () => Promise<UiSystem>;
}

export interface ViewServer {
    port: number;
    stop: () => Promise<void>;
}

// Always the same, because the user opens it in a firewall.
export const VIEW_PORT = 8377;

const MAXIMUM_REQUEST_BYTES = 4096;

// Without i, l, o, 0 and 1, which look like each other.
const PASSWORD_CHARACTERS = "abcdefghjkmnpqrstuvwxyz23456789";
const PASSWORD_GROUPS = 3;
const CHARACTERS_PER_GROUP = 4;

const MAXIMUM_WRONG_PASSWORDS = 10;
const WRONG_PASSWORD_PERIOD_MS = 60_000;

// Such as "k7mp-3xqd-9wtr". The tool makes it, so it is never one that the user also has elsewhere.
export function makePassword(): string {
    const groups: string[] = [];
    for (let groupNumber = 0; groupNumber < PASSWORD_GROUPS; groupNumber += 1) {
        let group = "";
        for (let position = 0; position < CHARACTERS_PER_GROUP; position += 1) {
            group += PASSWORD_CHARACTERS[randomInt(PASSWORD_CHARACTERS.length)];
        }
        groups.push(group);
    }
    return groups.join("-");
}

// A phone likes to start with a capital, and someone may leave out the dashes.
function simplifyPassword(password: string): string {
    return password.toLowerCase().replace(/[\s-]/g, "");
}

function isSamePassword(received: string, expected: string): boolean {
    const receivedBytes = Buffer.from(simplifyPassword(received));
    const expectedBytes = Buffer.from(simplifyPassword(expected));
    return receivedBytes.length === expectedBytes.length && timingSafeEqual(receivedBytes, expectedBytes);
}

// Counts the wrong passwords of all devices together, because behind a port that Windows passes on to
// WSL every device has the same address. Who is already in stays in.
class WrongPasswordCounter {
    private count = 0;
    private periodStart = Date.now();

    hasTooMany(): boolean {
        if (Date.now() - this.periodStart >= WRONG_PASSWORD_PERIOD_MS) {
            this.count = 0;
            this.periodStart = Date.now();
        }
        return this.count >= MAXIMUM_WRONG_PASSWORDS;
    }

    add(): void {
        this.count += 1;
    }
}

// A website can point its own name at this computer and then reach this server from a browser on the
// network. The browser then still sends the name of that website. So only an address or the name of
// this computer is right.
function comesFromViewPage(request: Request): boolean {
    const host = request.headers.get("Host") ?? "";
    const hostName = host.replace(/:\d+$/, "").toLowerCase();
    const ownName = os.hostname().toLowerCase();
    const isOwnName = ["localhost", ownName, `${ownName}.local`].includes(hostName);
    if (isIP(hostName) === 0 && !isOwnName) {
        return false;
    }
    const origin = request.headers.get("Origin");
    return origin === null || origin === `http://${host}`;
}

export function startViewServer(options: ViewServerOptions): ViewServer {
    const token = randomBytes(32).toString("base64url");
    const wrongPasswords = new WrongPasswordCounter();

    async function logIn(request: Request): Promise<Response> {
        const password = await readBodyField(request, "password");
        if (wrongPasswords.hasTooMany()) {
            return jsonResponse(429, { error: "too many wrong passwords, wait a minute" });
        }
        if (typeof password !== "string" || !isSamePassword(password, options.password)) {
            wrongPasswords.add();
            return jsonResponse(401, { error: "wrong password" });
        }
        return jsonResponse(200, { token });
    }

    async function answer(request: Request): Promise<Response> {
        if (!comesFromViewPage(request)) {
            return jsonResponse(403, { error: "wrong Host or Origin" });
        }
        const urlPath = new URL(request.url).pathname;
        if (urlPath === "/api/login" && request.method === "POST") {
            return logIn(request);
        }
        if (request.method !== "GET") {
            return jsonResponse(405, { error: "this page can only look" });
        }
        if (!urlPath.startsWith("/api/")) {
            return fileResponse(options.files, urlPath === "/" ? "/view.html" : urlPath);
        }
        if (!hasToken(request, token)) {
            return jsonResponse(401, { error: "wrong token" });
        }
        if (urlPath === "/api/view") {
            return jsonResponse(200, await options.readView());
        }
        if (urlPath === "/api/system") {
            return jsonResponse(200, await options.readSystem());
        }
        return jsonResponse(404, { error: "not found" });
    }

    try {
        const server = Bun.serve({
            // Each network that this computer is on, but only over IPv4: an IPv6 address can often be
            // reached from the internet.
            hostname: "0.0.0.0",
            port: options.port,
            maxRequestBodySize: MAXIMUM_REQUEST_BYTES,
            // docker ps and the model server may each take some seconds to answer.
            idleTimeout: 60,
            fetch: answer,
            error(error) {
                if (error instanceof RequestError) {
                    return jsonResponse(error.status, { error: error.message });
                }
                // The message can hold a path, so it only goes to the terminal.
                process.stderr.write(`${error.stack ?? String(error)}\n`);
                return jsonResponse(500, { error: "this failed; the terminal of local-llm ui says why" });
            },
        });
        return { port: Number(server.port), stop: () => server.stop(true) };
    } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "EADDRINUSE") {
            throw new HarnessError(
                `port ${options.port} is in use, and the page for other devices needs it`,
                "stop the other local-llm ui --network, or the program that uses the port",
            );
        }
        throw error;
    }
}
