// The first installation from the page. The page asks for the projects folder and the model, and setup
// itself does the rest with those answers.
import { checkOllamaBase, checkProjectsDirAnswer, defaultProjectsDir } from "../commands/setup.ts";
import { nvidiaMemoryGigabytes } from "../gpu-memory.ts";
import type { HostInfo } from "../host.ts";
import { suggestedModel } from "../model-catalog.ts";
import { listModels } from "../model-server.ts";
import type { CommandRunner } from "../process-runner.ts";
import {
    canBeAgentBase,
    detectModelServer,
    detectOllamaBase,
    draftConfig,
    listOllamaModels,
    type DetectedServer,
    type OllamaModelInfo,
} from "../setup-detect.ts";
import type { SetupAnswers } from "./job.ts";
import { suggestedModels, type SuggestedModel } from "./models.ts";
import type { FieldProblem } from "./settings.ts";

// The name that setup gives to the model it builds.
const AGENT_NAME = "agent";
const BYTES_PER_GIGABYTE = 1_000_000_000;

export interface ModelOnServer {
    name: string;
    // Null for another server than Ollama, which does not tell.
    gigabytes: number | null;
}

export interface UiInstall {
    projectsDir: string;
    // Null when no model server answers on this computer.
    server: DetectedServer | null;
    installed: ModelOnServer[];
    // The models that Ollama can download. Empty for another server.
    suggested: SuggestedModel[];
    // The model to choose at first. Null when the user has to choose.
    preferredModel: string | null;
    gpuGigabytes: number | null;
}

export function modelsForAgent(models: OllamaModelInfo[]): ModelOnServer[] {
    return models
        .filter((model) => canBeAgentBase(model.name, AGENT_NAME))
        .map((model) => ({ name: model.name, gigabytes: model.sizeBytes / BYTES_PER_GIGABYTE }));
}

export async function readInstall(host: HostInfo, runner: CommandRunner): Promise<UiInstall> {
    const install: UiInstall = {
        projectsDir: defaultProjectsDir(host),
        server: await detectModelServer(),
        installed: [],
        suggested: [],
        preferredModel: null,
        gpuGigabytes: nvidiaMemoryGigabytes(runner),
    };
    if (install.server === null) {
        return install;
    }
    const port = install.server.port;
    if (install.server.serverKind === "ollama") {
        install.installed = modelsForAgent(await listOllamaModels(port));
        install.suggested = suggestedModels();
        const choice = await detectOllamaBase(port, AGENT_NAME);
        install.preferredModel = choice === null ? suggestedModel(install.gpuGigabytes).name : choice.base;
        return install;
    }
    const names = await listModels(draftConfig("openai-compatible", port));
    install.installed = names.map((name) => ({ name, gigabytes: null }));
    // The first of several is often a small model for autocomplete, so then the user chooses.
    install.preferredModel = names.length === 1 ? names[0] : null;
    return install;
}

export function checkInstallAnswers(host: HostInfo, answers: SetupAnswers, runner: CommandRunner): FieldProblem[] {
    const problems: FieldProblem[] = [];
    const projectsDir = checkProjectsDirAnswer(answers.projectsDir, host, runner);
    if (!projectsDir.ok) {
        problems.push({ field: "projectsDir", what: projectsDir.problem, fix: null });
    }
    const model = checkOllamaBase(answers.modelName);
    if (!model.ok) {
        problems.push({ field: "model", what: model.problem, fix: null });
    }
    return problems;
}
