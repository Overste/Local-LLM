import { expect, test } from "bun:test";
import { checkInstallAnswers, modelsForAgent } from "../src/ui/install.ts";
import type { CommandResult } from "../src/process-runner.ts";
import { linuxHost } from "./hosts.ts";

const noNetworkDrive = (): CommandResult => ({ status: 1, stdout: "", stderr: "" });

test("answers that setup accepts have no problems", () => {
    const answers = { projectsDir: "~/Projects", modelName: "gemma4:e4b" };
    expect(checkInstallAnswers(linuxHost, answers, noNetworkDrive)).toEqual([]);
});

test("each wrong answer is named by its field", () => {
    const answers = { projectsDir: "/etc/projects", modelName: "kimi-k2.6:cloud" };
    const problems = checkInstallAnswers(linuxHost, answers, noNetworkDrive);
    expect(problems.map((problem) => problem.field)).toEqual(["projectsDir", "model"]);
    expect(problems[0]?.what).toContain("system folder");
    expect(problems[1]?.what).toContain("ollama.com");
});

test("a projects folder must be a full path", () => {
    const problems = checkInstallAnswers(linuxHost, { projectsDir: "projects", modelName: "gemma4:e4b" }, noNetworkDrive);
    expect(problems[0]?.what).toContain("not an absolute path");
});

test("the page offers no model that setup built itself, and none for embeddings", () => {
    const onServer = [
        { name: "agent:latest", sizeBytes: 5_000_000_000 },
        { name: "nomic-embed-text:latest", sizeBytes: 300_000_000 },
        { name: "qwen3.5:9b", sizeBytes: 6_600_000_000 },
    ];
    expect(modelsForAgent(onServer)).toEqual([{ name: "qwen3.5:9b", gigabytes: 6.6 }]);
});
