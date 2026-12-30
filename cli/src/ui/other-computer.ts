// The steps on the page for a model that runs on another computer: a key for the tunnel, a try of the
// connection, and the config that uses it.
import { existsSync } from "node:fs";
import os from "node:os";
import { changeConfig, type ConfigChange } from "../commands/config-set.ts";
import { checkOllamaBase, checkProjectsDirAnswer, defaultProjectsDir, recommendedSampling } from "../commands/setup.ts";
import {
    configFilePath,
    DEFAULT_HARNESS_SETTINGS,
    isRecord,
    loadOwnConfig,
    modelServerPort,
    saveConfig,
    SSH_HOST_PATTERN,
    type HarnessConfig,
    type ModelServerKind,
    type ModelSettings,
    type TunnelSettings,
} from "../config.ts";
import {
    DEFAULT_CONTEXT_TOKENS,
    DEFAULT_KEEP_ALIVE_MINUTES,
    DEFAULT_OLLAMA_PORT,
    DEFAULT_OPENAI_COMPATIBLE_PORT,
} from "../constants.ts";
import type { HostInfo } from "../host.ts";
import { listModels, portInUse } from "../model-server.ts";
import { HarnessError } from "../output.ts";
import type { CommandRunner } from "../process-runner.ts";
import { draftConfig, listOllamaModels } from "../setup-detect.ts";
import { addToKnownHosts, readHostKey, tryTunnel, type ConnectionProblem } from "../ssh-connection.ts";
import { authorizedKeysLine, makeTunnelKey, tunnelKeyPath } from "../tunnel-key.ts";
import { modelsForAgent, type ModelOnServer } from "./install.ts";
import type { FieldProblem } from "./settings.ts";

const PORTS_TO_TRY = 100;
const HIGHEST_PORT = 65535;

export interface ModelServerPlace {
    // Such as "ann@192.168.1.20".
    address: string;
    serverKind: ModelServerKind;
    // The port on the other computer.
    port: number;
}

export interface UiOtherComputer {
    // The place that the config names now. Null for a model on this computer.
    current: ModelServerPlace | null;
    // The folder to suggest. Null when there is a config, which holds it already.
    projectsDir: string | null;
}

export type ConnectAnswer =
    | { connected: true; models: ModelOnServer[] }
    // fingerprint is set only for a computer that is not known yet, when it answers.
    | { connected: false; problem: ConnectionProblem; detail: string; fingerprint: string | null };

export interface OtherComputerChoice {
    place: ModelServerPlace;
    modelName: string;
    // Null when there is a config already.
    projectsDir: string | null;
}

export type UseAnswer = { saved: true; isFirstInstall: boolean } | { saved: false; errors: FieldProblem[] };

export function parsePlace(value: unknown): ModelServerPlace | null {
    if (!isRecord(value)) {
        return null;
    }
    const { address, serverKind, port } = value;
    if (typeof address !== "string" || !SSH_HOST_PATTERN.test(address)) {
        return null;
    }
    if (serverKind !== "ollama" && serverKind !== "openai-compatible") {
        return null;
    }
    if (typeof port !== "number" || !isPort(port)) {
        return null;
    }
    return { address, serverKind, port };
}

export function isPort(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= HIGHEST_PORT;
}

// Several computers can share one Ollama. With one name for all, each up would replace the agent model
// of the others.
export function agentNameOf(computerName: string): string {
    const name = computerName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return name === "" ? "agent" : `agent-${name}`;
}

export class OtherComputer {
    private readonly host: HostInfo;
    private readonly runner: CommandRunner;

    constructor(host: HostInfo, runner: CommandRunner) {
        this.host = host;
        this.runner = runner;
    }

    read(): UiOtherComputer {
        if (!existsSync(configFilePath(this.host))) {
            return { current: null, projectsDir: defaultProjectsDir(this.host) };
        }
        const config = loadOwnConfig(this.host);
        if (config.tunnel === null) {
            return { current: null, projectsDir: null };
        }
        const current = { address: config.tunnel.sshHost, serverKind: config.model.serverKind, port: modelServerPort(config) };
        return { current, projectsDir: null };
    }

    // The line that gives this computer access, for authorized_keys on the other computer.
    accessLine(port: number): string {
        return authorizedKeysLine(makeTunnelKey(this.host, tunnelKeyPath(this.host)), port);
    }

    async connect(place: ModelServerPlace): Promise<ConnectAnswer> {
        const result = await tryTunnel(place.address, tunnelKeyPath(this.host), place.port, async (localPort) => {
            if (place.serverKind === "ollama") {
                return modelsForAgent(await listOllamaModels(localPort));
            }
            const names = await listModels(draftConfig("openai-compatible", localPort));
            return names.map((name): ModelOnServer => ({ name, gigabytes: null }));
        });
        if (result.connected) {
            return { connected: true, models: result.answer };
        }
        let fingerprint: string | null = null;
        if (result.problem === "unknown-machine") {
            const hostKey = await readHostKey(place.address);
            fingerprint = hostKey === null ? null : hostKey.fingerprint;
        }
        return { connected: false, problem: result.problem, detail: result.detail, fingerprint };
    }

    // The user compared this fingerprint, so only the key that belongs to it may be kept.
    async trust(address: string, fingerprint: string): Promise<void> {
        const hostKey = await readHostKey(address);
        if (hostKey === null || hostKey.fingerprint !== fingerprint) {
            throw new HarnessError(`${address} no longer shows the key ${fingerprint}`, "connect again and compare the new fingerprint");
        }
        addToKnownHosts(this.host, hostKey);
    }

    async use(choice: OtherComputerChoice): Promise<UseAnswer> {
        const { place, modelName } = choice;
        const checkedModel = place.serverKind === "ollama" ? checkOllamaBase(modelName) : { ok: true as const };
        if (!checkedModel.ok) {
            return { saved: false, errors: [{ field: "model", what: checkedModel.problem, fix: null }] };
        }
        const tunnel: TunnelSettings = {
            sshHost: place.address,
            sshKey: tunnelKeyPath(this.host),
            useAgent: false,
            remotePort: place.port,
        };
        if (existsSync(configFilePath(this.host))) {
            return this.changeExistingConfig(tunnel, place.serverKind, modelName);
        }
        return this.makeFirstConfig(tunnel, place.serverKind, modelName, choice.projectsDir ?? "");
    }

    // Back to a model server on this computer.
    leave(): void {
        const { serverKind } = loadOwnConfig(this.host).model;
        const port = serverKind === "ollama" ? DEFAULT_OLLAMA_PORT : DEFAULT_OPENAI_COMPATIBLE_PORT;
        const changes = [
            { field: "tunnel", value: null },
            { field: "model.port", value: port },
        ];
        const result = changeConfig(this.host, changes, this.runner);
        if (!result.saved) {
            throw result.errors[0];
        }
    }

    private async changeExistingConfig(tunnel: TunnelSettings, serverKind: ModelServerKind, modelName: string): Promise<UseAnswer> {
        const config = loadOwnConfig(this.host);
        // The tunnel that runs now holds its own port, and may keep it.
        const port = config.tunnel === null ? await freeModelPort(tunnel) : config.model.port;
        const changes: ConfigChange[] = [
            { field: "tunnel", value: tunnel },
            // A profile could name another model than the one that the user chose here.
            { field: "profile", value: null },
            { field: "model.serverKind", value: serverKind },
            { field: "model.port", value: port },
        ];
        if (serverKind === "ollama") {
            changes.push({ field: "model.name", value: agentNameOf(os.hostname()) });
            changes.push({ field: "model.ollamaBase", value: modelName });
            if (modelName !== config.model.ollamaBase) {
                changes.push({ field: "model.sampling", value: recommendedSampling(modelName) });
            }
        } else {
            changes.push({ field: "model.name", value: modelName });
            changes.push({ field: "model.ollamaBase", value: null });
        }
        const result = changeConfig(this.host, changes, this.runner);
        if (!result.saved) {
            return { saved: false, errors: result.errors.map((error) => ({ field: null, what: error.what, fix: error.fix })) };
        }
        return { saved: true, isFirstInstall: false };
    }

    private async makeFirstConfig(
        tunnel: TunnelSettings,
        serverKind: ModelServerKind,
        modelName: string,
        projectsDirAnswer: string,
    ): Promise<UseAnswer> {
        const projectsDir = checkProjectsDirAnswer(projectsDirAnswer, this.host, this.runner);
        if (!projectsDir.ok) {
            return { saved: false, errors: [{ field: "projectsDir", what: projectsDir.problem, fix: null }] };
        }
        const usesOllama = serverKind === "ollama";
        const model: ModelSettings = {
            serverKind,
            port: await freeModelPort(tunnel),
            name: usesOllama ? agentNameOf(os.hostname()) : modelName,
            contextTokens: DEFAULT_CONTEXT_TOKENS,
            ollamaBase: usesOllama ? modelName : null,
            sampling: usesOllama ? recommendedSampling(modelName) : {},
            keepAliveMinutes: usesOllama ? DEFAULT_KEEP_ALIVE_MINUTES : null,
            reasoningEffort: null,
            draftTokens: null,
        };
        const config: HarnessConfig = {
            projectsDir: projectsDir.value,
            model,
            tunnel,
            rulesFile: null,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            languages: [],
            testCommands: {},
            projectRules: {},
            protectedFiles: [],
            packages: [],
            harness: DEFAULT_HARNESS_SETTINGS,
            profile: null,
            profiles: {},
        };
        saveConfig(this.host, config);
        return { saved: true, isFirstInstall: true };
    }
}

// The port on this computer for the tunnel. Never the port of the server itself: a model server on this
// computer may use that one, also when it does not run at the moment.
async function freeModelPort(tunnel: TunnelSettings): Promise<number> {
    const remotePort = tunnel.remotePort ?? DEFAULT_OLLAMA_PORT;
    for (let offset = 1; offset <= PORTS_TO_TRY; offset += 1) {
        const port = remotePort + offset <= HIGHEST_PORT ? remotePort + offset : remotePort - offset;
        if (!(await portInUse(port))) {
            return port;
        }
    }
    throw new HarnessError(`no free port near ${remotePort} on this computer`, "stop a program that listens there");
}
