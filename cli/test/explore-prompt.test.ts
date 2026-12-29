import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "bun:test";
import { listProjectFiles, readIgnoreRules } from "../../opencode/config/search/project-files.ts";
import { explorePrompt } from "../src/explore-prompt.ts";

function makeProject(files: string[]): string {
    const projectDir = mkdtempSync(path.join(os.tmpdir(), "explore-prompt-"));
    for (const file of files) {
        mkdirSync(path.dirname(path.join(projectDir, file)), { recursive: true });
        writeFileSync(path.join(projectDir, file), "");
    }
    return projectDir;
}

test("listProjectFiles lists files folder by folder and skips hidden and dependency folders", () => {
    const projectDir = makeProject([
        "composer.json",
        "src/Service/VatCalculator.php",
        "src/Controller/InvoiceController.php",
        "config/services.yaml",
        "vendor/symfony/x.php",
        "var/cache/y.php",
        ".git/config",
        ".env",
    ]);
    expect(listProjectFiles(projectDir)).toEqual({
        paths: ["composer.json", "config/services.yaml", "src/Controller/InvoiceController.php", "src/Service/VatCalculator.php"],
        truncated: false,
    });
});

test("listProjectFiles skips the build output and caches of other languages", () => {
    const projectDir = makeProject([
        "Cargo.toml",
        "src/main.rs",
        "target/debug/main.d",
        "app/__pycache__/models.cpython-313.pyc",
        "app/models.py",
        "venv/lib/x.py",
    ]);
    expect(listProjectFiles(projectDir).paths).toEqual(["Cargo.toml", "app/models.py", "src/main.rs"]);
});

test("listProjectFiles skips bin and obj only next to a .NET project file", () => {
    const projectDir = makeProject([
        "bin/release.sh",
        "Shop/Shop.csproj",
        "Shop/Program.cs",
        "Shop/bin/Debug/Shop.dll",
        "Shop/obj/project.assets.json",
    ]);
    expect(listProjectFiles(projectDir).paths).toEqual(["bin/release.sh", "Shop/Program.cs", "Shop/Shop.csproj"]);
});

test("listProjectFiles leaves out what the simple lines of .gitignore name", () => {
    const projectDir = makeProject([
        "README.md",
        "app.log",
        "generated/schema.ts",
        "src/generated/api.ts",
        "src/index.ts",
        "storage/logs/today.txt",
        "tmp",
    ]);
    writeFileSync(
        path.join(projectDir, ".gitignore"),
        "# comment\n*.log\ngenerated/\n/storage/logs\ntmp/\n!keep.log\nsrc/**/*.map\n",
    );
    // "tmp/" names only a folder, so the file tmp stays.
    expect(listProjectFiles(projectDir).paths).toEqual(["README.md", "tmp", "src/index.ts"]);
});

test("readIgnoreRules reads names, paths and suffixes and leaves out other wildcards", () => {
    const projectDir = makeProject([]);
    writeFileSync(path.join(projectDir, ".gitignore"), "dist\n/build/\napp/cache\n*.pyc\n!x\nfoo*bar\n**/tmp\n\n");
    expect(readIgnoreRules(projectDir)).toEqual([
        { pattern: "dist", kind: "name", foldersOnly: false },
        { pattern: "build", kind: "path", foldersOnly: true },
        { pattern: "app/cache", kind: "path", foldersOnly: false },
        { pattern: ".pyc", kind: "suffix", foldersOnly: false },
    ]);
});

test("listProjectFiles stops at the maximum and says so", () => {
    const projectDir = makeProject(["a.php", "b.php", "c.php"]);
    expect(listProjectFiles(projectDir, 2)).toEqual({ paths: ["a.php", "b.php"], truncated: true });
});

test("explorePrompt holds the question, the rule against general knowledge and the files", () => {
    const files = { paths: ["src/Service/VatCalculator.php"], truncated: false };
    const prompt = explorePrompt("Which VAT rate applies in Germany?", files, null, []);
    expect(prompt).not.toContain("Hints");
    expect(prompt).toContain("Question about the project in the current folder: Which VAT rate applies in Germany?");
    expect(prompt).toContain("not from what you know in general");
    expect(prompt).toContain("The project's files (1):\nsrc/Service/VatCalculator.php");
});

test("explorePrompt says when the list is cut off or empty", () => {
    expect(explorePrompt("q", { paths: ["a"], truncated: true }, null, [])).toContain("there are more, find them with glob");
    expect(explorePrompt("q", { paths: [], truncated: false }, null, [])).toContain("could not be listed");
});

test("explorePrompt puts the caller's hints after the question, to be checked in the files", () => {
    const prompt = explorePrompt("How old must a token be before it is purged?", { paths: ["a"], truncated: false }, "PurgeApiTokensCommand", []);
    expect(prompt).toContain(
        "How old must a token be before it is purged?\n\nHints from the one who asks, to start the search with. Check them in the files: PurgeApiTokensCommand",
    );
});

test("explorePrompt lists documentation first, as pointers that the code must confirm", () => {
    const files = { paths: ["AGENTS.md", "README.md", "docs/billing.md", "src/Service/VatCalculator.php"], truncated: false };
    const prompt = explorePrompt("Which VAT rate applies in Germany?", files, null, []);
    expect(prompt).toContain(
        "The project's documentation (3). Read a file that fits the question for names to search, but it can be out of date: answer from the code.\n" +
            "AGENTS.md\nREADME.md\ndocs/billing.md\n\n" +
            "The project's other files (1):\nsrc/Service/VatCalculator.php",
    );
});

test("explorePrompt names the project's languages when a marker file is listed", () => {
    const prompt = explorePrompt("q", { paths: ["go.mod", "main.go"], truncated: false }, null, []);
    expect(prompt).toContain("The project is written in: Go (go.mod). Search for the names and files of that language.");
    expect(explorePrompt("q", { paths: ["main.go"], truncated: false }, null, [])).not.toContain("written in");
});

test("explorePrompt folds the largest folders of a large project and says how to find their files", () => {
    const paths = ["src/Security/ProjectVoter.php"];
    for (let index = 1; index <= 500; index++) {
        paths.push(`migrations/Version${String(index).padStart(3, "0")}.php`);
    }
    const prompt = explorePrompt("Who may edit a project?", { paths, truncated: false }, null, []);
    expect(prompt).toContain(
        "The project's files (501). The largest folders are not listed, only counted, each followed by its files whose names" +
            " fit the question. Find the other files in such a folder with glob or grep:\n" +
            "src/Security/ProjectVoter.php\nmigrations/ (500 files, not listed)",
    );
});

test("explorePrompt shows the code that a search found, with a mark for the lines left out, before the file list", () => {
    const hits = [
        { path: "src/pump.py", lines: [{ number: 3, text: "PUMP_SPEED = 40" }, { number: 9, text: "return PUMP_SPEED" }] },
        { path: "src/pump_test_data.py", lines: [] },
    ];
    const prompt = explorePrompt("How fast does the pump run?", { paths: ["src/pump.py"], truncated: false }, null, hits);
    expect(prompt).toContain(
        "A search of every file for the words of the question found these files, the best first, with the code around those words." +
            " Each line starts with its number, and ... stands for lines that are left out." +
            " Read this code first. When it does not hold the whole answer, read the rest of these files, or search on:" +
            " the answer can be in another file.\n" +
            "src/pump.py\n  3: PUMP_SPEED = 40\n  ...\n  9: return PUMP_SPEED\nsrc/pump_test_data.py\n\n" +
            "The project's files (1):",
    );
});

test("explorePrompt says nothing about a search that found nothing", () => {
    expect(explorePrompt("q", { paths: ["a"], truncated: false }, null, [])).not.toContain("A search of every file");
});
