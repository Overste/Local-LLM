import { expect, test } from "bun:test";
import fs from "node:fs";
import { DEFAULT_HARNESS_SETTINGS, parseConfig, type HarnessConfig } from "../src/config.ts";
import { renderAgentFile, renderOpencodeConfig, renderTemplate } from "../src/render.ts";
import { linuxHost } from "./hosts.ts";

function configWithName(name: string): HarnessConfig {
    return parseConfig(
        {
            projectsDir: "/home/ann/Projects",
            model: { serverKind: "ollama", port: 11434, name, contextTokens: 65536, ollamaBase: "qwen3:8b", sampling: {}, keepAliveMinutes: null, reasoningEffort: null, draftTokens: null },
            tunnel: null,
            rulesFile: null,
            timeZone: "Europe/Amsterdam",
            languages: [],
            testCommands: {},
            projectRules: {},
            protectedFiles: [],
            packages: [],
            profile: null,
            profiles: {},
            harness: DEFAULT_HARNESS_SETTINGS,
        },
        "test",
        linuxHost,
    );
}

const template = fs.readFileSync("../opencode/opencode.json.tmpl", "utf8");

test("renderTemplate leaves unknown placeholders alone", () => {
    expect(renderTemplate("${A} ${B}", { A: "1" })).toBe("1 ${B}");
});

test("the OpenCode config is valid JSON with the model and the reduced context", () => {
    const rendered = JSON.parse(renderOpencodeConfig(template, configWithName('qwen"3:8b')));
    expect(rendered.model).toBe('ollama/qwen"3:8b');
    expect(rendered.enabled_providers).toEqual(["ollama"]);
    expect(rendered.provider.ollama.options.baseURL).toBe("http://ollama:11434/v1");
    expect(rendered.provider.ollama.models['qwen"3:8b'].limit.context).toBe(49152);
});

test("the display name shows the Ollama base", () => {
    const rendered = JSON.parse(renderOpencodeConfig(template, configWithName("agent")));
    expect(rendered.provider.ollama.models.agent.name).toBe("agent (qwen3:8b)");
});

test("the display name is only the name without an Ollama base", () => {
    const config = configWithName("agent");
    config.model.ollamaBase = null;
    const rendered = JSON.parse(renderOpencodeConfig(template, config));
    expect(rendered.provider.ollama.models.agent.name).toBe("agent");
});

test("each request asks Ollama to keep the model loaded for the time in the config", () => {
    const config = configWithName("agent");
    config.model.keepAliveMinutes = 30;
    const rendered = JSON.parse(renderOpencodeConfig(template, config));
    expect(rendered.provider.ollama.models.agent.options).toEqual({ keep_alive: "30m" });
});

test("each request names how long the model thinks, also for another server than Ollama", () => {
    const config = configWithName("agent");
    config.model.reasoningEffort = "none";
    config.model.serverKind = "openai-compatible";
    const rendered = JSON.parse(renderOpencodeConfig(template, config));
    expect(rendered.provider.ollama.models.agent.options).toEqual({ reasoningEffort: "none" });
});

test("without keepAliveMinutes, or for another server than Ollama, the requests name no time", () => {
    const config = configWithName("agent");
    const withoutTime = JSON.parse(renderOpencodeConfig(template, config));
    expect(withoutTime.provider.ollama.models.agent.options).toEqual({});

    config.model.keepAliveMinutes = 30;
    config.model.serverKind = "openai-compatible";
    const otherServer = JSON.parse(renderOpencodeConfig(template, config));
    expect(otherServer.provider.ollama.models.agent.options).toEqual({});
});

test("the OpenCode config takes the tool output, answer and context limits from harness", () => {
    const config = configWithName("agent");
    const harness = { ...config.harness, toolOutputLines: 800, toolOutputBytes: 32768, outputTokens: 8192, contextShare: 0.5 };
    const rendered = JSON.parse(renderOpencodeConfig(template, { ...config, harness }));
    expect(rendered.tool_output).toEqual({ max_lines: 800, max_bytes: 32768 });
    expect(rendered.provider.ollama.models.agent.limit).toEqual({ context: 32768, output: 8192 });
});

test("OpenCode keeps the part of the context free that summarizeAt leaves, also with a large context", () => {
    const config = configWithName("agent");
    expect(JSON.parse(renderOpencodeConfig(template, config)).compaction).toEqual({ buffer: "15%" });
    const harness = { ...config.harness, summarizeAt: 0.7 };
    expect(JSON.parse(renderOpencodeConfig(template, { ...config, harness })).compaction).toEqual({ buffer: "30%" });
});

test("renderAgentFile sets only the steps line of an agent", () => {
    const config = configWithName("agent");
    const harness = { ...config.harness, steps: { ...config.harness.steps, explore: 60 } };
    const agentFile = "---\ndescription: x\nsteps: 30\npermissions:\n  - { action: edit }\n---\nYou search.\n";
    expect(renderAgentFile("explore.md", agentFile, { ...config, harness })).toBe(agentFile.replace("steps: 30", "steps: 60"));
    expect(renderAgentFile("notes.txt", "steps: 30", { ...config, harness })).toBe("steps: 30");
    expect(() => renderAgentFile("build.md", "no front matter", config)).toThrow(/no "steps:" line/);
});

test("each embedded agent file has a steps line that renderAgentFile can set", () => {
    const config = configWithName("agent");
    for (const name of ["build", "plan", "explore", "review"]) {
        const agentFile = fs.readFileSync(`../opencode/config/agents/${name}.md`, "utf8");
        expect(renderAgentFile(`${name}.md`, agentFile, config)).toContain("\nsteps: ");
    }
});

test("the build agent hears whether the review starts by itself", () => {
    const config = configWithName("agent");
    const agentFile = fs.readFileSync("../opencode/config/agents/build.md", "utf8");
    const renderWith = (when: "agent-decides" | "always" | "never") => {
        const harness = { ...config.harness, review: { ...config.harness.review, when } };
        return renderAgentFile("build.md", agentFile, { ...config, harness });
    };
    expect(renderWith("agent-decides")).toContain("5. Review. Call the `review` subagent");
    expect(renderWith("always")).toContain("it starts by itself when you are done\n   with a change, and you get its result.\n6. Report.");
    expect(renderWith("never")).toContain("unless the user asks for a review.\n6. Report.");
});

test("a model of its own for the review stands in the OpenCode config and in review.md", () => {
    const config = configWithName("agent");
    config.model.reasoningEffort = "high";
    const reviewFile = "---\nsteps: 20\npermissions: []\n---\nYou review.\n";
    expect(renderAgentFile("review.md", reviewFile, config)).toBe(reviewFile);

    config.harness = { ...config.harness, review: { ...config.harness.review, model: "qwen3.5:9b" } };
    const models = JSON.parse(renderOpencodeConfig(template, config)).provider.ollama.models;
    expect(Object.keys(models)).toEqual(["agent", "agent-review"]);
    expect(models["agent-review"]).toEqual({ name: "agent-review (qwen3.5:9b)", options: {}, limit: models.agent.limit });
    expect(renderAgentFile("review.md", reviewFile, config)).toContain('steps: 20\nmodel: "ollama/agent-review"\n');

    config.model.serverKind = "openai-compatible";
    expect(renderAgentFile("review.md", reviewFile, config)).toContain('model: "ollama/qwen3.5:9b"');
});
