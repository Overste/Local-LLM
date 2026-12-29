// Measures, without a model, how well the search of explore-search.ts finds the files that hold
// the answer. The search runs before the explore agent starts, and what it does not find, a small
// model rarely finds after it.
//
//   bun scripts/measure-explore-search.ts <project>... [--maximum <n>] [--verbose]
//       Asks the subjects of the last commits of each project, which must be a git checkout with
//       history, and looks for the files each commit changed. At most n questions per project,
//       default 100.
//   bun scripts/measure-explore-search.ts <project> --questions <questions.json> [--hints] [--verbose]
//       Asks the questions of a question set, and looks for the source file of each. For several
//       projects, give --questions once for each project, in the same order.
//
// --verbose prints the place of the file for each question, and whether the right code is shown.
// --extra-words <words.json> also searches for the words that the file gives for a question:
//     the words a model proposed, as explore_code asks them, see opencode/config/search/explore-words.ts.
// --ask-model, with --extra-words, asks the model of the local-llm config for the words of each
//     question that the file does not hold yet, and saves them in the file.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readSearchedFiles, searchFiles } from "../../opencode/config/search/explore-search.ts";
import type { SearchedFile, SearchHit } from "../../opencode/config/search/explore-search.ts";
import { askExtraWords, NoExtraWordsError } from "../../opencode/config/search/explore-words.ts";
import { listProjectFiles } from "../../opencode/config/search/project-files.ts";
import { loadConfig } from "../src/config.ts";
import { currentHost } from "../src/host.ts";
import { chatModel } from "../src/model-server.ts";
import { HarnessError } from "../src/output.ts";
import { addedLines, GIT_LOG_FORMAT, holdsCodeName, mineQuestions, parseGitLog, questionsFromSet } from "../src/explore-search-questions.ts";
import type { SearchQuestion } from "../src/explore-search-questions.ts";
import { changedLineIsShown, countShownFacts, factsInFiles, formatShare, placeOfGoldFile, scoreOfPlaces } from "../src/explore-search-score.ts";

const USAGE = [
    "usage: bun scripts/measure-explore-search.ts <project>... [--maximum <n>] [--verbose]",
    "       bun scripts/measure-explore-search.ts <project> --questions <questions.json> [--hints] [--verbose]",
    "       both take: [--extra-words <words.json> [--ask-model]]",
].join("\n");

const DEFAULT_MAXIMUM_QUESTIONS = 100;
// Many commits make no question, such as merges and commits that change only tests.
const COMMITS_READ_PER_QUESTION = 10;

interface Options {
    projectDirs: string[];
    // Empty, or one file for each project, in the order of projectDirs.
    questionsFiles: string[];
    useHints: boolean;
    // The file with the extra words of each question, see --extra-words, or null.
    extraWordsFile: string | null;
    askModel: boolean;
    verbose: boolean;
    maximumQuestions: number;
}

function fail(message: string): never {
    console.error(message);
    process.exit(2);
}

function parseOptions(args: string[]): Options {
    const options: Options = { projectDirs: [], questionsFiles: [], useHints: false, extraWordsFile: null, askModel: false, verbose: false, maximumQuestions: DEFAULT_MAXIMUM_QUESTIONS };
    for (let index = 0; index < args.length; index++) {
        const argument = args[index];
        if (argument === "--hints") {
            options.useHints = true;
        } else if (argument === "--ask-model") {
            options.askModel = true;
        } else if (argument === "--verbose") {
            options.verbose = true;
        } else if (argument === "--questions") {
            index += 1;
            if (args[index] === undefined) {
                fail(USAGE);
            }
            options.questionsFiles.push(args[index]);
        } else if (argument === "--extra-words") {
            index += 1;
            if (args[index] === undefined) {
                fail(USAGE);
            }
            options.extraWordsFile = args[index];
        } else if (argument === "--maximum") {
            index += 1;
            const maximum = Number(args[index]);
            if (!Number.isInteger(maximum) || maximum < 1) {
                fail(`--maximum must be a whole number of 1 or more\n${USAGE}`);
            }
            options.maximumQuestions = maximum;
        } else if (argument.startsWith("--")) {
            fail(`unknown option ${argument}\n${USAGE}`);
        } else {
            options.projectDirs.push(argument);
        }
    }
    if (options.projectDirs.length === 0) {
        fail(USAGE);
    }
    if (options.askModel && options.extraWordsFile === null) {
        fail(`--ask-model needs --extra-words, the file to save the words in\n${USAGE}`);
    }
    if (options.questionsFiles.length > 0 && options.questionsFiles.length !== options.projectDirs.length) {
        fail(`give --questions once for each project\n${USAGE}`);
    }
    return options;
}

// The commits of the project, newest first, without merges.
function readGitLog(projectDir: string, maximumCommits: number): string {
    const gitArguments = [
        "-C",
        projectDir,
        // Without this, git prints a path with other than ASCII characters between quotes.
        "-c",
        "core.quotePath=false",
        "log",
        "--no-merges",
        "--name-only",
        `--format=${GIT_LOG_FORMAT}`,
        "-n",
        String(maximumCommits),
    ];
    const log = spawnSync("git", gitArguments, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    if (log.status !== 0) {
        fail(`could not read the git history of ${projectDir}: ${log.stderr.trim()}`);
    }
    return log.stdout;
}

// Fills in the lines that the commit of each question added and that the gold files still hold.
function addChangedLines(projectDir: string, questions: SearchQuestion[], files: SearchedFile[]): void {
    const textOfFile = new Map(files.map((file) => [file.path, file.text]));
    for (const question of questions) {
        const showArguments = ["-C", projectDir, "show", "--format=", "--unified=0", "--no-color", question.id, "--", ...question.goldFiles];
        const patch = spawnSync("git", showArguments, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
        if (patch.status !== 0) {
            fail(`could not read commit ${question.id} of ${projectDir}: ${patch.stderr.trim()}`);
        }
        const goldText = question.goldFiles.map((file) => textOfFile.get(file) ?? "").join("\n");
        const goldLines = new Set(goldText.split("\n").map((line) => line.trim()));
        question.changedLines = addedLines(patch.stdout).filter((line) => goldLines.has(line));
    }
}

// What the search did for the questions of one project.
interface ProjectResult {
    name: string;
    // The place of a gold file for each question that names one, or null when none was a hit.
    places: (number | null)[];
    placesWithCodeName: (number | null)[];
    placesInPlainWords: (number | null)[];
    // The questions with changed lines or with facts, so it is known what the right code is.
    questionsWithKnownCode: number;
    rightCodeShown: number;
    // The facts of all answers together that the project's files hold, and how many of them the
    // search shows.
    facts: number;
    factsShown: number;
    // The size of the code shown for each question.
    shownCharacters: number[];
}

function countCharacters(hits: SearchHit[]): number {
    let characters = 0;
    for (const hit of hits) {
        for (const line of hit.lines) {
            characters += line.text.length;
        }
    }
    return characters;
}

// The extra words of each question, by the text of the question.
type ExtraWords = Record<string, string[]>;

function readExtraWords(options: Options): ExtraWords {
    if (options.extraWordsFile === null || !existsSync(options.extraWordsFile)) {
        return {};
    }
    return JSON.parse(readFileSync(options.extraWordsFile, "utf8"));
}

// One question with its words on each line, so a change to the file is easy to read.
function formatExtraWords(extraWords: ExtraWords): string {
    const lines = Object.entries(extraWords).map(([question, words]) => `  ${JSON.stringify(question)}: ${JSON.stringify(words)}`);
    return `{\n${lines.join(",\n")}\n}\n`;
}

// Asks the model for the words of each question that extraWords does not hold yet, and saves
// them after each answer: a model on a CPU takes seconds per question.
async function askMissingWords(questions: SearchQuestion[], extraWords: ExtraWords, wordsFile: string): Promise<void> {
    try {
        const config = loadConfig(currentHost());
        for (const question of questions) {
            if (extraWords[question.question] !== undefined) {
                continue;
            }
            extraWords[question.question] = await askExtraWords(chatModel(config), question.question, null, new AbortController().signal);
            writeFileSync(wordsFile, formatExtraWords(extraWords));
        }
    } catch (error) {
        if (error instanceof HarnessError || error instanceof NoExtraWordsError) {
            fail(`could not ask the model for extra words: ${error.message}`);
        }
        throw error;
    }
}

async function measureProject(
    name: string,
    projectDir: string,
    questions: SearchQuestion[],
    options: Options,
    extraWords: ExtraWords,
): Promise<ProjectResult> {
    const result: ProjectResult = {
        name,
        places: [],
        placesWithCodeName: [],
        placesInPlainWords: [],
        questionsWithKnownCode: 0,
        rightCodeShown: 0,
        facts: 0,
        factsShown: 0,
        shownCharacters: [],
    };
    // Read once: each question searches the same files.
    const files = await readSearchedFiles(projectDir, listProjectFiles(projectDir).paths);
    if (options.questionsFiles.length === 0) {
        addChangedLines(projectDir, questions, files);
    }
    for (const question of questions) {
        if (question.goldFiles.length === 0) {
            continue;
        }
        let hints: string | null = null;
        if (options.useHints) {
            hints = question.hints;
        }
        const hits = searchFiles(files, question.question, hints, extraWords[question.question] ?? []);
        const place = placeOfGoldFile(
            hits.map((hit) => hit.path),
            question.goldFiles,
        );
        result.places.push(place);
        if (holdsCodeName(question.question)) {
            result.placesWithCodeName.push(place);
        } else {
            result.placesInPlainWords.push(place);
        }

        result.shownCharacters.push(countCharacters(hits));

        let codeNote = "";
        let isKnown = false;
        let isShown = false;
        if (question.changedLines.length > 0) {
            isKnown = true;
            isShown = changedLineIsShown(hits, question.goldFiles, question.changedLines);
        }
        if (question.expect.length > 0) {
            const facts = factsInFiles(files, question.expect);
            const shownFacts = countShownFacts(hits, facts);
            result.facts += facts.length;
            result.factsShown += shownFacts;
            isKnown = true;
            isShown = place !== null && shownFacts === facts.length;
            codeNote = `  ${shownFacts}/${facts.length} facts`;
        }
        if (isKnown) {
            result.questionsWithKnownCode += 1;
        }
        if (isShown) {
            result.rightCodeShown += 1;
            codeNote += "  right code";
        }
        if (options.verbose) {
            let placeNote = "not found";
            if (place !== null) {
                placeNote = `place ${place}`;
            }
            console.log(`${result.name}  ${question.id.padEnd(26)} ${placeNote.padEnd(9)}${codeNote}  ${question.question}`);
        }
    }
    return result;
}

function median(numbers: number[]): number {
    const sorted = [...numbers].sort((first, second) => first - second);
    return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function printTable(results: ProjectResult[]): void {
    const rows: string[][] = [["project", "top 1", "top 3", "top 8", "shown", "top 8, code name", "top 8, plain words", "right code", "facts", "characters"]];
    const addRow = (name: string, selected: ProjectResult[]): void => {
        const score = scoreOfPlaces(selected.flatMap((result) => result.places));
        const withCodeName = scoreOfPlaces(selected.flatMap((result) => result.placesWithCodeName));
        const inPlainWords = scoreOfPlaces(selected.flatMap((result) => result.placesInPlainWords));
        let questionsWithKnownCode = 0;
        let rightCodeShown = 0;
        let facts = 0;
        let factsShown = 0;
        for (const result of selected) {
            questionsWithKnownCode += result.questionsWithKnownCode;
            rightCodeShown += result.rightCodeShown;
            facts += result.facts;
            factsShown += result.factsShown;
        }
        rows.push([
            name,
            formatShare(score.top1, score.questions),
            formatShare(score.top3, score.questions),
            formatShare(score.top8, score.questions),
            formatShare(score.shown, score.questions),
            formatShare(withCodeName.top8, withCodeName.questions),
            formatShare(inPlainWords.top8, inPlainWords.questions),
            formatShare(rightCodeShown, questionsWithKnownCode),
            formatShare(factsShown, facts),
            String(median(selected.flatMap((result) => result.shownCharacters))),
        ]);
    };
    for (const result of results) {
        addRow(result.name, [result]);
    }
    if (results.length > 1) {
        addRow("total", results);
    }

    const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
    for (const row of rows) {
        const cells = row.map((cell, column) => cell.padEnd(widths[column]));
        console.log(cells.join("  ").trimEnd());
    }
    console.log("");
    console.log("Cells: questions with a file of the answer at that place, of the questions asked, and the 95% interval.");
    console.log("top 8 counts each question with such a file among the first 8 files shown: the words of the question give at most 8.");
    console.log("shown counts each question with such a file among all files shown, so also the ones that only the extra words find.");
    console.log("code name: the question holds a name as the code writes it, such as pump_speed or pump.py.");
    console.log("right code: for a commit, the search shows a line that the commit changed; for a question set, it shows");
    console.log("a file of the answer and every fact of the answer that the project's files hold.");
    console.log("facts: of the facts of all answers that the project's files hold, how many the search shows.");
    console.log("characters: the median size of the code shown for a question.");
}

const options = parseOptions(process.argv.slice(2));
const extraWords = readExtraWords(options);
const results: ProjectResult[] = [];
for (let index = 0; index < options.projectDirs.length; index++) {
    const projectDir = options.projectDirs[index];
    let questions: SearchQuestion[];
    // A question set is named after its folder, such as explore, and a project after its own.
    let name = path.basename(path.resolve(projectDir));
    if (options.questionsFiles.length > 0) {
        const questionsFile = options.questionsFiles[index];
        name = path.basename(path.dirname(path.resolve(questionsFile)));
        questions = questionsFromSet(JSON.parse(readFileSync(questionsFile, "utf8")));
    } else {
        const commits = parseGitLog(readGitLog(projectDir, options.maximumQuestions * COMMITS_READ_PER_QUESTION));
        questions = mineQuestions(commits, listProjectFiles(projectDir).paths, options.maximumQuestions);
    }
    if (options.askModel && options.extraWordsFile !== null) {
        await askMissingWords(questions, extraWords, options.extraWordsFile);
    }
    results.push(await measureProject(name, projectDir, questions, options, extraWords));
}
if (options.verbose) {
    console.log("");
}
printTable(results);
