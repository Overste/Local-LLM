import { expect, test } from "bun:test";
import { runCaptured } from "../src/process-runner.ts";

const SLOW_SCRIPT = "setTimeout(() => {}, 60000)";

test("an abort stops the running command", async () => {
    const controller = new AbortController();
    const startedAt = Date.now();
    const run = runCaptured(process.execPath, ["-e", SLOW_SCRIPT], undefined, controller.signal);
    await Bun.sleep(100);
    controller.abort();
    await run;
    expect(Date.now() - startedAt).toBeLessThan(10_000);
});

test("a command is not started after the abort", async () => {
    const result = await runCaptured("local-llm-no-such-command", [], undefined, AbortSignal.abort());
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe("stopped before the start");
});
