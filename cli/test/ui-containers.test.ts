import { expect, test } from "bun:test";
import { parseConfig } from "../src/config.ts";
import type { CommandResult } from "../src/process-runner.ts";
import { listContainers, parseContainers, parseLog, readContainerLog, restartContainer } from "../src/ui/containers.ts";
import { searchLog } from "../ui/system-text.js";
import { linuxHost } from "./hosts.ts";

const LOOPBACK_PORT = '{"11434/tcp":[{"HostIp":"127.0.0.1","HostPort":"11434"}]}';
const OPEN_PORT = '{"11434/tcp":[{"HostIp":"","HostPort":"11434"}]}';

const configValue = {
    projectsDir: "/srv/projects",
    model: { serverKind: "ollama", port: 11434, name: "agent", contextTokens: 32768, ollamaBase: "gemma4:e4b" },
    tunnel: null,
    rulesFile: null,
    timeZone: "UTC",
};
const config = parseConfig(configValue, "config.json", linuxHost);

const INSPECTED = [
    "r1\texited\tlocal-llm-relay\tnull\t=local-llm\t=relay",
    "a1\trunning\tlocal-llm-opencode\tnull\t=local-llm\t=opencode",
    `o1\trunning\tollama/ollama:0.40.22\t${LOOPBACK_PORT}\t=\t=`,
    `o2\texited\tollama/ollama\t${OPEN_PORT}\t=my-stack\t=ollama`,
    "w1\trunning\tnginx\tnull\t=webshop\t=relay",
    `w2\trunning\tpostgres\t${LOOPBACK_PORT}\t=\t=`,
].join("\n");

// Answers as Docker with the containers above, and remembers the other commands.
function fakeDocker(commands: string[]): (command: string, args: string[]) => Promise<CommandResult> {
    return async (_command, args) => {
        if (args[0] === "ps") {
            return { status: 0, stdout: "r1\na1\no1\no2\nw1\nw2\n", stderr: "" };
        }
        if (args[0] === "inspect") {
            return { status: 0, stdout: INSPECTED, stderr: "" };
        }
        commands.push(args.join(" "));
        return { status: 0, stdout: "2026-12-30T17:57:50.000000000Z first\n", stderr: "2026-12-30T17:57:51.000000000Z \u001b[31mbroken\u001b[0m\n" };
    };
}

test("only the containers of Local-LLM and the Ollama container that up would start are listed", () => {
    expect(parseContainers(INSPECTED, config)).toEqual([
        { id: "o1", service: "ollama", state: "running", canRestart: true },
        { id: "a1", service: "opencode", state: "running", canRestart: false },
        { id: "r1", service: "relay", state: "exited", canRestart: true },
    ]);
    expect(parseContainers(INSPECTED, null).map((container) => container.id)).toEqual(["a1", "r1"]);
    const otherServer = { ...config, model: { ...config.model, serverKind: "openai-compatible" as const } };
    expect(parseContainers(INSPECTED, otherServer).map((container) => container.id)).toEqual(["a1", "r1"]);
});

test("Docker without containers, and Docker that is off", async () => {
    expect(await listContainers(config, async () => ({ status: 0, stdout: "\n", stderr: "" }))).toEqual([]);
    expect(await listContainers(config, async () => ({ status: 1, stdout: "", stderr: "off" }))).toBeNull();
});

test("a container of Local-LLM restarts, and no other one", async () => {
    const commands: string[] = [];
    await restartContainer("r1", config, fakeDocker(commands));
    await restartContainer("o1", config, fakeDocker(commands));
    for (const id of ["a1", "o2", "w1", "w2", "unknown", "--all", ""]) {
        await expect(restartContainer(id, config, fakeDocker(commands))).rejects.toThrow("not one that local-llm manages");
        await expect(readContainerLog(id, config, fakeDocker(commands))).rejects.toThrow("not one that local-llm manages");
    }
    expect(commands).toEqual(["restart r1", "restart o1"]);
});

test("the log is read with times, which the page does not show", async () => {
    const commands: string[] = [];
    const log = await readContainerLog("r1", config, fakeDocker(commands));
    expect(log).toEqual({ text: "first\nbroken", leavesOutStatusRequests: false });
    expect(commands).toEqual(["logs --timestamps --tail 10000 r1"]);
});

test("the log has the lines of both outputs in order, without the requests for the state of Ollama", () => {
    const lines = [
        '2026-12-30T17:57:50.100000000Z [GIN] 2026/12/30 - 17:57:50 | 200 |  2.11ms |  172.17.0.1 | GET      "/api/tags"',
        '2026-12-30T17:57:52.100000000Z [GIN] 2026/12/30 - 17:57:52 | 200 |  3.2s |  172.17.0.1 | POST     "/v1/chat/completions"',
        '2026-12-30T17:57:55.100000000Z [GIN] 2026/12/30 - 17:57:55 | 500 |  2.11ms |  172.17.0.1 | GET      "/api/ps"',
        "",
        "2026-12-30T17:57:40.100000000Z listening",
        "2026-12-30T17:57:53.100000000Z   out of memory",
    ];
    const log = parseLog(lines.join("\n"));
    expect(log.leavesOutStatusRequests).toBe(true);
    const shownLines = log.text.split("\n");
    expect(shownLines[0]).toBe("listening");
    expect(shownLines[1]).toContain("/v1/chat/completions");
    expect(shownLines[2]).toBe("  out of memory");
    expect(shownLines[3]).toContain("| 500 |");
    expect(shownLines.length).toBe(4);
});

test("a long log shows its last lines", () => {
    const lines = Array.from({ length: 2050 }, (_value, index) => `2026-12-30T17:57:50.${String(index).padStart(9, "0")}Z line ${index}`);
    const shownLines = parseLog(lines.join("\n")).text.split("\n");
    expect(shownLines.length).toBe(2000);
    expect(shownLines.at(-1)).toBe("line 2049");
});

test("a search in the log keeps the lines with that text, in any letter case", () => {
    const text = "Listening on port\nlevel=WARN low memory\nlevel=INFO [memory] free";
    expect(searchLog(text, " MEMORY ")).toEqual({ text: "level=WARN low memory\nlevel=INFO [memory] free", summary: "2 van 3 regels" });
    expect(searchLog(text, "[mem")).toEqual({ text: "level=INFO [memory] free", summary: "1 van 3 regels" });
    expect(searchLog(text, "gpu")).toEqual({ text: "", summary: "Niets gevonden" });
    expect(searchLog(text, "  ")).toEqual({ text, summary: "" });
});
