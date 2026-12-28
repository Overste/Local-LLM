import { expect, test } from "bun:test";
import {
    addedLines,
    GIT_LOG_FORMAT,
    holdsCodeName,
    mineQuestions,
    parseGitLog,
    questionFromSubject,
    questionsFromSet,
} from "../src/explore-search-questions.ts";

// What "git log --name-only" prints with GIT_LOG_FORMAT for two commits.
const RECORD = "\x1e";
const FIELD = "\x1f";
const GIT_LOG_OUTPUT =
    `${RECORD}1111111111aaaaaaaaaa${FIELD}Fix the pump speed after a restart (#12)${FIELD}\n\nsrc/pump.py\nsrc/valve.py\n` +
    `${RECORD}2222222222bbbbbbbbbb${FIELD}Bump pycurl to 7.49.1${FIELD}\n\nrequirements.txt\n`;

test("the git log format separates commits and fields with characters a subject cannot hold", () => {
    expect(GIT_LOG_FORMAT).toBe("%x1e%H%x1f%s%x1f");
});

test("parseGitLog gives each commit with its subject and its changed files", () => {
    expect(parseGitLog(GIT_LOG_OUTPUT)).toEqual([
        { hash: "1111111111aaaaaaaaaa", subject: "Fix the pump speed after a restart (#12)", files: ["src/pump.py", "src/valve.py"] },
        { hash: "2222222222bbbbbbbbbb", subject: "Bump pycurl to 7.49.1", files: ["requirements.txt"] },
    ]);
});

test("parseGitLog gives a commit without changed files an empty list", () => {
    expect(parseGitLog(`${RECORD}3333333333${FIELD}Start the project${FIELD}\n`)).toEqual([{ hash: "3333333333", subject: "Start the project", files: [] }]);
});

test("questionFromSubject drops the number of the pull request at the end", () => {
    expect(questionFromSubject("Fix the pump speed after a restart (#12)")).toBe("Fix the pump speed after a restart");
});

test("questionFromSubject gives nothing for a subject about dependencies, a merge, a release or a revert", () => {
    expect(questionFromSubject("Bump pycurl to 7.49.1 in the image")).toBeNull();
    expect(questionFromSubject("Deps: Updated PHP package versions")).toBeNull();
    expect(questionFromSubject("Merge pull request #6007 from someone/branch")).toBeNull();
    expect(questionFromSubject("Release version 2.4 of the app")).toBeNull();
    expect(questionFromSubject('Revert "Fix the pump speed after a restart"')).toBeNull();
    expect(questionFromSubject("chore(deps): update the lock file of the app")).toBeNull();
});

test("questionFromSubject gives nothing for a subject of fewer than four words", () => {
    expect(questionFromSubject("Fix the test")).toBeNull();
    expect(questionFromSubject("Fix the pump speed")).toBe("Fix the pump speed");
});

test("mineQuestions asks the subject of a commit, and expects the files it changed", () => {
    const commits = parseGitLog(GIT_LOG_OUTPUT);
    const questions = mineQuestions(commits, ["src/pump.py", "src/valve.py", "requirements.txt"], 10);
    expect(questions).toEqual([
        {
            id: "11111111",
            question: "Fix the pump speed after a restart",
            hints: null,
            goldFiles: ["src/pump.py", "src/valve.py"],
            changedLines: [],
            expect: [],
        },
    ]);
});

test("mineQuestions leaves out a changed file that the project no longer has, and tests and documentation", () => {
    const commits = [
        {
            hash: "4444444444",
            subject: "Stop the pump when the tank is empty",
            files: ["src/pump.py", "src/removed.py", "tests/test_pump.py", "docs/pump.md"],
        },
    ];
    const questions = mineQuestions(commits, ["src/pump.py", "tests/test_pump.py", "docs/pump.md"], 10);
    expect(questions.map((question) => question.goldFiles)).toEqual([["src/pump.py"]]);
});

test("mineQuestions leaves out a commit that changed only tests or documentation", () => {
    const commits = [{ hash: "5555555555", subject: "Describe the pump in the manual", files: ["docs/pump.md"] }];
    expect(mineQuestions(commits, ["docs/pump.md"], 10)).toEqual([]);
});

test("mineQuestions leaves out a commit that changed more than ten files", () => {
    const files: string[] = [];
    for (let index = 0; index < 11; index++) {
        files.push(`src/part${index}.py`);
    }
    const commits = [{ hash: "6666666666", subject: "Rename the speed setting in every part", files }];
    expect(mineQuestions(commits, files, 10)).toEqual([]);
});

test("mineQuestions stops at the most questions asked for, newest commit first", () => {
    const commits = [
        { hash: "aaaaaaaa11", subject: "Stop the pump when the tank is empty", files: ["src/pump.py"] },
        { hash: "bbbbbbbb22", subject: "Open the valve before the pump starts", files: ["src/valve.py"] },
        { hash: "cccccccc33", subject: "Close the valve after the pump stops", files: ["src/valve.py"] },
    ];
    const questions = mineQuestions(commits, ["src/pump.py", "src/valve.py"], 2);
    expect(questions.map((question) => question.id)).toEqual(["aaaaaaaa", "bbbbbbbb"]);
});

test("mineQuestions asks the same subject only once", () => {
    const commits = [
        { hash: "aaaaaaaa11", subject: "Stop the pump when the tank is empty", files: ["src/pump.py"] },
        { hash: "bbbbbbbb22", subject: "Stop the pump when the tank is empty", files: ["src/valve.py"] },
    ];
    expect(mineQuestions(commits, ["src/pump.py", "src/valve.py"], 10).length).toBe(1);
});

test("questionsFromSet reads the questions of a set, with the source file as the expected file", () => {
    const set = [
        { id: "pump-speed", question: "How fast does the pump run?", hints: "Pump class.", expect: ["\\b40\\b"], source: "src/pump.py" },
        { id: "no-heater", question: "Which class heats the tank?", expect: ["\\bno\\b"], source: null },
    ];
    expect(questionsFromSet(set)).toEqual([
        { id: "pump-speed", question: "How fast does the pump run?", hints: "Pump class.", goldFiles: ["src/pump.py"], changedLines: [], expect: ["\\b40\\b"] },
        { id: "no-heater", question: "Which class heats the tank?", hints: null, goldFiles: [], changedLines: [], expect: ["\\bno\\b"] },
    ]);
});

test("holdsCodeName tells a question with a name from the code from one in plain words", () => {
    expect(holdsCodeName("Fix pump_speed after a restart")).toBe(true);
    expect(holdsCodeName("Fix SeatPlanner for wide rooms")).toBe(true);
    expect(holdsCodeName("Fix the title in pump.py")).toBe(true);
    expect(holdsCodeName("Fix `speed` after a restart")).toBe(true);
    expect(holdsCodeName("Fix the pump speed after a restart.")).toBe(false);
    expect(holdsCodeName("Fix the pump speed, e.g. after a restart")).toBe(false);
});

test("addedLines gives the text of the lines a commit added, without short ones", () => {
    const patch = [
        "diff --git a/src/pump.py b/src/pump.py",
        "--- a/src/pump.py",
        "+++ b/src/pump.py",
        "@@ -3 +3,2 @@",
        "-    PUMP_SPEED = 30",
        "+    PUMP_SPEED = 40",
        "+    }",
    ].join("\n");
    expect(addedLines(patch)).toEqual(["PUMP_SPEED = 40"]);
});
