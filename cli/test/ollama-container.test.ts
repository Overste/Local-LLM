import { expect, test } from "bun:test";
import { DEFAULT_HARNESS_SETTINGS, type HarnessConfig } from "../src/config.ts";
import { startStoppedOllamaContainer, stoppedOllamaContainers } from "../src/ollama-container.ts";
import type { CommandResult, CommandRunner } from "../src/process-runner.ts";
import { catchHarnessError } from "./hosts.ts";

const LOOPBACK_PORT = '{"11434/tcp":[{"HostIp":"127.0.0.1","HostPort":"11434"}]}';
const OLLAMA_LINE = `/ollama-model-server\tollama/ollama:0.40.18\t${LOOPBACK_PORT}`;

const config: HarnessConfig = {
    projectsDir: "/home/ann/Projects",
    model: { serverKind: "ollama", port: 11434, name: "agent", contextTokens: 32768, ollamaBase: "gemma4:e4b", sampling: {}, keepAliveMinutes: null, reasoningEffort: null, draftTokens: null },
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

interface FakeDocker {
    runner: CommandRunner;
    started: string[];
}

function fakeDocker(inspectLines: string[], startStatus: number): FakeDocker {
    const started: string[] = [];
    const runner: CommandRunner = (_command, args): CommandResult => {
        if (args[0] === "ps") {
            const ids = inspectLines.map((_line, index) => `id${index}`);
            return { status: 0, stdout: `${ids.join("\n")}\n`, stderr: "" };
        }
        if (args[0] === "inspect") {
            return { status: 0, stdout: `${inspectLines.join("\n")}\n`, stderr: "" };
        }
        started.push(args.join(" "));
        return { status: startStatus, stdout: "", stderr: "no GPU" };
    };
    return { runner, started };
}

test("finds only a stopped Ollama container that publishes the port on this computer", () => {
    const docker = fakeDocker([
        OLLAMA_LINE,
        `/other-port\tollama/ollama\t{"11434/tcp":[{"HostIp":"127.0.0.1","HostPort":"11500"}]}`,
        `/open-to-network\tollama/ollama:latest\t{"11434/tcp":[{"HostIp":"","HostPort":"11434"}]}`,
        `/local-llm-tunnel-1\tlocal-llm-tunnel\t${LOOPBACK_PORT}`,
        "/no-ports\tollama/ollama\tnull",
    ], 0);
    expect(stoppedOllamaContainers(11434, docker.runner)).toEqual(["ollama-model-server"]);
});

test("starts the one container that fits", () => {
    const docker = fakeDocker([OLLAMA_LINE], 0);
    startStoppedOllamaContainer(config, docker.runner);
    expect(docker.started).toEqual(["start ollama-model-server"]);
});

test("starts none when several fit, or when the model is on another machine or server", () => {
    const several = fakeDocker([OLLAMA_LINE, OLLAMA_LINE.replace("/ollama-model-server", "/second")], 0);
    startStoppedOllamaContainer(config, several.runner);
    expect(several.started).toEqual([]);

    const single = fakeDocker([OLLAMA_LINE], 0);
    const tunnel = { sshHost: "ann@gpu-pc", sshKey: "/home/ann/.ssh/key", useAgent: false, remotePort: null };
    startStoppedOllamaContainer({ ...config, tunnel }, single.runner);
    startStoppedOllamaContainer({ ...config, model: { ...config.model, serverKind: "openai-compatible" } }, single.runner);
    expect(single.started).toEqual([]);
});

test("a failed start names the container and Docker's reason", () => {
    const docker = fakeDocker([OLLAMA_LINE], 1);
    const error = catchHarnessError(() => startStoppedOllamaContainer(config, docker.runner));
    expect(error.what).toContain("docker start ollama-model-server");
    expect(error.what).toContain("no GPU");
});
