// Makes a copy of a Symfony project larger for bin/eval-explore.sh, see cli/src/explore-grow.ts.
//   bun cli/scripts/grow-explore-project.ts <project> --size <s|m|l> [--decoys <folder>]
// It adds the files of the size to the project folder, so run it on a copy. With --decoys it also
// copies the files of that folder into the project, at the same paths: files that look like an
// answer but are not, such as a class nobody calls any more. Size s adds nothing, also no decoys.
// It stops before it writes anything when a file it would add exists already.

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { growProject, PROJECT_SIZES } from "../src/explore-grow.ts";
import type { ProjectSize } from "../src/explore-grow.ts";

function fail(message: string): never {
    process.stderr.write(`error: ${message}\n`);
    process.exit(1);
}

// The files in a folder and its subfolders, relative to it, with forward slashes.
function listFiles(folder: string): string[] {
    const files: string[] = [];
    const folders = [folder];
    while (folders.length > 0) {
        const current = folders.pop() as string;
        for (const entry of readdirSync(current, { withFileTypes: true })) {
            const fullPath = path.join(current, entry.name);
            if (entry.isDirectory()) {
                folders.push(fullPath);
            } else if (entry.isFile()) {
                files.push(path.relative(folder, fullPath).split(path.sep).join("/"));
            }
        }
    }
    return files.sort();
}

function isDirectory(folder: string): boolean {
    return existsSync(folder) && statSync(folder).isDirectory();
}

const args = process.argv.slice(2);
let projectDir: string | null = null;
let size: ProjectSize | null = null;
let decoysDir: string | null = null;
for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    const value = args[index + 1];
    if (arg === "--size" || arg === "--decoys") {
        if (value === undefined) {
            fail(`${arg} needs a value`);
        }
        index += 1;
        if (arg === "--size") {
            const knownSize = PROJECT_SIZES.find((known) => known === value);
            if (knownSize === undefined) {
                fail(`unknown size '${value}'; the sizes are ${PROJECT_SIZES.join(", ")}`);
            }
            size = knownSize;
        } else {
            decoysDir = value;
        }
        continue;
    }
    if (arg.startsWith("-") || projectDir !== null) {
        fail(`unknown argument '${arg}'`);
    }
    projectDir = arg;
}

if (projectDir === null || size === null) {
    fail("name the project folder and the size: bun cli/scripts/grow-explore-project.ts <project> --size <s|m|l>");
}
if (!isDirectory(projectDir)) {
    fail(`there is no folder at ${projectDir}`);
}
if (decoysDir !== null && !isDirectory(decoysDir)) {
    fail(`there is no decoys folder at ${decoysDir}`);
}
if (size === "s") {
    process.stderr.write("Size s adds nothing.\n");
    process.exit(0);
}

const generatedFiles = growProject(size);
let decoyPaths: string[] = [];
if (decoysDir !== null) {
    decoyPaths = listFiles(decoysDir);
}

// The project's own files stay as they are: an added file must not replace one.
const addedPaths = [...generatedFiles.map((file) => file.path), ...decoyPaths];
const existingPaths = addedPaths.filter((addedPath) => existsSync(path.join(projectDir, addedPath)));
if (existingPaths.length > 0) {
    fail(`the project has these files already, so it cannot grow to size ${size}: ${existingPaths.slice(0, 5).join(", ")}`);
}

for (const file of generatedFiles) {
    const target = path.join(projectDir, file.path);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.content);
}
if (decoysDir !== null) {
    for (const decoyPath of decoyPaths) {
        const target = path.join(projectDir, decoyPath);
        mkdirSync(path.dirname(target), { recursive: true });
        cpSync(path.join(decoysDir, decoyPath), target);
    }
}
process.stderr.write(`Added ${generatedFiles.length} files and ${decoyPaths.length} decoys for size ${size}.\n`);
