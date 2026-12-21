import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "bun:test";
import { FORBIDDEN_NAME_WORDS, growProject, moduleNames } from "../src/explore-grow.ts";

const exploreSetDir = path.join(import.meta.dir, "..", "..", "eval", "explore");

function listFiles(folder: string): string[] {
    const files: string[] = [];
    for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
        if (entry.isFile()) {
            const fullPath = path.join(entry.parentPath, entry.name);
            files.push(path.relative(folder, fullPath).split(path.sep).join("/"));
        }
    }
    return files;
}

test("size s adds nothing", () => {
    expect(growProject("s")).toEqual([]);
});

test("size m adds about 300 files and size l about 3,000", () => {
    expect(growProject("m").length).toBe(301);
    expect(growProject("l").length).toBe(3001);
});

test("each size always adds the same files", () => {
    expect(growProject("m")).toEqual(growProject("m"));
});

test("the files of size m are the start of the modules of size l", () => {
    const mediumNames = moduleNames("m");
    expect(moduleNames("l").slice(0, mediumNames.length)).toEqual(mediumNames);
});

test("no added file has the path of another", () => {
    const paths = growProject("l").map((file) => file.path);
    expect(new Set(paths).size).toBe(paths.length);
});

test("no module name holds a word of the questions", () => {
    for (const name of moduleNames("l")) {
        for (const word of FORBIDDEN_NAME_WORDS) {
            expect(name.toLowerCase()).not.toContain(word);
        }
    }
});

test("no added file mentions refunds, which the questions say do not exist", () => {
    for (const file of growProject("l")) {
        expect(file.content.toLowerCase()).not.toContain("refund");
        expect(file.path.toLowerCase()).not.toContain("refund");
    }
});

test("neither the added files nor the decoys replace a file of the test project", () => {
    const projectFiles = new Set(listFiles(path.join(exploreSetDir, "project")));
    for (const file of growProject("l")) {
        expect(projectFiles.has(file.path)).toBe(false);
    }
    const decoysDir = path.join(exploreSetDir, "decoys");
    expect(existsSync(decoysDir)).toBe(true);
    for (const decoyPath of listFiles(decoysDir)) {
        expect(projectFiles.has(decoyPath)).toBe(false);
    }
});

// A question about code that does not exist, such as the one about refunds, has no source and
// expects an answer that says so; a decoy may hold the word "not".
test("no decoy holds every expected fact of a question", () => {
    const allQuestions = JSON.parse(readFileSync(path.join(exploreSetDir, "questions.json"), "utf8")) as {
        id: string;
        expect: string[];
        source: string;
    }[];
    const questions = allQuestions.filter((question) => question.source !== "");
    const decoysDir = path.join(exploreSetDir, "decoys");
    for (const decoyPath of listFiles(decoysDir)) {
        const content = `${decoyPath}\n${readFileSync(path.join(decoysDir, decoyPath), "utf8")}`;
        for (const question of questions) {
            const allFound = question.expect.every((pattern) => new RegExp(pattern, "i").test(content));
            expect({ decoy: decoyPath, question: question.id, allFound }).toEqual({
                decoy: decoyPath,
                question: question.id,
                allFound: false,
            });
        }
    }
});
