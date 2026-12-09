import readline from "node:readline/promises";
import { HarnessError } from "./output.ts";

// Returns null when the input is closed before an answer arrives.
async function readAnswer(promptText: string): Promise<string | null> {
    // A new interface on input that has ended would wait forever.
    if (process.stdin.readableEnded || process.stdin.destroyed) {
        return null;
    }
    const lineReader = readline.createInterface({ input: process.stdin, output: process.stderr });
    const inputClosed = new Promise<null>((resolve) => {
        lineReader.once("close", () => resolve(null));
    });
    // Without a SIGINT listener, readline closes on Ctrl+C, which would look like the end of the input.
    const interrupted = new Promise<never>((_, reject) => {
        lineReader.once("SIGINT", () => reject(new HarnessError("stopped with Ctrl+C")));
    });
    try {
        return await Promise.race([lineReader.question(promptText), inputClosed, interrupted]);
    } finally {
        lineReader.close();
    }
}

export async function ask(question: string, defaultAnswer?: string): Promise<string> {
    let promptText = `${question}: `;
    if (defaultAnswer !== undefined && defaultAnswer !== "") {
        promptText = `${question} [${defaultAnswer}]: `;
    }

    for (;;) {
        const answer = await readAnswer(promptText);
        if (answer === null) {
            if (defaultAnswer !== undefined) {
                return defaultAnswer;
            }
            throw new HarnessError(`no answer to: ${question}`);
        }

        const trimmedAnswer = answer.trim();
        if (trimmedAnswer !== "") {
            return trimmedAnswer;
        }
        if (defaultAnswer !== undefined) {
            return defaultAnswer;
        }
    }
}

export async function confirm(question: string): Promise<boolean> {
    const answer = await readAnswer(`${question} [Y/n]: `);
    if (answer === null) {
        return false;
    }
    const normalizedAnswer = answer.trim().toLowerCase();
    return ["", "y", "yes", "j", "ja"].includes(normalizedAnswer);
}
