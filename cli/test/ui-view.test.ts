import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import http from "node:http";
import type { NetworkInterfaceInfo } from "node:os";
import path from "node:path";
import { UI_FILES } from "../src/generated/assets.ts";
import type { Job } from "../src/ui/job.ts";
import type { UiStatus } from "../src/ui/status.ts";
import type { UiSystem } from "../src/ui/system.ts";
import { makeView, shareSystem } from "../src/ui/view.ts";
import { describeViewAccess, networkAddresses, readsMirroredNetwork } from "../src/ui/view-access.ts";
import { makePassword, startViewServer, type ViewServer } from "../src/ui/view-server.ts";
import { describeSituation } from "../ui/situation.js";
import { linuxHost } from "./hosts.ts";

const PASSWORD = "k7mp-3xqd-9wtr";
const SYSTEM = { modelIsElsewhere: false } as UiSystem;

const STATUS: UiStatus = {
    toolVersion: "1.2.3",
    config: { state: "wrong", filePath: "/secret/config.json", problem: { what: "secret field", fix: "secret fix" } },
    projectsDir: "/secret/projects",
    docker: { state: "running", detail: "secret detail", servicesRunning: true, anyServiceRunning: true, sessions: 1 },
    model: { name: "gemma4:e4b", serverKind: "ollama", url: "http://secret:11434", answers: true, present: true },
    changedSinceLastUp: false,
};

const FAILED_CHECK: Job = {
    name: "quick-check",
    startedAt: "2026-12-30T09:00:00.000Z",
    finishedAt: "2026-12-30T09:01:00.000Z",
    succeeded: false,
    steps: ["secret step"],
    downloadPercent: null,
    checks: [{ name: "secret check", result: "fail", detail: "secret detail" }],
    problem: { what: "secret problem", fix: null },
};

let server: ViewServer;

beforeEach(() => {
    server = startViewServer({
        files: UI_FILES,
        password: PASSWORD,
        port: 0,
        readView: async () => makeView(STATUS, null, null, null),
        readSystem: async () => SYSTEM,
    });
});

afterEach(async () => {
    await server.stop();
});

interface Answer {
    status: number;
    headers: http.IncomingHttpHeaders;
    body: string;
}

// node:http instead of fetch, which does not let a test choose the Host header.
function send(method: string, path: string, headers: Record<string, string> = {}, body = ""): Promise<Answer> {
    return new Promise((resolve, reject) => {
        // node:http sends the body of a DELETE without its length. The server can then take that body for
        // the start of the next request on the same connection, and answers it with 400.
        const allHeaders = {
            Host: `192.168.1.20:${server.port}`,
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(body)),
            ...headers,
        };
        const request = http.request({ host: "127.0.0.1", port: server.port, method, path, headers: allHeaders }, (response) => {
            let text = "";
            response.setEncoding("utf8");
            response.on("data", (part: string) => {
                text += part;
            });
            response.on("end", () => {
                resolve({ status: response.statusCode ?? 0, headers: response.headers, body: text });
            });
        });
        request.on("error", reject);
        request.end(body);
    });
}

function logIn(password: unknown, headers: Record<string, string> = {}): Promise<Answer> {
    return send("POST", "/api/login", headers, JSON.stringify({ password }));
}

async function tokenHeaders(): Promise<Record<string, string>> {
    const answer = await logIn(PASSWORD);
    return { Authorization: `Bearer ${JSON.parse(answer.body).token}` };
}

test("the page loads without a password, but shows nothing of this computer", async () => {
    const page = await send("GET", "/");
    expect(page.status).toBe(200);
    expect(page.body).toContain('id="login-form"');
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    expect((await send("GET", "/view.js")).status).toBe(200);
    for (const path of ["/api/view", "/api/system"]) {
        expect((await send("GET", path)).status).toBe(401);
        expect((await send("GET", path, { Authorization: `Bearer ${PASSWORD}` })).status).toBe(401);
    }
});

test("the right password gives access, also as a phone types it", async () => {
    for (const password of [PASSWORD, "K7mp 3xqd 9wtr ", "k7mp3xqd9wtr"]) {
        expect((await logIn(password)).status).toBe(200);
    }
    for (const password of ["", "k7mp-3xqd-9wts", "k7mp", null, 5, [PASSWORD]]) {
        expect((await logIn(password)).status).toBe(401);
    }
    const headers = await tokenHeaders();
    expect(JSON.parse((await send("GET", "/api/view", headers)).body).status.toolVersion).toBe("1.2.3");
    expect(JSON.parse((await send("GET", "/api/system", headers)).body)).toEqual(SYSTEM);
});

test("after many wrong passwords the right one waits too, but who is in stays in", async () => {
    const headers = await tokenHeaders();
    for (let attempt = 0; attempt < 10; attempt += 1) {
        expect((await logIn("wrong")).status).toBe(401);
    }
    expect((await logIn(PASSWORD)).status).toBe(429);
    expect((await send("GET", "/api/view", headers)).status).toBe(200);
});

test("nothing can be changed, started, stopped or read besides the view, also with the token", async () => {
    const headers = await tokenHeaders();
    for (const path of ["/api/job", "/api/settings", "/api/rules", "/api/models/download", "/api/models/remove", "/api/jetbrains", "/api/docker/restart", "/api/docker/remove-builds", "/api/view", "/"]) {
        for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
            expect((await send(method, path, headers, '{"name": "stop"}')).status).toBe(405);
        }
    }
    for (const path of ["/api/job", "/api/settings", "/api/help", "/api/models", "/api/models/search?text=x", "/api/docker/log?id=x", "/api/docker/builds", "/api/folders", "/api/ollama"]) {
        expect((await send("GET", path, headers)).status).toBe(404);
    }
});

test("a request with the name of another site is refused", async () => {
    const headers = await tokenHeaders();
    for (const host of [`evil.example:${server.port}`, `192.168.1.20.evil.example:${server.port}`]) {
        expect((await send("GET", "/api/view", { ...headers, Host: host })).status).toBe(403);
        expect((await logIn(PASSWORD, { Host: host })).status).toBe(403);
    }
    expect((await logIn(PASSWORD, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await logIn(PASSWORD, { Origin: `http://192.168.1.20:${server.port}` })).status).toBe(200);
    expect((await logIn(PASSWORD, { "Content-Type": "text/plain" })).status).toBe(415);
});

test("an error does not tell another device its message", async () => {
    await server.stop();
    server = startViewServer({
        files: UI_FILES,
        password: PASSWORD,
        port: 0,
        readView: async () => {
            throw new Error("cannot read /secret/config.json");
        },
        readSystem: async () => SYSTEM,
    });
    const answer = await send("GET", "/api/view", await tokenHeaders());
    expect(answer.status).toBe(500);
    expect(answer.body).not.toContain("secret");
});

test("the view holds no paths, addresses or messages, and still gives the right headline", () => {
    const download = { name: "qwen3:8b", state: "running" as const, completedBytes: 1, totalBytes: 2, problem: "secret" };
    const view = makeView(STATUS, FAILED_CHECK, FAILED_CHECK, download);
    expect(JSON.stringify(view)).not.toContain("secret");
    expect(view.download?.name).toBe("qwen3:8b");
    expect(makeView(STATUS, null, null, { ...download, state: "failed" }).download).toBeNull();

    const config = { state: "right" as const, filePath: "/c.json", problem: null };
    for (const status of [STATUS, { ...STATUS, config }]) {
        const shared = makeView(status, FAILED_CHECK, FAILED_CHECK, null);
        const headline = describeSituation(shared.status, shared.job, shared.lastCheck).headline;
        expect(headline).toBe(describeSituation(status, FAILED_CHECK, FAILED_CHECK).headline);
    }
});

test("of a container, only its name and state are shared", () => {
    const container = { service: "relay", state: "running", id: "secret" };
    const shared = shareSystem({ ...SYSTEM, containers: [container] } as unknown as UiSystem);
    expect(shared.containers).toEqual([{ service: "relay", state: "running" }]);
    expect(shareSystem({ ...SYSTEM, containers: null }).containers).toBeNull();
});

// Every file that view.js loads, also through another file.
function filesOfViewPage(): string[] {
    const fileNames = ["view.js"];
    for (const fileName of fileNames) {
        const code = fs.readFileSync(path.resolve(import.meta.dir, "..", "ui", fileName), "utf8");
        for (const match of code.matchAll(/^import .*"\.\/(.+)";$/gm)) {
            if (!fileNames.includes(match[1])) {
                fileNames.push(match[1]);
            }
        }
    }
    return fileNames;
}

test("the page asks the server only for what it has, and no file that it shares asks for more", () => {
    const calls: string[] = [];
    for (const fileName of filesOfViewPage()) {
        const code = fs.readFileSync(path.resolve(import.meta.dir, "..", "ui", fileName), "utf8");
        for (const match of code.matchAll(/callServer\("([^"]+)"/g)) {
            calls.push(`${fileName} ${match[1]}`);
        }
    }
    expect(calls.toSorted()).toEqual(["view.js /api/login", "view.js /api/system", "view.js /api/view"]);
});

test("each start makes another password that is easy to type", () => {
    const passwords = Array.from({ length: 50 }, makePassword);
    expect(new Set(passwords).size).toBe(50);
    for (const password of passwords) {
        expect(password).toMatch(/^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
    }
});

test("the addresses are those of the network, not of Docker or this computer itself", () => {
    const entry = (address: string, internal = false) => ({ address, internal, family: "IPv4" }) as NetworkInterfaceInfo;
    const interfaces = {
        lo: [entry("127.0.0.1", true)],
        eth0: [entry("192.168.1.20"), { ...entry("fe80::1"), family: "IPv6" } as NetworkInterfaceInfo],
        docker0: [entry("172.17.0.1")],
        "br-123": [entry("172.18.0.1")],
    };
    expect(networkAddresses(interfaces)).toEqual(["192.168.1.20"]);
});

test("under WSL the command says how Windows lets the other devices through", () => {
    const access = { runsInWsl: false, isMirrored: false, addresses: ["192.168.1.20"], port: 8377 };
    expect(describeViewAccess(access)).toBe("    open there: http://192.168.1.20:8377/");
    expect(describeViewAccess({ ...access, addresses: [] })).toContain("no network address");

    const mirrored = describeViewAccess({ ...access, runsInWsl: true, isMirrored: true });
    expect(mirrored).toContain("http://192.168.1.20:8377/");
    expect(mirrored).toContain("New-NetFirewallHyperVRule");
    expect(mirrored).not.toContain("portproxy");

    const behindWindows = describeViewAccess({ ...access, runsInWsl: true, addresses: ["172.28.5.6"] });
    expect(behindWindows).toContain("listenport=8377 connectaddress=172.28.5.6 connectport=8377");
    expect(behindWindows).toContain("-Profile Private -RemoteAddress LocalSubnet");
    expect(behindWindows).not.toContain("http://172.28.5.6");
});

test("the network mode of WSL comes from wslinfo", () => {
    const wslHost = { ...linuxHost, env: { ...linuxHost.env, WSL_DISTRO_NAME: "Ubuntu" } };
    expect(readsMirroredNetwork(wslHost, () => ({ status: 0, stdout: "mirrored\n", stderr: "" }))).toBe(true);
    expect(readsMirroredNetwork(wslHost, () => ({ status: 0, stdout: "nat\n", stderr: "" }))).toBe(false);
    expect(readsMirroredNetwork(wslHost, () => ({ status: 127, stdout: "", stderr: "ENOENT" }))).toBe(false);
    expect(readsMirroredNetwork(linuxHost, () => ({ status: 0, stdout: "mirrored\n", stderr: "" }))).toBe(false);
});
