import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "bun:test";
import {
    MAXIMUM_HIT_FILES,
    MAXIMUM_LINES_PER_FILE,
    MAXIMUM_LINE_CHARACTERS,
    readSearchedFiles,
    searchFiles,
    searchProject,
    searchTerms,
} from "../src/explore-search.ts";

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

test("searchProject finds the line that holds a word of the question, with its number", () => {
    const { projectDir, paths } = makeProject({
        "src/pump.py": "import os\n\nPUMP_SPEED = 40\n",
        "src/valve.py": "def open_valve():\n    pass\n",
    });
    expect(searchProject(projectDir, paths, "How fast does the pump run?", null)).toEqual([
        { path: "src/pump.py", lines: [{ number: 3, text: "PUMP_SPEED = 40" }] },
    ]);
});

test("searchProject finds a word inside a longer name, whatever its case", () => {
    const { projectDir, paths } = makeProject({
        "lib/limits.ts": "const LOCKOUT_MINUTES = 15;\n",
        "lib/other.ts": "const x = 1;\n",
    });
    const hits = searchProject(projectDir, paths, "How long does a lockout last?", null);
    expect(hits.map((hit) => hit.path)).toEqual(["lib/limits.ts"]);
});

test("searchProject puts a file with the words together on one line before a file with one of them", () => {
    const { projectDir, paths } = makeProject({
        "a/first.py": "pump = 1\n",
        "b/second.py": "speed = 2\n",
        "c/third.py": "x = 0\npump_speed = 3\n",
    });
    const hits = searchProject(projectDir, paths, "What is the pump speed?", null);
    expect(hits[0]).toEqual({ path: "c/third.py", lines: [{ number: 2, text: "pump_speed = 3" }] });
});

test("searchProject lets a rare word count for more than a word that most files hold", () => {
    const files: Record<string, string> = {};
    for (let index = 0; index < 10; index++) {
        files[`src/module${index}.py`] = "user = load()\nuser.save()\nuser.check()\n";
    }
    files["src/zeta.py"] = "def anonymize(record):\n    return None\n";
    const { projectDir, paths } = makeProject(files);
    const hits = searchProject(projectDir, paths, "Where is a user anonymized?", null);
    expect(hits[0].path).toBe("src/zeta.py");
});

test("searchProject puts code before a test and documentation with the same line", () => {
    const { projectDir, paths } = makeProject({
        "README.md": "The pump speed is 40.\n",
        "tests/test_pump.py": "pump speed = 40\n",
        "src/control.py": "pump speed = 40\n",
    });
    const hits = searchProject(projectDir, paths, "What is the pump speed?", null);
    expect(hits[0].path).toBe("src/control.py");
});

test("searchProject skips binary files, very large files and lock files", () => {
    const { projectDir, paths } = makeProject({
        "image.bin": Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from("pump speed")]),
        "data/large.sql": `${"-- filler\n".repeat(40000)}pump speed\n`,
        "package-lock.json": '{"pump": "speed"}\n',
        "src/control.py": "pump speed = 40\n",
    });
    const hits = searchProject(projectDir, paths, "What is the pump speed?", null);
    expect(hits.map((hit) => hit.path)).toEqual(["src/control.py"]);
});

test("searchProject limits the files, the lines of a file and the length of a line", () => {
    const files: Record<string, string> = {};
    for (let index = 0; index < MAXIMUM_HIT_FILES + 5; index++) {
        files[`src/pump${index}.py`] = `${"pump speed\n".repeat(MAXIMUM_LINES_PER_FILE + 3)}pump speed ${"x".repeat(500)}\n`;
    }
    const { projectDir, paths } = makeProject(files);
    const hits = searchProject(projectDir, paths, "What is the pump speed?", null);
    expect(hits.length).toBe(MAXIMUM_HIT_FILES);
    for (const hit of hits) {
        expect(hit.lines.length).toBe(MAXIMUM_LINES_PER_FILE);
        for (const line of hit.lines) {
            expect(line.text.length).toBeLessThanOrEqual(MAXIMUM_LINE_CHARACTERS);
        }
    }
});

test("searchProject gives the lines of a file in the order of the file", () => {
    const { projectDir, paths } = makeProject({
        "src/control.py": "pump = 1\nother = 2\npump speed = 40\nspeed = 3\n",
    });
    const hits = searchProject(projectDir, paths, "What is the pump speed?", null);
    expect(hits[0].lines.map((line) => line.number)).toEqual([1, 3, 4]);
});

test("searchProject uses the hints as well", () => {
    const { projectDir, paths } = makeProject({
        "src/a.py": "class SeatPlanner:\n    pass\n",
        "src/b.py": "class Other:\n    pass\n",
    });
    const hits = searchProject(projectDir, paths, "How does it work?", "SeatPlanner");
    expect(hits.map((hit) => hit.path)).toEqual(["src/a.py"]);
});

test("searchProject finds nothing for a question without words to search", () => {
    const { projectDir, paths } = makeProject({ "src/a.py": "what = 1\n" });
    expect(searchProject(projectDir, paths, "What is this?", null)).toEqual([]);
});

test("searchProject leaves out a file that cannot be read", () => {
    const { projectDir, paths } = makeProject({ "src/a.py": "pump = 1\n" });
    expect(searchProject(projectDir, [...paths, "src/gone.py"], "pump?", null).map((hit) => hit.path)).toEqual(["src/a.py"]);
});

test("searchProject puts code before generated code and translations with the same line", () => {
    const { projectDir, paths } = makeProject({
        "api/generated/client.ts": "pump speed = 40\n",
        "api/schema.generated.ts": "pump speed = 40\n",
        "locales/en.json": '{"pump speed": "Pump speed"}\n',
        "src/control.ts": "pump speed = 40\n",
    });
    const hits = searchProject(projectDir, paths, "What is the pump speed?", null);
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

test("searchProject puts a short file about the subject before a long file that mentions it once", () => {
    const { projectDir, paths } = makeProject({
        "src/a_long.py": `${fillerLines(300)}\nset_pump_speed(40)\n`,
        "src/b_short.py": "PUMP_SPEED = 40\n\ndef set_pump_speed(speed):\n    pump.speed = speed\n",
    });
    const hits = searchProject(projectDir, paths, "How is the pump speed set?", null);
    expect(hits.map((hit) => hit.path)).toEqual(["src/b_short.py", "src/a_long.py"]);
});

test("searchProject puts a file that holds a word on several lines before one of the same length that holds it once", () => {
    const { projectDir, paths } = makeProject({
        "src/a_once.py": `start_pump()\n${fillerLines(9)}\n`,
        "src/b_often.py": `start_pump()\nstop_pump()\npump_speed = 40\ncheck_pump()\n${fillerLines(6)}\n`,
    });
    const hits = searchProject(projectDir, paths, "What does the pump do?", null);
    expect(hits.map((hit) => hit.path)).toEqual(["src/b_often.py", "src/a_once.py"]);
});

test("searchFiles searches files that were read before, with the same result as searchProject", () => {
    const { projectDir, paths } = makeProject({
        "src/pump.py": "import os\n\nPUMP_SPEED = 40\n",
        "src/valve.py": "def open_valve():\n    pass\n",
        "yarn.lock": "pump@1.0.0:\n",
    });
    const files = readSearchedFiles(projectDir, paths);
    expect(files.map((file) => file.path)).toEqual(["src/pump.py", "src/valve.py"]);
    expect(searchFiles(files, "How fast does the pump run?", null)).toEqual(searchProject(projectDir, paths, "How fast does the pump run?", null));
});
