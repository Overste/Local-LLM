import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "bun:test";
import { listProjectFiles, readIgnoreRules } from "../../opencode/config/search/project-files.ts";

function makeProject(files: string[]): string {
    const projectDir = mkdtempSync(path.join(os.tmpdir(), "project-files-"));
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
    expect(listProjectFiles(projectDir)).toEqual([
        "composer.json",
        "config/services.yaml",
        "src/Controller/InvoiceController.php",
        "src/Service/VatCalculator.php",
    ]);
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
    expect(listProjectFiles(projectDir)).toEqual(["Cargo.toml", "app/models.py", "src/main.rs"]);
});

test("listProjectFiles skips bin and obj only next to a .NET project file", () => {
    const projectDir = makeProject([
        "bin/release.sh",
        "Shop/Shop.csproj",
        "Shop/Program.cs",
        "Shop/bin/Debug/Shop.dll",
        "Shop/obj/project.assets.json",
    ]);
    expect(listProjectFiles(projectDir)).toEqual(["bin/release.sh", "Shop/Program.cs", "Shop/Shop.csproj"]);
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
    expect(listProjectFiles(projectDir)).toEqual(["README.md", "tmp", "src/index.ts"]);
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

test("listProjectFiles stops at the maximum", () => {
    const projectDir = makeProject(["a.php", "b.php", "c.php"]);
    expect(listProjectFiles(projectDir, 2)).toEqual(["a.php", "b.php"]);
});
