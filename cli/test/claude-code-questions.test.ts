// Each question of eval/claude-code must accept its own right answer and refuse a wrong one.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { answerProblem } from "../src/claude-code-eval.ts";

const SETS_DIR = path.resolve(import.meta.dir, "../../eval/claude-code");
const WRONG_ANSWER = "PaymentRefunder in src/Service/PaymentRefunder.php does it.";

const setNames = readdirSync(SETS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

for (const setName of setNames) {
    const questions = JSON.parse(readFileSync(path.join(SETS_DIR, setName, "questions.json"), "utf8"));

    for (const question of questions) {
        test(`${setName} ${question.id} accepts its reference and refuses a wrong answer`, () => {
            expect(answerProblem(question.reference, question)).toBe("");
            expect(answerProblem(WRONG_ANSWER, question)).not.toBe("");
        });

        test(`${setName} ${question.id} needs several files, and its reference names each of them`, () => {
            expect(question.sources.length).toBeGreaterThan(1);
            for (const source of question.sources) {
                expect(question.reference).toContain(source);
            }
        });
    }

    test(`${setName} has a different id for each question, also compared with eval/explore-projects`, () => {
        const singleFileQuestions = JSON.parse(readFileSync(path.join(SETS_DIR, "../explore-projects", setName, "questions.json"), "utf8"));
        const ids = [...questions, ...singleFileQuestions].map((question: { id: string }) => question.id);
        expect(new Set(ids).size).toBe(ids.length);
    });
}
