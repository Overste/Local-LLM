import { expect, test } from "bun:test";
import { messagesAfter, parseAnswer, shareKept, type Answer } from "../scripts/measure-prompt-cache.ts";

function streamOf(chunks: unknown[]): string {
    const lines = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`);
    return `${lines.join("")}data: [DONE]\n\n`;
}

test("an answer is put together from its stream, with the tokens from the cache", () => {
    const answer = parseAnswer(
        streamOf([
            { choices: [{ delta: { reasoning: "I need " } }] },
            { choices: [{ delta: { reasoning: "the file." } }] },
            { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "read", arguments: '{"filePath":' } }] } }] },
            { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"a.ts"}' } }] } }], timings: { prompt_ms: 1500 } },
            { choices: [], usage: { prompt_tokens: 6000, prompt_tokens_details: { cached_tokens: 5000 } } },
        ]),
    );
    expect(answer).toEqual({
        message: {
            role: "assistant",
            content: "",
            reasoning: "I need the file.",
            tool_calls: [{ id: "call_1", type: "function", function: { name: "read", arguments: '{"filePath":"a.ts"}' } }],
        },
        promptTokens: 6000,
        cachedTokens: 5000,
        readMilliseconds: 1500,
    });
});

test("a server that does not name the cache gives null", () => {
    const answer = parseAnswer(streamOf([{ choices: [{ delta: { content: "OK" } }] }, { choices: [], usage: { prompt_tokens: 10 } }]));
    expect(answer.message.content).toBe("OK");
    expect(answer.cachedTokens).toBeNull();
    expect(answer.readMilliseconds).toBeNull();
});

function answerWith(promptTokens: number, cachedTokens: number | null): Answer {
    return { message: { role: "assistant", content: "" }, promptTokens, cachedTokens, readMilliseconds: null };
}

test("the share kept compares the cache with the previous request", () => {
    expect(shareKept(answerWith(5000, 0), answerWith(6000, 4900))).toBeCloseTo(0.98);
    expect(shareKept(answerWith(5000, 0), answerWith(6000, 0))).toBe(0);
    expect(shareKept(answerWith(5000, 0), answerWith(6000, null))).toBe(0);
    // The answer of the model can be in the cache as well.
    expect(shareKept(answerWith(5000, 0), answerWith(6000, 5200))).toBe(1);
});

test("the model's own tool call goes back with the file, and a second call gets no file", () => {
    const answer = answerWith(5000, 0);
    answer.message.tool_calls = [
        { id: "call_1", function: { name: "read", arguments: "{}" } },
        { id: "call_2", function: { name: "read", arguments: "{}" } },
    ];
    expect(messagesAfter(answer, "the file")).toEqual([
        answer.message,
        { role: "tool", content: "the file", tool_call_id: "call_1" },
        { role: "tool", content: "Error: read one file at a time.", tool_call_id: "call_2" },
    ]);
});

test("without a tool call of the model, one takes the place of its answer", () => {
    const [assistantMessage, toolMessage] = messagesAfter(answerWith(5000, 0), "the file");
    expect(assistantMessage).toMatchObject({ role: "assistant", content: "", tool_calls: [{ id: "call_read" }] });
    expect(toolMessage).toEqual({ role: "tool", content: "the file", tool_call_id: "call_read" });
});
