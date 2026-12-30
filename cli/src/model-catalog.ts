// A short list of models that setup can suggest and download. Ollama has no official API that lists its
// library, and its own recommendations are mostly cloud models.

export interface CatalogModel {
    // The name in Ollama's library, with a tag that names the exact size and quantization where one exists.
    name: string;
    downloadGigabytes: number;
    // The memory of the smallest graphics card on which the model and its context fit.
    gpuGigabytes: number;
    description: string;
}

// From small to large. The last model that fits is the suggestion, so of two models for the same card
// the preferred one comes last. The download sizes are those on ollama.com.
export const MODEL_CATALOG: CatalogModel[] = [
    { name: "gemma4:e4b", downloadGigabytes: 6.6, gpuGigabytes: 8, description: "small and fast" },
    { name: "qwen3.5:9b", downloadGigabytes: 6.6, gpuGigabytes: 12, description: "needs more room for its context" },
    { name: "gpt-oss:20b", downloadGigabytes: 14, gpuGigabytes: 16, description: "for reasoning and tool calls" },
    { name: "gemma4:26b-a4b-it-q4_K_M", downloadGigabytes: 18, gpuGigabytes: 24, description: "large, and fast for its size" },
    { name: "qwen3.8:27b-q4_K_M", downloadGigabytes: 18, gpuGigabytes: 24, description: "large, made for coding and agents" },
];

// The largest model for this much memory. Without a known graphics card, or with a smaller one than any
// model needs, the smallest model: it is the least slow when a part runs on the CPU.
export function suggestedModel(gpuGigabytes: number | null, catalog: CatalogModel[] = MODEL_CATALOG): CatalogModel {
    const smallest = catalog[0];
    if (smallest === undefined) {
        throw new Error("the list of models is empty");
    }
    let suggestion = smallest;
    for (const model of catalog) {
        if (gpuGigabytes !== null && model.gpuGigabytes <= gpuGigabytes) {
            suggestion = model;
        }
    }
    return suggestion;
}

export function describeCatalogModel(model: CatalogModel): string {
    return `${model.name}: ${model.downloadGigabytes} GB to download, for a graphics card with ${model.gpuGigabytes} GB or more, ${model.description}`;
}
