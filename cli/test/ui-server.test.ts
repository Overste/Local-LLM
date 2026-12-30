import { afterEach, beforeEach, expect, test } from "bun:test";
import http from "node:http";
import { UI_FILES } from "../src/generated/assets.ts";
import { HarnessError } from "../src/output.ts";
import { JobRunner } from "../src/ui/job.ts";
import { readHelp } from "../src/ui/help.ts";
import type { UiInstall } from "../src/ui/install.ts";
import { ModelManager } from "../src/ui/models.ts";
import { OtherComputer } from "../src/ui/other-computer.ts";
import { startUiServer, type UiServer } from "../src/ui/server.ts";
import type { UiStatus } from "../src/ui/status.ts";
import type { UiSystem } from "../src/ui/system.ts";
import { linuxHost } from "./hosts.ts";

const TOKEN = "the-right-token";
const SYSTEM = { modelIsElsewhere: false } as UiSystem;
const STATUS = { toolVersion: "1.2.3" } as UiStatus;

const INSTALL = { projectsDir: "/home/ann/Projects" } as UiInstall;

let jetBrainsWrites = 0;
let savedChanges: unknown[] = [];

let server: UiServer;
let startedCommands: string[][] = [];
let dockerCalls: string[] = [];

beforeEach(() => {
    startedCommands = [];
    dockerCalls = [];
    savedChanges = [];
    jetBrainsWrites = 0;
    const jobs = new JobRunner((args) => {
        startedCommands.push(args);
        return new Promise(() => {});
    });
    server = startUiServer({
        files: UI_FILES,
        token: TOKEN,
        jobs,
        readStatus: async () => STATUS,
        models: new ModelManager(linuxHost, () => ({ status: 1, stdout: "", stderr: "" })),
        otherComputer: new OtherComputer(linuxHost, () => ({ status: 1, stdout: "", stderr: "" })),
        readSystem: async () => SYSTEM,
        docker: {
            restartContainer: async (id) => {
                dockerCalls.push(`restart ${id}`);
            },
            readContainerLog: async (id) => ({ text: `log of ${id}`, leavesOutStatusRequests: false }),
            readBuilds: async () => ({ oldBuilds: [], unusedCacheBytes: 5 }),
            removeBuilds: async (ids) => {
                dockerCalls.push(`remove ${ids.join()}`);
            },
        },
        readOllama: () => ({ place: "unknown", containerName: null, values: {} }),
        readHelp: () => readHelp(linuxHost),
        listFolder: (path) => ({ path: path ?? "/home/ann", parent: "/home", folders: [], files: [] }),
        readSettings: async () => {
            throw new HarnessError("the config is broken", "repair it");
        },
        saveRules: () => {},
        addToJetBrains: () => {
            jetBrainsWrites += 1;
            return { backupPath: "/home/ann/.jetbrains/acp.json.backup-1" };
        },
        readInstall: async () => INSTALL,
        checkInstall: (answers) => (answers.projectsDir === "/etc" ? [{ field: "projectsDir", what: "refused", fix: null }] : []),
        saveSettings: (changes) => {
            savedChanges.push(...changes);
            return { saved: true, warnings: [], needsUp: false };
        },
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
function send(method: string, path: string, headers: Record<string, string>, body = ""): Promise<Answer> {
    return new Promise((resolve, reject) => {
        const request = http.request({ host: "127.0.0.1", port: server.port, method, path, headers }, (response) => {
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

function rightHeaders(): Record<string, string> {
    return { Host: `127.0.0.1:${server.port}`, Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };
}

test("the page and its files load without a token, and only from this server", async () => {
    for (const path of ["/", "/app.js", "/docker-page.js", "/elements.js", "/help-page.js", "/install-form.js", "/install-text.js", "/language.js", "/cookies.js", "/info.js", "/path-chooser.js", "/theme.js", "/language-page.js", "/texts-en.js", "/models-page.js", "/models-text.js", "/ollama-text.js", "/server.js", "/settings-form.js", "/settings-page.js", "/situation.js", "/system-page.js", "/system-text.js", "/texts.js", "/style.css", "/icon.svg"]) {
        const answer = await send("GET", path, { Host: `localhost:${server.port}` });
        expect(answer.status).toBe(200);
        expect(answer.headers["content-security-policy"]).toContain("default-src 'none'");
        expect(answer.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
        expect(answer.headers["cache-control"]).toBe("no-store");
    }
    expect((await send("GET", "/../package.json", rightHeaders())).status).toBe(404);
});

test("the status needs the token", async () => {
    const host = `127.0.0.1:${server.port}`;
    expect((await send("GET", "/api/status", { Host: host })).status).toBe(401);
    expect((await send("GET", "/api/status", { Host: host, Authorization: "Bearer wrong" })).status).toBe(401);
    expect((await send("GET", `/api/status?token=${TOKEN}`, { Host: host })).status).toBe(401);

    const answer = await send("GET", "/api/status", rightHeaders());
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual(STATUS);

    expect((await send("GET", "/api/system", { Host: host })).status).toBe(401);
    expect(JSON.parse((await send("GET", "/api/system", rightHeaders())).body)).toEqual(SYSTEM);
    expect((await send("GET", "/api/ollama", { Host: host })).status).toBe(401);
    expect(JSON.parse((await send("GET", "/api/ollama", rightHeaders())).body).ollama.place).toBe("unknown");
    expect((await send("GET", "/api/folders?path=/srv", { Host: host })).status).toBe(401);
    expect(JSON.parse((await send("GET", "/api/folders?path=/srv", rightHeaders())).body).path).toBe("/srv");
});

test("a request with the name of another site is refused, also with the token", async () => {
    for (const host of [`evil.example:${server.port}`, "127.0.0.1", `127.0.0.1:${server.port + 1}`]) {
        expect((await send("GET", "/api/status", { ...rightHeaders(), Host: host })).status).toBe(403);
        expect((await send("GET", "/", { Host: host })).status).toBe(403);
    }
    for (const origin of ["https://evil.example", "null", `http://127.0.0.1:${server.port + 1}`]) {
        expect((await send("POST", "/api/job", { ...rightHeaders(), Origin: origin }, '{"name": "stop"}')).status).toBe(403);
    }
    expect(startedCommands).toEqual([]);
});

test("a job starts by its name, one at a time", async () => {
    const headers = { ...rightHeaders(), Origin: `http://127.0.0.1:${server.port}` };
    expect((await send("POST", "/api/job", headers, '{"name": "start"}')).status).toBe(202);
    expect((await send("POST", "/api/job", headers, '{"name": "stop"}')).status).toBe(409);
    expect(startedCommands).toEqual([["up"]]);

    const answer = JSON.parse((await send("GET", "/api/job", headers)).body);
    expect(answer.job.name).toBe("start");
    expect(answer.job.finishedAt).toBeNull();
    expect(answer.lastCheck).toBeNull();
});

test("a wrong job starts nothing", async () => {
    const headers = rightHeaders();
    for (const body of ['{"name": "exec"}', '{"name": ["start"]}', "[]", "null", "{", ""]) {
        expect((await send("POST", "/api/job", headers, body)).status).toBe(400);
    }
    expect((await send("POST", "/api/job", { ...headers, "Content-Type": "text/plain" }, '{"name": "start"}')).status).toBe(415);
    expect((await send("POST", "/api/job", { ...headers, Authorization: "" }, '{"name": "start"}')).status).toBe(401);
    expect((await send("POST", "/api/job", headers, `{"name": "${"x".repeat(70_000)}"}`)).status).toBe(413);
    expect(startedCommands).toEqual([]);
});

test("only a request with the token counts as use", async () => {
    const before = server.lastUsedAt();
    await Bun.sleep(5);
    await send("GET", "/", { Host: `127.0.0.1:${server.port}` });
    await send("GET", "/api/job", { Host: `127.0.0.1:${server.port}` });
    expect(server.lastUsedAt()).toBe(before);
    await send("GET", "/api/job", rightHeaders());
    expect(server.lastUsedAt()).toBeGreaterThan(before);
});

test("settings are saved only as a list of fields, and never those of the tunnel", async () => {
    const headers = rightHeaders();
    const change = { field: "model.port", value: 1234 };
    expect((await send("POST", "/api/settings", headers, JSON.stringify({ changes: [change] }))).status).toBe(200);
    expect(savedChanges).toEqual([change]);

    const tunnelChanges = [{ field: "tunnel", value: null }, { field: "tunnel.sshHost", value: "evil" }];
    for (const changes of [undefined, {}, ["model.port"], [{ field: "model.port" }], ...tunnelChanges.map((tunnelChange) => [change, tunnelChange])]) {
        expect((await send("POST", "/api/settings", headers, JSON.stringify({ changes }))).status).toBe(400);
    }
    expect((await send("POST", "/api/settings", { ...headers, Authorization: "" }, JSON.stringify({ changes: [change] }))).status).toBe(401);
    expect(savedChanges).toEqual([change]);
});

test("a config that cannot be read gives its error and fix", async () => {
    const answer = await send("GET", "/api/settings", rightHeaders());
    expect(answer.status).toBe(500);
    expect(JSON.parse(answer.body).error).toBe("error: the config is broken\n  fix: repair it");
});

test("a wrong name of a model is refused before Ollama sees it", async () => {
    const headers = rightHeaders();
    for (const name of ["", "../etc", "a b", "http://evil.example/x", "-x", "a:b:c", 5, null]) {
        expect((await send("POST", "/api/models/download", headers, JSON.stringify({ name }))).status).toBe(400);
        expect((await send("POST", "/api/models/remove", headers, JSON.stringify({ name }))).status).toBe(400);
    }
    expect((await send("GET", "/api/models/remove", headers)).status).toBe(404);
    expect((await send("GET", "/api/models", { Host: headers.Host })).status).toBe(401);
});

test("an installation starts with right answers only", async () => {
    const headers = rightHeaders();
    expect(JSON.parse((await send("GET", "/api/install", headers)).body)).toEqual(INSTALL);
    expect((await send("GET", "/api/install", { Host: headers.Host })).status).toBe(401);

    const answers = { projectsDir: "/srv/work", modelName: "gemma4:e4b" };
    const wrongAnswers = [undefined, {}, { projectsDir: "/srv/work" }, { ...answers, modelName: "--yes" }, { ...answers, projectsDir: 5 }];
    for (const wrong of wrongAnswers) {
        expect((await send("POST", "/api/install", headers, JSON.stringify({ answers: wrong }))).status).toBe(400);
    }

    const refused = await send("POST", "/api/install", headers, JSON.stringify({ answers: { ...answers, projectsDir: "/etc" } }));
    expect(JSON.parse(refused.body)).toEqual({ started: false, errors: [{ field: "projectsDir", what: "refused", fix: null }] });
    expect(startedCommands).toEqual([]);

    const started = await send("POST", "/api/install", headers, JSON.stringify({ answers }));
    expect(JSON.parse(started.body)).toEqual({ started: true });
    expect(startedCommands).toEqual([["setup", "--yes", "--projects-dir=/srv/work", "--model=gemma4:e4b"]]);
    expect((await send("POST", "/api/install", headers, JSON.stringify({ answers }))).status).toBe(409);
});

test("the page restarts a container and removes builds, but not while a job runs", async () => {
    const headers = rightHeaders();
    expect(JSON.parse((await send("GET", "/api/docker/builds", headers)).body)).toEqual({ oldBuilds: [], unusedCacheBytes: 5 });
    expect(JSON.parse((await send("GET", "/api/docker/log?id=aaa", headers)).body)).toEqual({ text: "log of aaa", leavesOutStatusRequests: false });
    expect((await send("POST", "/api/docker/restart", headers, '{"id": "aaa"}')).status).toBe(200);
    expect((await send("POST", "/api/docker/remove-builds", headers, '{"ids": ["b", "c"]}')).status).toBe(200);
    expect(dockerCalls).toEqual(["restart aaa", "remove b,c"]);

    expect((await send("POST", "/api/docker/restart", headers, '{"id": 1}')).status).toBe(400);
    expect((await send("POST", "/api/docker/remove-builds", headers, '{"ids": "b"}')).status).toBe(400);
    expect((await send("POST", "/api/docker/restart", { ...headers, Authorization: "" }, '{"id": "aaa"}')).status).toBe(401);
    expect((await send("GET", "/api/docker/volumes", headers)).status).toBe(404);

    expect((await send("POST", "/api/job", headers, '{"name": "rebuild"}')).status).toBe(202);
    expect(startedCommands).toEqual([["rebuild"]]);
    expect((await send("POST", "/api/docker/restart", headers, '{"id": "aaa"}')).status).toBe(409);
    expect((await send("POST", "/api/docker/remove-builds", headers, '{"ids": ["b"]}')).status).toBe(409);
    expect(dockerCalls.length).toBe(2);
});

test("the file of JetBrains changes only after a request with the token", async () => {
    const headers = rightHeaders();
    expect((await send("POST", "/api/help/jetbrains", { ...headers, Authorization: "" }, "{}")).status).toBe(401);
    expect((await send("POST", "/api/help/jetbrains", { ...headers, "Content-Type": "text/plain" }, "{}")).status).toBe(415);
    expect((await send("GET", "/api/help/jetbrains", headers)).status).toBe(404);
    expect(jetBrainsWrites).toBe(0);

    const answer = await send("POST", "/api/help/jetbrains", headers, "{}");
    expect(JSON.parse(answer.body)).toEqual({ backupPath: "/home/ann/.jetbrains/acp.json.backup-1" });
    expect(jetBrainsWrites).toBe(1);
});
