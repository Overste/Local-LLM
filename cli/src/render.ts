import { opencodeContextTokens, type HarnessConfig } from "./config.ts";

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

export function renderOpencodeConfig(template: string, config: HarnessConfig): string {
    const name = config.model.name;
    let displayName = name;
    if (config.model.ollamaBase !== null) {
        displayName = `${name} (${config.model.ollamaBase})`;
    }

    return renderTemplate(template, {
        MODEL_NAME: escapeForJsonString(name),
        MODEL_DISPLAY_NAME: escapeForJsonString(displayName),
        OPENCODE_CTX: String(opencodeContextTokens(config)),
    });
}
