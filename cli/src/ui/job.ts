import { spawn } from "node:child_process";
import path from "node:path";
import { runsFromSource } from "../prepare.ts";
import { NO_UPDATE_CHECK_VARIABLE } from "../update-check.ts";
import type { Problem } from "./status.ts";

// What a button on the page may start. The page sends only the name, never a command.
const JOB_COMMANDS = {
    start: ["up"],
    stop: ["down"],
    rebuild: ["rebuild"],
    "quick-check": ["verify", "--no-agent"],
    "full-check": ["verify"],
};

type ButtonJobName = keyof typeof JOB_COMMANDS;

// setup needs answers, so no button starts it by its name alone.
export type JobName = ButtonJobName | "setup";

export interface SetupAnswers {
    projectsDir: string;
    modelName: string;
}

export interface JobCheck {
    name: string;
    result: "pass" | "skip" | "fail";
    detail: string;
}

export interface Job {
    name: JobName;
    startedAt: string;
    // Null while it runs.
    finishedAt: string | null;
    succeeded: boolean;
    steps: string[];
    // How far the download of a model is. Null when nothing downloads.
    downloadPercent: number | null;
    checks: JobCheck[];
    // The error that ended the command.
    problem: Problem | null;
}

export type StartCommand = (args: string[], onLine: (line: string) => void) => Promise<number>;

export function isJobName(value: unknown): value is ButtonJobName {
    return typeof value === "string" && Object.hasOwn(JOB_COMMANDS, value);
}

// Reads one line that up, down, rebuild, verify or setup prints: see info and formatError in output.ts, and
// printResult in commands/verify.ts.
export function addLine(job: Job, line: string): void {
    if (line.startsWith("==> ")) {
        job.steps.push(line.slice("==> ".length));
        job.downloadPercent = null;
        return;
    }
    if (line.startsWith("PASS  ")) {
        job.checks.push({ name: line.slice("PASS  ".length), result: "pass", detail: "" });
        return;
    }
    if (line.startsWith("SKIP  ")) {
        // The reason stands behind the name, in brackets.
        const [name, reason] = line.slice("SKIP  ".length).split(" (", 2);
        job.checks.push({ name, result: "skip", detail: (reason ?? "").replace(/\)$/, "") });
        return;
    }
    if (line.startsWith("FAIL  ")) {
        job.checks.push({ name: line.slice("FAIL  ".length), result: "fail", detail: "" });
        return;
    }
    if (line.startsWith("error: ")) {
        job.problem = { what: line.slice("error: ".length), fix: null };
        return;
    }
    // What setup prints at its end about the checks, which the page shows itself.
    if (line.startsWith("Warning: ")) {
        return;
    }
    const text = line.trim();
    if (text === "") {
        return;
    }
    const download = /^(\d+)% \(/.exec(text);
    if (download !== null) {
        job.downloadPercent = Number.parseInt(download[1], 10);
        return;
    }
    if (job.problem !== null) {
        if (text.startsWith("fix: ")) {
            job.problem.fix = text.slice("fix: ".length);
        } else if (job.problem.fix === null) {
            job.problem.what += `\n${text}`;
        }
        return;
    }
    const lastCheck = job.checks.at(-1);
    if (lastCheck !== undefined && lastCheck.result === "fail") {
        lastCheck.detail += lastCheck.detail === "" ? text : `\n${text}`;
    }
}

// Runs this same program again for the job: up and verify wait for Docker, and the page would get
// no answer in the meantime.
export const startOwnCommand: StartCommand = (args, onLine) => {
    const programArgs = [...args];
    if (runsFromSource()) {
        programArgs.unshift(path.resolve(import.meta.dir, "..", "main.ts"));
    }
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, programArgs, {
            // up and verify print everything to stderr.
            stdio: ["ignore", "ignore", "pipe"],
            env: { ...process.env, [NO_UPDATE_CHECK_VARIABLE]: "1" },
            windowsHide: true,
        });
        let unfinishedLine = "";
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (text: string) => {
            const lines = (unfinishedLine + text).split("\n");
            unfinishedLine = lines.pop() ?? "";
            for (const line of lines) {
                onLine(line.trimEnd());
            }
        });
        child.on("error", reject);
        child.on("close", (exitCode) => {
            onLine(unfinishedLine);
            resolve(exitCode ?? 1);
        });
    });
};

// Holds the job that runs now or ran last, and the last check. One job runs at a time.
export class JobRunner {
    currentJob: Job | null = null;
    lastCheck: Job | null = null;
    private readonly startCommand: StartCommand;

    constructor(startCommand: StartCommand) {
        this.startCommand = startCommand;
    }

    isBusy(): boolean {
        return this.currentJob !== null && this.currentJob.finishedAt === null;
    }

    // Returns at once: the page asks for the progress. False when another job still runs.
    start(name: ButtonJobName): boolean {
        return this.startWith(name, JOB_COMMANDS[name]);
    }

    startSetup(answers: SetupAnswers): boolean {
        return this.startWith("setup", ["setup", "--yes", `--projects-dir=${answers.projectsDir}`, `--model=${answers.modelName}`]);
    }

    // The config exists already, so setup asks for no answers: it starts everything and checks it.
    startSetupOfConfig(): boolean {
        return this.startWith("setup", ["setup", "--yes"]);
    }

    private startWith(name: JobName, args: string[]): boolean {
        if (this.isBusy()) {
            return false;
        }
        const job: Job = {
            name,
            startedAt: new Date().toISOString(),
            finishedAt: null,
            succeeded: false,
            steps: [],
            downloadPercent: null,
            checks: [],
            problem: null,
        };
        this.currentJob = job;
        void this.run(job, args);
        return true;
    }

    private async run(job: Job, args: string[]): Promise<void> {
        try {
            const exitCode = await this.startCommand(args, (line) => addLine(job, line));
            job.succeeded = exitCode === 0;
        } catch (error) {
            job.problem = { what: String(error), fix: null };
        }
        job.finishedAt = new Date().toISOString();
        const isCheck = job.name === "quick-check" || job.name === "full-check";
        const setupChecked = job.name === "setup" && job.checks.length > 0;
        if (isCheck || setupChecked) {
            this.lastCheck = job;
        } else {
            // The earlier check says nothing about the containers of now.
            this.lastCheck = null;
        }
    }
}
