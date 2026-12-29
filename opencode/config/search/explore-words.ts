// Asks the local model which words the code for a question may hold, before the search of
// explore-search.ts. A question in plain words, such as "How long is a visitor remembered?",
// shares no word with code that says SESSION_LIFETIME. A model knows what programmers call such
// things. Its words are only searched for: a word that the code does not hold finds nothing.

export interface ChatModel {
    // Of the OpenAI-compatible API, such as http://127.0.0.1:11434/v1
    baseUrl: string;
    name: string;
}

// The model gave no words. The caller then searches without them.
export class NoExtraWordsError extends Error {}

// The most words taken from the model's reply. It is asked for fewer, see extraWordsPrompt.
export const MAXIMUM_EXTRA_WORDS = 30;

// The model writes about 40 tokens. More than this is a reply that went wrong.
const MAXIMUM_REPLY_TOKENS = 120;

// A loaded model answers in a few seconds. A model that still loads takes longer: the question is
// then searched without extra words.
const REPLY_TIMEOUT_MS = 30_000;

const WORD_PATTERN = /[A-Za-z][A-Za-z0-9_]*/g;

// hints is what the one who asks already knows, or null.
export function extraWordsPrompt(question: string, hints: string | null): string {
    const lines: string[] = [];
    lines.push("A programmer searches a code base with a plain text search to answer this question:");
    lines.push(question);
    if (hints !== null) {
        lines.push(`The programmer already knows: ${hints}`);
    }
    lines.push("");
    lines.push(
        "Which words does the code for this contain? Give at most 15 search words: likely names of settings, constants, functions and classes," +
            " and other words that programmers use for these things. One per line, the most likely first. Only the words.",
    );
    return lines.join("\n");
}

// The words in the model's reply, in its order, each once. The model writes one per line, at
// times between backticks or after a bullet.
export function parseExtraWords(reply: string): string[] {
    const words: string[] = [];
    for (const word of reply.match(WORD_PATTERN) ?? []) {
        if (words.length >= MAXIMUM_EXTRA_WORDS) {
            break;
        }
        if (!words.includes(word)) {
            words.push(word);
        }
    }
    return words;
}

// The text of the first choice in the answer of /v1/chat/completions, or null.
function replyText(body: unknown): string | null {
    if (typeof body !== "object" || body === null || !("choices" in body) || !Array.isArray(body.choices)) {
        return null;
    }
    const message = body.choices[0]?.message;
    if (typeof message !== "object" || message === null || typeof message.content !== "string") {
        return null;
    }
    return message.content;
}

// Asks the model for the extra words of a question. Ollama and the other model servers both answer
// /chat/completions. Throws a NoExtraWordsError when the model gives no reply in time.
export async function askExtraWords(model: ChatModel, question: string, hints: string | null, signal: AbortSignal): Promise<string[]> {
    const url = `${model.baseUrl}/chat/completions`;
    const request = {
        model: model.name,
        messages: [{ role: "user", content: extraWordsPrompt(question, hints) }],
        max_tokens: MAXIMUM_REPLY_TOKENS,
        // The same words for the same question, so a measurement can be repeated.
        temperature: 0,
        // A model that thinks first would take many times longer for a list of words.
        reasoning_effort: "none",
        stream: false,
    };
    let response: Response;
    let body: unknown;
    try {
        response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(request),
            signal: AbortSignal.any([signal, AbortSignal.timeout(REPLY_TIMEOUT_MS)]),
        });
        if (!response.ok) {
            throw new NoExtraWordsError(`POST ${url} answered ${response.status}: ${(await response.text()).trim()}`);
        }
        body = await response.json();
    } catch (error) {
        if (error instanceof NoExtraWordsError) {
            throw error;
        }
        const reason = error instanceof Error ? error.message : String(error);
        throw new NoExtraWordsError(`POST ${url} failed: ${reason}`);
    }
    const text = replyText(body);
    if (text === null) {
        throw new NoExtraWordsError(`POST ${url} answered without a text`);
    }
    return parseExtraWords(text);
}
