import { expect, test } from "bun:test";
import { isJobName, JobRunner, type StartCommand } from "../src/ui/job.ts";

// A command that prints these lines and ends with this exit code.
function commandThatPrints(lines: string[], exitCode: number): StartCommand {
    return async (_args, onLine) => {
        for (const line of lines) {
            onLine(line);
        }
        return exitCode;
    };
}

async function runJob(name: "start" | "quick-check", lines: string[], exitCode: number): Promise<JobRunner> {
    const jobs = new JobRunner(commandThatPrints(lines, exitCode));
    expect(jobs.start(name)).toBe(true);
    await Bun.sleep(0);
    expect(jobs.isBusy()).toBe(false);
    return jobs;
}

test("a start keeps its steps", async () => {
    const jobs = await runJob("start", ["==> starting the relay and the proxy", "==> the model server is ready"], 0);
    expect(jobs.currentJob?.succeeded).toBe(true);
    expect(jobs.currentJob?.steps).toEqual(["starting the relay and the proxy", "the model server is ready"]);
    expect(jobs.lastCheck).toBeNull();
});

test("a failed start keeps the whole error and its fix", async () => {
    const lines = ["==> starting the relay and the proxy", "error: docker compose failed: no space", "  on the disk", "  fix: free some space"];
    const jobs = await runJob("start", lines, 1);
    expect(jobs.currentJob?.succeeded).toBe(false);
    expect(jobs.currentJob?.problem).toEqual({ what: "docker compose failed: no space\non the disk", fix: "free some space" });
});

test("a check keeps each result, and the detail of a fault", async () => {
    const lines = ["PASS  model endpoint answers", "SKIP  the model returns a tool call (--no-agent)", "FAIL  Ollama refuses", "      answered 200", ""];
    const jobs = await runJob("quick-check", lines, 1);
    expect(jobs.lastCheck?.checks).toEqual([
        { name: "model endpoint answers", result: "pass", detail: "" },
        { name: "the model returns a tool call", result: "skip", detail: "--no-agent" },
        { name: "Ollama refuses", result: "fail", detail: "answered 200" },
    ]);
});

test("a new start forgets the earlier check", async () => {
    const jobs = await runJob("quick-check", ["PASS  model endpoint answers"], 0);
    expect(jobs.lastCheck).not.toBeNull();
    jobs.start("start");
    await Bun.sleep(0);
    expect(jobs.lastCheck).toBeNull();
});

test("one job runs at a time, with the arguments of its name", async () => {
    const startedWith: string[][] = [];
    let endCommand = (_exitCode: number): void => {};
    const jobs = new JobRunner((args) => {
        startedWith.push(args);
        return new Promise((resolve) => {
            endCommand = resolve;
        });
    });

    expect(jobs.start("quick-check")).toBe(true);
    expect(jobs.start("stop")).toBe(false);
    expect(startedWith).toEqual([["verify", "--no-agent"]]);

    endCommand(0);
    await Bun.sleep(0);
    expect(jobs.start("stop")).toBe(true);
    expect(startedWith).toEqual([["verify", "--no-agent"], ["down"]]);
});

test("a command that cannot start ends the job with a problem", async () => {
    const jobs = new JobRunner(() => Promise.reject(new Error("no such program")));
    jobs.start("start");
    await Bun.sleep(0);
    expect(jobs.isBusy()).toBe(false);
    expect(jobs.currentJob?.problem?.what).toContain("no such program");
});

test("only the names of jobs are a job", () => {
    expect(isJobName("start")).toBe(true);
    for (const value of ["up", "setup", "toString", "", null, 1, ["start"]]) {
        expect(isJobName(value)).toBe(false);
    }
});

test("an installation gives setup the answers of the page, and keeps the steps, the download and the checks", async () => {
    const startedWith: string[][] = [];
    const jobs = new JobRunner(async (args, onLine) => {
        startedWith.push(args);
        onLine("==> downloading gemma4:e4b; when you stop it");
        onLine("      42% (2.8 of 6.6 GB)");
        expect(jobs.currentJob?.downloadPercent).toBe(42);
        onLine("==> downloaded gemma4:e4b");
        expect(jobs.currentJob?.downloadPercent).toBeNull();
        onLine("FAIL  Ollama refuses");
        onLine("      answered 200");
        onLine("Warning: verify failed; the FAIL lines above name the checks.");
        return 1;
    });

    expect(jobs.startSetup({ projectsDir: "/srv/work", modelName: "gemma4:e4b" })).toBe(true);
    await Bun.sleep(0);
    expect(startedWith).toEqual([["setup", "--yes", "--projects-dir=/srv/work", "--model=gemma4:e4b"]]);
    expect(jobs.currentJob?.name).toBe("setup");
    expect(jobs.lastCheck?.checks).toEqual([{ name: "Ollama refuses", result: "fail", detail: "answered 200" }]);
});

test("an installation that stops before the checks leaves no check", async () => {
    const jobs = new JobRunner(commandThatPrints(["error: no space"], 1));
    jobs.startSetup({ projectsDir: "/srv/work", modelName: "gemma4:e4b" });
    await Bun.sleep(0);
    expect(jobs.currentJob?.problem?.what).toBe("no space");
    expect(jobs.lastCheck).toBeNull();
});
