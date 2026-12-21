import { expect, test } from "bun:test";
import fs from "node:fs";
import { parseConfig, type HarnessConfig } from "../src/config.ts";
import { renderOpencodeConfig, renderTemplate } from "../src/render.ts";
import { linuxHost } from "./hosts.ts";

function configWithName(name: string): HarnessConfig {
    return parseConfig(
        {
            projectsDir: "/home/ann/Projects",
            model: { serverKind: "ollama", port: 11434, name, contextTokens: 65536, ollamaBase: "qwen3:8b" },
            tunnel: null,
            rulesFile: null,
            timeZone: "Europe/Amsterdam",
            languages: [],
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
