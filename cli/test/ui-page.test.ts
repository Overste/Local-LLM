import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import type { Job, JobCheck, JobName } from "../src/ui/job.ts";
import type { UiStatus } from "../src/ui/status.ts";
import { installSteps } from "../ui/install-text.js";
import { canInstall, describeAgent, describeCheck, describeSituation } from "../ui/situation.js";
import { CHECK_GROUPS, groupChecks, stepText } from "../ui/texts.js";

const allRuns: UiStatus = {
    toolVersion: "1.2.3",
    config: { state: "right", filePath: "/c.json", problem: null },
    projectsDir: "/srv/projects",
    docker: { state: "running", detail: null, servicesRunning: true, anyServiceRunning: true, sessions: 0 },
    model: { name: "gemma4:e4b", serverKind: "ollama", url: "http://127.0.0.1:11434", answers: true, present: true },
    changedSinceLastUp: false,
};

const FAULT: JobCheck = { name: "Ollama refuses a cloud model for opencode", result: "fail", detail: "answered 200" };

function finishedJob(name: JobName, succeeded: boolean, checks: JobCheck[] = []): Job {
    return {
        name,
        startedAt: "2026-12-30T09:00:00.000Z",
        finishedAt: "2026-12-30T09:01:00.000Z",
        succeeded,
        steps: [],
        downloadPercent: null,
        checks,
        problem: succeeded ? null : { what: "it broke", fix: "repair it" },
    };
}

function headline(status: UiStatus, job: Job | null = null, lastCheck: Job | null = null): string {
    return describeSituation(status, job, lastCheck).headline;
}

function buttons(status: UiStatus, job: Job | null = null): string[] {
    return describeSituation(status, job, null).actions.map((action) => action.label);
}

test("each situation has its own headline and buttons", () => {
    const { docker, model } = allRuns;
    expect(headline(allRuns)).toBe("Alles draait");
    expect(buttons(allRuns)).toEqual(["Stoppen"]);

    const isOff: UiStatus = { ...allRuns, docker: { ...docker, servicesRunning: false, anyServiceRunning: false } };
    expect(headline(isOff)).toBe("Local-LLM staat uit");
    expect(buttons(isOff)).toEqual(["Starten"]);

    const halfRuns: UiStatus = { ...allRuns, docker: { ...docker, servicesRunning: false } };
    expect(buttons(halfRuns)).toEqual(["Opnieuw starten", "Stoppen"]);

    const dockerOff: UiStatus = { ...isOff, docker: { ...isOff.docker, state: "stopped", detail: "Cannot connect" } };
    expect(headline(dockerOff)).toBe("Docker staat uit");
    expect(describeSituation(dockerOff, null, null).detail).toBe("Cannot connect");

    const noModel: UiStatus = { ...allRuns, model: { ...model!, answers: false, present: false } };
    expect(headline(noModel)).toBe("Je model geeft geen antwoord");
    expect(headline({ ...allRuns, model: { ...model!, present: false } })).toBe("Je model staat nog niet klaar");
    expect(headline({ ...allRuns, changedSinceLastUp: true })).toBe("Je nieuwe instellingen wachten op een herstart");

    const noConfig: UiStatus = { ...allRuns, model: null, config: { state: "missing", filePath: "/c.json", problem: null } };
    expect(headline(noConfig)).toBe("Local-LLM is nog niet ingesteld");
    expect(buttons(noConfig)).toEqual(["Stoppen"]);
});

test("a failed installation shows its error above the form", () => {
    const noConfig: UiStatus = { ...allRuns, model: null, config: { state: "missing", filePath: "/c.json", problem: null } };
    const failed = describeSituation(noConfig, finishedJob("setup", false), null);
    expect(failed.headline).toBe("Installeren is niet gelukt");
    expect(failed.detail).toBe("it broke\nfix: repair it");
});

test("the form for the installation shows only when there is no config and Docker runs", () => {
    const noConfig: UiStatus = { ...allRuns, model: null, config: { state: "missing", filePath: "/c.json", problem: null } };
    expect(canInstall(noConfig, null)).toBe(true);
    expect(canInstall(noConfig, finishedJob("setup", false))).toBe(true);
    expect(canInstall(noConfig, { ...finishedJob("setup", false), finishedAt: null })).toBe(false);
    expect(canInstall({ ...noConfig, docker: { ...noConfig.docker, state: "stopped" } }, null)).toBe(false);
    expect(canInstall(allRuns, null)).toBe(false);
});

test("the installation shows its own steps, how far the download is, and how many checks ran", () => {
    const steps = ["found a model server on this machine: ollama at port 11434", "downloading gemma4:e4b; when you stop it"];
    const downloading: Job = { ...finishedJob("setup", true), finishedAt: null, steps, downloadPercent: 42 };
    expect(installSteps(downloading)).toEqual([{ text: "Het model downloaden", progress: "42%" }]);

    const checking: Job = {
        ...downloading,
        steps: [...steps, "downloaded gemma4:e4b", "checking whether gemma4:e4b with 32768 tokens", "checking whether gemma4:e4b with 16384 tokens", "saved the settings in /c.json", "starting the relay and the proxy"],
        downloadPercent: null,
        checks: [FAULT],
    };
    expect(installSteps(checking).map((step) => step.text)).toEqual([
        "Het model downloaden",
        "Kijken of het model in je GPU past",
        "Je instellingen bewaren",
        "De afgeschermde verbinding met het model starten",
        "Controleren of alles veilig werkt",
    ]);
    expect(installSteps(checking).at(-1)?.progress).toBe("1 gedaan");
});

test("after an installation that changed Ollama, the page says to restart Ollama", () => {
    const changedOllama: Job = { ...finishedJob("setup", true), steps: ["set; quit Ollama in the Windows system tray and start it again"] };
    expect(describeSituation(allRuns, changedOllama, null).explanation).toContain("systeemvak");
    expect(describeSituation(allRuns, finishedJob("setup", true), null).explanation).not.toContain("systeemvak");
});

test("nothing can be started while a job runs", () => {
    const running: Job = { ...finishedJob("start", false), finishedAt: null, problem: null };
    expect(headline(allRuns, running)).toBe("Bezig met starten");
    expect(buttons(allRuns, running)).toEqual([]);
});

test("a failed start shows the error, and a fault in a check does not count as a failed job", () => {
    const failedStart = describeSituation(allRuns, finishedJob("start", false), null);
    expect(failedStart.headline).toBe("Starten is niet gelukt");
    expect(failedStart.detail).toBe("it broke\nfix: repair it");

    const checkWithFault = finishedJob("quick-check", false, [FAULT]);
    expect(headline(allRuns, checkWithFault, checkWithFault)).toBe("De controle vond een probleem");
});

test("the agent waits for what is missing", () => {
    expect(describeAgent(allRuns)).toEqual({ ready: true, status: "Klaar voor gebruik", detail: "Start hem vanuit je editor of terminal." });
    expect(describeAgent({ ...allRuns, docker: { ...allRuns.docker, sessions: 2 } }).detail).toBe("Er zijn 2 sessies open.");
    expect(describeAgent({ ...allRuns, model: { ...allRuns.model!, answers: false } }).ready).toBe(false);
});

test("a check never looks right when it did not finish or skipped the agent", () => {
    expect(describeCheck(null, "").kind).toBe("");
    expect(describeCheck(finishedJob("full-check", true), "10:01")).toEqual({ text: "Om 10:01: alles in orde.", kind: "good" });
    expect(describeCheck(finishedJob("quick-check", true), "10:01").text).toContain("zonder de proeven met de agent");
    expect(describeCheck(finishedJob("full-check", false), "10:01").kind).toBe("bad");
    expect(describeCheck(finishedJob("full-check", false, [FAULT]), "10:01").text).toBe("Om 10:01: 1 probleem gevonden.");
});

// The files with the names of the checks.
const sourceDir = path.resolve(import.meta.dir, "..", "src");
const verifySource =
    fs.readFileSync(path.join(sourceDir, "commands", "verify.ts"), "utf8") +
    fs.readFileSync(path.join(sourceDir, "server-checks.ts"), "utf8") +
    fs.readFileSync(path.join(sourceDir, "model-context.ts"), "utf8");

test("each check that the page translates is one that verify prints", () => {
    for (const group of CHECK_GROUPS) {
        for (const name of Object.keys(group.checks)) {
            expect(verifySource).toContain(`"${name}"`);
        }
    }
});

test("each check of verify has a Dutch text", () => {
    const names: string[] = ["build agent may not write .nvim.lua", "plan agent gets only the tools it may use"];
    names.push("explore agent may not start the general subagent", "opencode container gets a reply from http://ollama:8080/v1");
    for (const pattern of [/const name = "([^"]+)"/g, /name: "([^"]+)", status/g, /checkBlockedCommand\(state, folder, "\w+", "([^"]+)"/g]) {
        for (const match of verifySource.matchAll(pattern)) {
            names.push(match[1]);
        }
    }
    expect(names.length).toBeGreaterThan(30);
    for (const name of names) {
        const groups = groupChecks([{ name, result: "pass", detail: "" }]);
        expect(groups[0].checks[0].text).not.toBe(name);
    }
});

test("an unknown step or check is shown as it is", () => {
    expect(stepText("building the model agent from gemma4:e4b")).toBe("Het model van de agent klaarzetten");
    expect(stepText("something new")).toBe("something new");
    expect(groupChecks([{ name: "something new", result: "pass", detail: "" }])[0].checks[0].text).toBe("something new");
});
