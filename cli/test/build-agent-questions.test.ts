// Each question of bin/eval-build-agent.sh must accept its own right answer and refuse a wrong one.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { answerProblem } from "../src/eval-questions.ts";

const QUESTIONS_DIR = path.resolve(import.meta.dir, "../../eval/build-agent/questions");
const WRONG_ANSWER = "PaymentRefunder in src/Service/PaymentRefunder.php does it.";

function readQuestions(setName: string, file: string) {
    return JSON.parse(readFileSync(path.join(QUESTIONS_DIR, setName, file), "utf8"));
}

for (const setName of readdirSync(QUESTIONS_DIR)) {
    const oneFileQuestions = readQuestions(setName, "one-file.json");
    const severalFilesQuestions = readQuestions(setName, "several-files.json");
    const questions = [...oneFileQuestions, ...severalFilesQuestions];

    for (const question of questions) {
        test(`${setName} ${question.id} accepts its reference and refuses a wrong answer`, () => {
            expect(answerProblem(question.reference, question)).toBe("");
            expect(answerProblem(WRONG_ANSWER, question)).not.toBe("");
        });
    }

    for (const question of oneFileQuestions) {
        test(`${setName} ${question.id} has a reference that names its file`, () => {
            expect(question.reference).toContain(question.source);
        });
    }

    for (const question of severalFilesQuestions) {
        test(`${setName} ${question.id} needs several files, and its reference names each of them`, () => {
            expect(question.sources.length).toBeGreaterThan(1);
            for (const source of question.sources) {
                expect(question.reference).toContain(source);
            }
        });
    }

    test(`${setName} has a different id for each question`, () => {
        const ids = questions.map((question) => question.id);
        expect(new Set(ids).size).toBe(ids.length);
    });
}
