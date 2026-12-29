import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "bun:test";
import {
    MAXIMUM_EXTRA_HIT_FILES,
    MAXIMUM_EXTRA_SHOWN_CHARACTERS,
    MAXIMUM_HIT_FILES,
    MAXIMUM_LINE_CHARACTERS,
    MAXIMUM_PASSAGE_LINES,
    MAXIMUM_SHOWN_CHARACTERS,
    readSearchedFiles,
    searchFiles,
    searchProject,
    searchTerms,
} from "../../opencode/config/search/explore-search.ts";

// Writes the files of a project and returns its folder and their paths, sorted.
function makeProject(files: Record<string, string | Buffer>): { projectDir: string; paths: string[] } {
    const projectDir = mkdtempSync(path.join(os.tmpdir(), "explore-search-"));
    for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(projectDir, file)), { recursive: true });
        writeFileSync(path.join(projectDir, file), content);
    }
    return { projectDir, paths: Object.keys(files).sort() };
}

test("searchTerms gives the words of the question without endings, and whole names from the hints", () => {
    expect(searchTerms("How long are uploaded files stored?", "See pump_speed and SeatPlanner.")).toEqual([
        "long",
        "upload",
        "stor",
        "see",
        "pump",
        "speed",
        "seatplanner",
        "pump_speed",
    ]);
});

test("searchProject shows a short file that holds a word of the question whole, with line numbers", async () => {
    const { projectDir, paths } = makeProject({
        "src/pump.py": "import os\n\nPUMP_SPEED = 40\n",
        "src/valve.py": "def open_valve():\n    pass\n",
    });
    expect(await searchProject(projectDir, paths, "How fast does the pump run?", null)).toEqual([
        { path: "src/pump.py", lines: [{ number: 1, text: "import os" }, { number: 2, text: "" }, { number: 3, text: "PUMP_SPEED = 40" }] },
    ]);
});

test("searchProject finds a word inside a longer name, whatever its case", async () => {
    const { projectDir, paths } = makeProject({
        "lib/limits.ts": "const LOCKOUT_MINUTES = 15;\n",
        "lib/other.ts": "const x = 1;\n",
    });
    const hits = await searchProject(projectDir, paths, "How long does a lockout last?", null);
    expect(hits.map((hit) => hit.path)).toEqual(["lib/limits.ts"]);
});

test("searchProject puts a file with the words together on one line before a file with one of them", async () => {
    const { projectDir, paths } = makeProject({
        "a/first.py": "pump = 1\n",
        "b/second.py": "speed = 2\n",
        "c/third.py": "x = 0\npump_speed = 3\n",
    });
    const hits = await searchProject(projectDir, paths, "What is the pump speed?", null);
    expect(hits[0].path).toBe("c/third.py");
});

test("searchProject lets a rare word count for more than a word that most files hold", async () => {
    const files: Record<string, string> = {};
    for (let index = 0; index < 10; index++) {
        files[`src/module${index}.py`] = "user = load()\nuser.save()\nuser.check()\n";
    }
    files["src/zeta.py"] = "def anonymize(record):\n    return None\n";
    const { projectDir, paths } = makeProject(files);
    const hits = await searchProject(projectDir, paths, "Where is a user anonymized?", null);
    expect(hits[0].path).toBe("src/zeta.py");
});

test("searchProject puts code before a test and documentation with the same line", async () => {
    const { projectDir, paths } = makeProject({
        "README.md": "The pump speed is 40.\n",
        "tests/test_pump.py": "pump speed = 40\n",
        "src/control.py": "pump speed = 40\n",
    });
    const hits = await searchProject(projectDir, paths, "What is the pump speed?", null);
    expect(hits[0].path).toBe("src/control.py");
});

test("searchProject skips binary files, very large files and lock files", async () => {
    const { projectDir, paths } = makeProject({
        "image.bin": Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from("pump speed")]),
        "data/large.sql": `${"-- filler\n".repeat(40000)}pump speed\n`,
        "package-lock.json": '{"pump": "speed"}\n',
        "src/control.py": "pump speed = 40\n",
    });
    const hits = await searchProject(projectDir, paths, "What is the pump speed?", null);
    expect(hits.map((hit) => hit.path)).toEqual(["src/control.py"]);
});

// A function of a few lines, long enough together to make a file that is not shown whole.
function pythonFunction(name: string, body: string): string {
    return `def ${name}():\n    ${body}\n    return True\n\n\n`;
}

test("searchProject limits the files, the code shown and the length of a line", async () => {
    const files: Record<string, string> = {};
    for (let index = 0; index < MAXIMUM_HIT_FILES + 5; index++) {
        files[`src/pump${index}.py`] = `pump speed ${"x".repeat(500)}\n`.repeat(MAXIMUM_PASSAGE_LINES);
    }
    const { projectDir, paths } = makeProject(files);
    const hits = await searchProject(projectDir, paths, "What is the pump speed?", null);
    expect(hits.length).toBe(MAXIMUM_HIT_FILES);
    let shownCharacters = 0;
    for (const line of hits.flatMap((hit) => hit.lines)) {
        expect(line.text.length).toBeLessThanOrEqual(MAXIMUM_LINE_CHARACTERS);
        shownCharacters += line.text.length;
    }
    expect(shownCharacters).toBeGreaterThan(0);
    expect(shownCharacters).toBeLessThanOrEqual(MAXIMUM_SHOWN_CHARACTERS);
});

test("searchProject shows the whole functions of a long file that hold the words, in the order of the file", async () => {
    const otherFunctions = pythonFunction("wait", "sleep(1)").repeat(MAXIMUM_PASSAGE_LINES);
    const { projectDir, paths } = makeProject({
        "src/control.py":
            pythonFunction("start", "pump.on()") + otherFunctions + pythonFunction("set_level", "pump.speed = 40") + otherFunctions,
    });
    const hits = await searchProject(projectDir, paths, "What is the pump speed?", null);
    const setLevelLine = 1 + 5 + 5 * MAXIMUM_PASSAGE_LINES;
    expect(hits[0].lines).toEqual([
        { number: 1, text: "def start():" },
        { number: 2, text: "    pump.on()" },
        { number: 3, text: "    return True" },
        { number: setLevelLine, text: "def set_level():" },
        { number: setLevelLine + 1, text: "    pump.speed = 40" },
        { number: setLevelLine + 2, text: "    return True" },
    ]);
});

test("searchProject shows code of every file before a second piece of the best file", async () => {
    const otherFunctions = pythonFunction("wait", "sleep(1)").repeat(MAXIMUM_PASSAGE_LINES);
    const longBody = Array(50).fill(`pump_speed = "${"x".repeat(120)}"`).join("\n    ");
    const { projectDir, paths } = makeProject({
        "src/best.py": (pythonFunction("run", longBody) + otherFunctions).repeat(3),
        "src/second.py": pythonFunction("stop", "pump.speed = 0"),
    });
    const hits = await searchProject(projectDir, paths, "What is the pump speed?", null);
    expect(hits.map((hit) => hit.path)).toEqual(["src/best.py", "src/second.py"]);
    expect(hits[1].lines.length).toBe(3);
});

test("searchProject shows the start of a file that it found by its name alone", async () => {
    const { projectDir, paths } = makeProject({ "notes/pump.txt": "40\n", "notes/empty-pump.txt": "" });
    expect(await searchProject(projectDir, paths, "What is in the pump notes?", null)).toEqual([
        { path: "notes/empty-pump.txt", lines: [] },
        { path: "notes/pump.txt", lines: [{ number: 1, text: "40" }] },
    ]);
});

test("searchProject adds the files that only the extra words find after the files of the question", async () => {
    const { projectDir, paths } = makeProject({
        "src/a.py": "rpm = 40\n",
        "src/b.py": "pump = 1\n",
        "src/c.py": "x = 0\n",
    });
    const hitsOfQuestion = await searchProject(projectDir, paths, "How fast does the pump run?", null);
    expect(hitsOfQuestion.map((hit) => hit.path)).toEqual(["src/b.py"]);

    const hits = await searchProject(projectDir, paths, "How fast does the pump run?", null, ["rpm", "pump"]);
    expect(hits).toEqual([...hitsOfQuestion, { path: "src/a.py", lines: [{ number: 1, text: "rpm = 40" }] }]);
});

test("searchProject keeps the files of the question as they are when extra words find other files", async () => {
    const files: Record<string, string> = {};
    for (let index = 0; index < MAXIMUM_HIT_FILES + 2; index++) {
        files[`src/part${index}.py`] = "pump = 1\n";
    }
    for (let index = 0; index < MAXIMUM_EXTRA_HIT_FILES + 2; index++) {
        files[`src/speed${index}.py`] = "rpm = 40\n";
    }
    const { projectDir, paths } = makeProject(files);
    const hitsOfQuestion = await searchProject(projectDir, paths, "How fast does the pump run?", null);
    expect(hitsOfQuestion.length).toBe(MAXIMUM_HIT_FILES);

    const hits = await searchProject(projectDir, paths, "How fast does the pump run?", null, ["rpm"]);
    expect(hits.slice(0, MAXIMUM_HIT_FILES)).toEqual(hitsOfQuestion);
    expect(hits.slice(MAXIMUM_HIT_FILES).map((hit) => hit.path)).toEqual(["src/speed0.py", "src/speed1.py", "src/speed2.py"]);
});

test("searchProject shows at most MAXIMUM_EXTRA_SHOWN_CHARACTERS of the files that the extra words add", async () => {
    const longFunction = ["def set_rpm():"];
    for (let index = 0; index < 50; index++) {
        longFunction.push(`    rpm_${index} = "${"x".repeat(10)}"`);
    }
    const files: Record<string, string> = { "src/a.py": "pump = 1\n" };
    for (let index = 0; index < MAXIMUM_EXTRA_HIT_FILES; index++) {
        files[`src/speed${index}.py`] = `${longFunction.join("\n")}\n`;
    }
    const { projectDir, paths } = makeProject(files);
    const hits = await searchProject(projectDir, paths, "How fast does the pump run?", null, ["rpm"]);
    expect(hits.map((hit) => hit.path)).toEqual(["src/a.py", "src/speed0.py", "src/speed1.py", "src/speed2.py"]);
    let extraCharacters = 0;
    for (const hit of hits.slice(1)) {
        for (const line of hit.lines) {
            extraCharacters += line.text.length;
        }
    }
    // Two of the three functions fit, the third file is named without code.
    expect(hits[1].lines.length).toBe(51);
    expect(hits[3].lines.length).toBe(0);
    expect(extraCharacters).toBeLessThanOrEqual(MAXIMUM_EXTRA_SHOWN_CHARACTERS);
});

test("readSearchedFiles keeps the order of the list when it reads many files at the same time", async () => {
    const files: Record<string, string> = {};
    for (let index = 100; index < 200; index++) {
        // The first files are the largest, so they are read last.
        files[`src/part${index}.py`] = `part = ${index}\n`.repeat(2000 - 10 * index);
    }
    const { projectDir, paths } = makeProject(files);
    const readFiles = await readSearchedFiles(projectDir, [...paths, "src/gone.py"]);
    expect(readFiles.map((file) => file.path)).toEqual(paths);
    expect(readFiles[99].text.startsWith("part = 199\n")).toBe(true);
});

test("searchProject uses the hints as well", async () => {
    const { projectDir, paths } = makeProject({
        "src/a.py": "class SeatPlanner:\n    pass\n",
        "src/b.py": "class Other:\n    pass\n",
    });
    const hits = await searchProject(projectDir, paths, "How does it work?", "SeatPlanner");
    expect(hits.map((hit) => hit.path)).toEqual(["src/a.py"]);
});

test("searchProject finds nothing for a question without words to search", async () => {
    const { projectDir, paths } = makeProject({ "src/a.py": "what = 1\n" });
    expect(await searchProject(projectDir, paths, "What is this?", null)).toEqual([]);
});

test("searchProject leaves out a file that cannot be read", async () => {
    const { projectDir, paths } = makeProject({ "src/a.py": "pump = 1\n" });
    const hits = await searchProject(projectDir, [...paths, "src/gone.py"], "pump?", null);
    expect(hits.map((hit) => hit.path)).toEqual(["src/a.py"]);
});

test("searchProject puts code before generated code and translations with the same line", async () => {
    const { projectDir, paths } = makeProject({
        "api/generated/client.ts": "pump speed = 40\n",
        "api/schema.generated.ts": "pump speed = 40\n",
        "locales/en.json": '{"pump speed": "Pump speed"}\n',
        "src/control.ts": "pump speed = 40\n",
    });
    const hits = await searchProject(projectDir, paths, "What is the pump speed?", null);
    expect(hits[0].path).toBe("src/control.ts");
});

// Lines of filler code that hold no word of a question about the pump.
function fillerLines(count: number): string {
    const lines: string[] = [];
    for (let index = 0; index < count; index++) {
        lines.push(`valve_${index} = open_valve(${index})`);
    }
    return lines.join("\n");
}

test("searchProject puts a short file about the subject before a long file that mentions it once", async () => {
    const { projectDir, paths } = makeProject({
        "src/a_long.py": `${fillerLines(300)}\nset_pump_speed(40)\n`,
        "src/b_short.py": "PUMP_SPEED = 40\n\ndef set_pump_speed(speed):\n    pump.speed = speed\n",
    });
    const hits = await searchProject(projectDir, paths, "How is the pump speed set?", null);
    expect(hits.map((hit) => hit.path)).toEqual(["src/b_short.py", "src/a_long.py"]);
});

test("searchProject puts a file that holds a word on several lines before one of the same length that holds it once", async () => {
    const { projectDir, paths } = makeProject({
        "src/a_once.py": `start_pump()\n${fillerLines(9)}\n`,
        "src/b_often.py": `start_pump()\nstop_pump()\npump_speed = 40\ncheck_pump()\n${fillerLines(6)}\n`,
    });
    const hits = await searchProject(projectDir, paths, "What does the pump do?", null);
    expect(hits.map((hit) => hit.path)).toEqual(["src/b_often.py", "src/a_once.py"]);
});

test("searchFiles searches files that were read before, with the same result as searchProject", async () => {
    const { projectDir, paths } = makeProject({
        "src/pump.py": "import os\n\nPUMP_SPEED = 40\n",
        "src/valve.py": "def open_valve():\n    pass\n",
        "yarn.lock": "pump@1.0.0:\n",
    });
    const files = await readSearchedFiles(projectDir, paths);
    expect(files.map((file) => file.path)).toEqual(["src/pump.py", "src/valve.py"]);
    expect(searchFiles(files, "How fast does the pump run?", null)).toEqual(await searchProject(projectDir, paths, "How fast does the pump run?", null));
});
