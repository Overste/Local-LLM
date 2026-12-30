import { AGENT_NAMES, opencodeContextTokens, reviewModelName, type HarnessConfig } from "./config.ts";

// Replaces ${KEY} for the given keys only. Every other ${...} stays as it is.
export function renderTemplate(template: string, values: Record<string, string>): string {
    let rendered = template;
    for (const [key, value] of Object.entries(values)) {
        rendered = rendered.replaceAll("${" + key + "}", () => value);
    }
    return rendered;
}

// The inside of a JSON string literal, without the surrounding quotes.
function escapeForJsonString(value: string): string {
    return JSON.stringify(value).slice(1, -1);
}

// OpenCode sends these fields along with each request to the model.
function modelRequestOptions(config: HarnessConfig): Record<string, string> {
    const options: Record<string, string> = {};
    const { keepAliveMinutes, reasoningEffort, serverKind } = config.model;
    if (serverKind === "ollama" && keepAliveMinutes !== null) {
        options.keep_alive = `${keepAliveMinutes}m`;
    }
    if (reasoningEffort !== null) {
        // OpenCode's name for it. The request holds reasoning_effort.
        options.reasoningEffort = reasoningEffort;
    }
    return options;
}

// Adds the model of the review agent next to the one of the other agents, with the same limits. It
// gets no model.reasoningEffort: that value is for the other model, and this one may not know it.
function addReviewModel(renderedConfig: string, config: HarnessConfig, reviewModel: string): string {
    const opencodeConfig = JSON.parse(renderedConfig);
    const models = opencodeConfig.provider.ollama.models;
    const { reasoningEffort: _reasoningEffort, ...options } = modelRequestOptions(config);
    models[reviewModel] = {
        name: `${reviewModel} (${config.harness.review.model})`,
        options,
        limit: models[config.model.name].limit,
    };
    return `${JSON.stringify(opencodeConfig, null, 2)}\n`;
}

// OpenCode wants the part that stays free. Without a value it keeps at least 16,000 tokens free from a
// context of 32,000 tokens, so a larger context would be summarized sooner than a smaller one.
function compactionBuffer(config: HarnessConfig): string {
    const freePercent = (1 - config.harness.summarizeAt) * 100;
    // Rounded, because 1 - 0.85 gives 0.15000000000000002.
    return `${Math.round(freePercent * 10) / 10}%`;
}

export function renderOpencodeConfig(template: string, config: HarnessConfig): string {
    const name = config.model.name;
    let displayName = name;
    if (config.model.ollamaBase !== null) {
        displayName = `${name} (${config.model.ollamaBase})`;
    }

    const renderedConfig = renderTemplate(template, {
        MODEL_NAME: escapeForJsonString(name),
        MODEL_DISPLAY_NAME: escapeForJsonString(displayName),
        MODEL_OPTIONS: JSON.stringify(modelRequestOptions(config)),
        OPENCODE_CTX: String(opencodeContextTokens(config)),
        TOOL_OUTPUT_LINES: String(config.harness.toolOutputLines),
        TOOL_OUTPUT_BYTES: String(config.harness.toolOutputBytes),
        OUTPUT_TOKENS: String(config.harness.outputTokens),
        COMPACTION_BUFFER: compactionBuffer(config),
    });
    const reviewModel = reviewModelName(config);
    if (reviewModel === null || reviewModel === name) {
        return renderedConfig;
    }
    return addReviewModel(renderedConfig, config, reviewModel);
}

// The file name of an agent, such as "build" for build.md, or null for any other file.
function agentNameOfFile(fileName: string): (typeof AGENT_NAMES)[number] | null {
    for (const name of AGENT_NAMES) {
        if (fileName === `${name}.md`) {
            return name;
        }
    }
    return null;
}

// The step of build.md that asks for a review, up to the next step.
const REVIEW_STEP = /^5\. Review\. [\s\S]*?(?=^6\. )/m;

function reviewStep(config: HarnessConfig): string | null {
    if (config.harness.review.when === "always") {
        return "5. Review. Do not call the `review` subagent: it starts by itself when you are done\n   with a change, and you get its result.\n";
    }
    if (config.harness.review.when === "never") {
        return "5. Review. Do not call the `review` subagent, unless the user asks for a review.\n";
    }
    return null;
}

// Puts the steps from harness.steps in the "steps:" line of an agent file's front matter, and in
// build.md what harness.review says about the review. review.md gets a "model:" line when the
// review has a model of its own. Every other line, the permission rules included, stays as it is.
export function renderAgentFile(fileName: string, content: string, config: HarnessConfig): string {
    const agentName = agentNameOfFile(fileName);
    if (agentName === null) {
        return content;
    }
    const steps = config.harness.steps[agentName];
    const stepsLine = /^steps: \d+$/m;
    if (!stepsLine.test(content)) {
        throw new Error(`the agent file ${fileName} has no "steps:" line to set`);
    }
    let newLines = `steps: ${steps}`;
    const reviewModel = reviewModelName(config);
    if (agentName === "review" && reviewModel !== null) {
        newLines += `\nmodel: ${JSON.stringify(`ollama/${reviewModel}`)}`;
    }
    const contentWithSteps = content.replace(stepsLine, () => newLines);

    const newReviewStep = reviewStep(config);
    if (agentName !== "build" || newReviewStep === null) {
        return contentWithSteps;
    }
    if (!REVIEW_STEP.test(contentWithSteps)) {
        throw new Error(`the agent file ${fileName} has no step for the review to set`);
    }
    return contentWithSteps.replace(REVIEW_STEP, newReviewStep);
}
