import { expect, test } from "bun:test";
import { QuestionAbandonedError, QuestionQueue, questionTimeLimitSeconds } from "../src/question-queue.ts";

const NEVER_ABORTED = new AbortController().signal;

test("the queue starts a question only after the one before it ended", async () => {
    const queue = new QuestionQueue();
    const events: string[] = [];
    const first = queue.run(NEVER_ABORTED, async () => {
        events.push("first starts");
        await Bun.sleep(20);
        events.push("first ends");
    });
    const second = queue.run(NEVER_ABORTED, async () => {
        events.push("second starts");
    });
    await Promise.all([first, second]);
    expect(events).toEqual(["first starts", "first ends", "second starts"]);
});

test("a question that fails does not stop the next one", async () => {
    const queue = new QuestionQueue();
    const first = queue.run(NEVER_ABORTED, async () => {
        throw new Error("no model");
    });
    const second = queue.run(NEVER_ABORTED, async () => "answer");
    expect(first).rejects.toThrow("no model");
    expect(await second).toBe("answer");
});

test("a question whose client left while it waited never starts", async () => {
    const queue = new QuestionQueue();
    const client = new AbortController();
    let secondStarted = false;
    const first = queue.run(NEVER_ABORTED, () => Bun.sleep(20));
    const second = queue.run(client.signal, async () => {
        secondStarted = true;
    });
    client.abort();
    expect(second).rejects.toBeInstanceOf(QuestionAbandonedError);
    await first;
    await queue.whenIdle();
    expect(secondStarted).toBe(false);
});

test("the queue says whether a question runs", async () => {
    const queue = new QuestionQueue();
    expect(queue.isBusy()).toBe(false);
    const question = queue.run(NEVER_ABORTED, () => Bun.sleep(5));
    expect(queue.isBusy()).toBe(true);
    await question;
    await queue.whenIdle();
    expect(queue.isBusy()).toBe(false);
});

test("a question that did not wait gets the full 4 minutes", () => {
    expect(questionTimeLimitSeconds(0)).toBe(240);
    expect(questionTimeLimitSeconds(30_000)).toBe(240);
});

test("the time a question waited comes off its limit, so it ends before the client gives up", () => {
    expect(questionTimeLimitSeconds(100_000)).toBe(170);
});

test("a question that waited too long gets no time at all", () => {
    expect(questionTimeLimitSeconds(240_000)).toBe(30);
    expect(questionTimeLimitSeconds(241_000)).toBeNull();
    expect(questionTimeLimitSeconds(600_000)).toBeNull();
});
