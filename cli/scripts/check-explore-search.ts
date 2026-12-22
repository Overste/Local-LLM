// Shows, without a model, where the search of explore-search.ts puts the file that each question
// of a set is about: bun scripts/check-explore-search.ts <project> <questions.json> [--hints]
// A question whose source file is not among the hits starts the explore agent without that help.
import { readFileSync } from "node:fs";
import { listProjectFiles } from "../src/explore-prompt.ts";
import { searchProject } from "../src/explore-search.ts";

interface Question {
    id: string;
    question: string;
    hints?: string;
    source: string;
}

const [projectDir, questionsFile, option] = process.argv.slice(2);
if (projectDir === undefined || questionsFile === undefined) {
    console.error("usage: bun scripts/check-explore-search.ts <project> <questions.json> [--hints]");
    process.exit(2);
}
const useHints = option === "--hints";
const questions = JSON.parse(readFileSync(questionsFile, "utf8")) as Question[];
const files = listProjectFiles(projectDir);

let questionsWithSource = 0;
let found = 0;
for (const question of questions) {
    let hints: string | null = null;
    if (useHints && question.hints !== undefined && question.hints !== "") {
        hints = question.hints;
    }
    const startedAt = Date.now();
    const hits = searchProject(projectDir, files.paths, question.question, hints);
    const milliseconds = Date.now() - startedAt;
    let place = "no source";
    if (question.source !== "") {
        questionsWithSource += 1;
        const index = hits.findIndex((hit) => hit.path === question.source);
        place = "not found";
        if (index !== -1) {
            found += 1;
            place = `place ${index + 1}`;
        }
    }
    console.log(`${question.id.padEnd(26)} ${place.padEnd(10)} ${String(hits.length).padStart(2)} files ${String(milliseconds).padStart(5)} ms`);
}
console.log(`\nThe source file is among the hits for ${found} of ${questionsWithSource} questions, in ${files.paths.length} files.`);
