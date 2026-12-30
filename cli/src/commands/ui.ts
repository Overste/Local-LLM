import { randomBytes } from "node:crypto";
import os from "node:os";
import { UI_FILES } from "../generated/assets.ts";
import type { HostInfo } from "../host.ts";
import { info } from "../output.ts";
import { runCommand, runCommandInBackground } from "../process-runner.ts";
import { readBuilds, removeBuilds } from "../ui/builds.ts";
import { readContainerLog, restartContainer } from "../ui/containers.ts";
import { listFolder } from "../ui/folders.ts";
import { programPath, readHelp } from "../ui/help.ts";
import { checkInstallAnswers, readInstall } from "../ui/install.ts";
import { addToJetBrains } from "../ui/jetbrains.ts";
import { JobRunner, startOwnCommand } from "../ui/job.ts";
import { ModelManager } from "../ui/models.ts";
import { readOllama } from "../ui/ollama.ts";
import { OtherComputer } from "../ui/other-computer.ts";
import { openBrowser, runsInWsl } from "../ui/open-browser.ts";
import { saveRules } from "../ui/rules.ts";
import { startUiServer } from "../ui/server.ts";
import { readSettings, saveSettings } from "../ui/settings.ts";
import { readStatus } from "../ui/status.ts";
import { loadConfigOrNull, readSystem } from "../ui/system.ts";
import { makeView, shareSystem } from "../ui/view.ts";
import { describeViewAccess, networkAddresses, readsMirroredNetwork } from "../ui/view-access.ts";
import { makePassword, startViewServer, VIEW_PORT, type ViewServer } from "../ui/view-server.ts";

const IDLE_MINUTES = 30;
const IDLE_CHECK_MS = 60_000;

// The token is behind the #, a part that the browser never sends to a server and never puts in a
// Referer header. The page reads it there.
export function pageAddress(host: HostInfo, port: number, token: string): string {
    // Windows forwards the name localhost to WSL.
    const hostName = runsInWsl(host) ? "localhost" : "127.0.0.1";
    return `http://${hostName}:${port}/#token=${token}`;
}

// The page for other devices on the network. It gets functions that read, and none that change something.
function startView(host: HostInfo, jobs: JobRunner, models: ModelManager): ViewServer {
    const password = makePassword();
    const viewServer = startViewServer({
        files: UI_FILES,
        password,
        port: VIEW_PORT,
        readView: async () => makeView(await readStatus(host), jobs.currentJob, jobs.lastCheck, models.currentDownload()),
        readSystem: async () => shareSystem(await readSystem(host)),
    });
    const access = describeViewAccess({
        runsInWsl: runsInWsl(host),
        isMirrored: readsMirroredNetwork(host, runCommand),
        addresses: networkAddresses(os.networkInterfaces()),
        port: viewServer.port,
    });
    info(`other devices on your network can look, but change nothing\n${access}\n    password: ${password}`);
    info("the connection is not encrypted, so use this only on a network that you trust");
    return viewServer;
}

export async function runUi(host: HostInfo, options: { opensBrowser: boolean; sharesView: boolean }): Promise<void> {
    const token = randomBytes(32).toString("base64url");
    const jobs = new JobRunner(startOwnCommand);
    const models = new ModelManager(host, runCommand);
    const server = startUiServer({
        files: UI_FILES,
        token,
        jobs,
        models,
        docker: {
            restartContainer: (id) => restartContainer(id, loadConfigOrNull(host), runCommandInBackground),
            readContainerLog: (id) => readContainerLog(id, loadConfigOrNull(host), runCommandInBackground),
            readBuilds: () => readBuilds(runCommandInBackground),
            removeBuilds: (ids) => removeBuilds(ids, runCommandInBackground),
        },
        otherComputer: new OtherComputer(host, runCommand),
        readStatus: () => readStatus(host),
        readSystem: () => readSystem(host),
        readSettings: () => readSettings(host),
        readOllama: () => readOllama(host, runCommand),
        readHelp: () => readHelp(host),
        listFolder: (path) => listFolder(host, path),
        addToJetBrains: () => addToJetBrains(host, programPath(), new Date()),
        readInstall: () => readInstall(host, runCommand),
        checkInstall: (answers) => checkInstallAnswers(host, answers, runCommand),
        saveSettings: (changes) => saveSettings(host, changes, runCommand),
        saveRules: (text, previousText) => saveRules(host, text, previousText, runCommand),
    });

    const address = pageAddress(host, server.port, token);
    info(`the page is at ${address}`);
    let viewServer: ViewServer | null = null;
    if (options.sharesView) {
        info("only this computer can open that page. Press Ctrl-C to stop");
        viewServer = startView(host, jobs, models);
    } else {
        info(`only this computer can open it. Press Ctrl-C to stop; it stops by itself after ${IDLE_MINUTES} minutes without use`);
    }
    if (options.opensBrowser) {
        openBrowser(host, address);
    }

    // Someone who looks from another room cannot start the page again, so then only Ctrl-C ends it.
    while (viewServer !== null || jobs.isBusy() || models.isDownloading() || Date.now() - server.lastUsedAt() < IDLE_MINUTES * 60_000) {
        await Bun.sleep(IDLE_CHECK_MS);
    }
    await server.stop();
    info(`stopped after ${IDLE_MINUTES} minutes without use`);
}
