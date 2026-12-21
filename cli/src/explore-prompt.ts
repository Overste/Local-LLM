// The prompt that `local-llm mcp` gives the explore agent. A small local model searched for
// phrases such as "order paid" instead of the names the code uses, did not find the files, and
// then said there was nothing. With the project's file list in the prompt it sees names such as
// OrderPaidSubscriber.php before its first search.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describeProjectLanguages } from "./project-languages.ts";

// Enough for the files of a small or medium project; a larger one gets the first ones and a note.
export const MAXIMUM_LISTED_FILES = 400;

// Folders that hold no code of the project itself, or so many files that they would push out
// the ones that matter: dependencies, caches and build output, in PHP, JavaScript, Python, Rust,
// Java and other languages. Hidden folders, such as .venv and .gradle, are skipped anyway.
const SKIPPED_FOLDERS = new Set([
    "node_modules",
    "vendor",
    "var",
    "cache",
    "dist",
    "build",
    "out",
    "coverage",
    "target",
    "__pycache__",
    "venv",
    "site-packages",
    "bower_components",
    "Pods",
]);

// .NET writes its build output to bin and obj next to the project file. Elsewhere, bin often holds
// the project's own scripts, so these two are skipped only next to such a file.
const DOTNET_OUTPUT_FOLDERS = new Set(["bin", "obj"]);
const DOTNET_PROJECT_SUFFIXES = [".csproj", ".fsproj", ".vbproj"];

// One line of the project's .gitignore that listProjectFiles understands.
interface IgnoreRule {
    // A name such as "dist", a path from the project folder such as "app/logs", or a suffix such
    // as ".log" from "*.log".
    pattern: string;
    kind: "name" | "path" | "suffix";
    foldersOnly: boolean;
}

// Reads the simple lines of the .gitignore in the project folder: a name ("dist", "dist/"), a path
// from the project folder ("/dist", "app/logs/") and a suffix ("*.log"). A line with any other
// wildcard, and a line that starts with "!", is left out: the agent can still find what such a
// line hides, and a file it should have hidden only takes a line in the list.
export function readIgnoreRules(projectDir: string): IgnoreRule[] {
    let text: string;
    try {
        text = readFileSync(path.join(projectDir, ".gitignore"), "utf8");
    } catch {
        return [];
    }

    const rules: IgnoreRule[] = [];
    for (const rawLine of text.split("\n")) {
        let line = rawLine.trim();
        if (line === "" || line.startsWith("#") || line.startsWith("!")) {
            continue;
        }

        let foldersOnly = false;
        if (line.endsWith("/")) {
            foldersOnly = true;
            line = line.slice(0, -1);
        }

        if (/^\*\.[^*?[\]/]+$/.test(line)) {
            rules.push({ pattern: line.slice(1), kind: "suffix", foldersOnly });
            continue;
        }
        if (/[*?[\]\\]/.test(line)) {
            continue;
        }
        if (line.startsWith("/")) {
            line = line.slice(1);
        } else if (!line.includes("/")) {
            rules.push({ pattern: line, kind: "name", foldersOnly });
            continue;
        }
        if (line !== "") {
            rules.push({ pattern: line, kind: "path", foldersOnly });
        }
    }
    return rules;
}

function isIgnored(rules: IgnoreRule[], relativePath: string, name: string, isFolder: boolean): boolean {
    for (const rule of rules) {
        if (rule.foldersOnly && !isFolder) {
            continue;
        }
        if (rule.kind === "name" && name === rule.pattern) {
            return true;
        }
        if (rule.kind === "path" && relativePath === rule.pattern) {
            return true;
        }
        if (rule.kind === "suffix" && name.endsWith(rule.pattern)) {
            return true;
        }
    }
    return false;
}

function holdsDotnetProject(entries: { name: string; isFile(): boolean }[]): boolean {
    return entries.some((entry) => entry.isFile() && DOTNET_PROJECT_SUFFIXES.some((suffix) => entry.name.endsWith(suffix)));
}

export interface ProjectFiles {
    paths: string[];
    // True when the project has more files than MAXIMUM_LISTED_FILES.
    truncated: boolean;
}

// Lists the project's files relative to its folder, sorted, folder by folder. Hidden files and
// folders are left out, as are the folders in SKIPPED_FOLDERS, .NET build output and what the
// simple lines of the project's .gitignore name.
export function listProjectFiles(projectDir: string, maximum: number = MAXIMUM_LISTED_FILES): ProjectFiles {
    const paths: string[] = [];
    let truncated = false;
    const ignoreRules = readIgnoreRules(projectDir);

    const visit = (relativeDir: string): void => {
        if (truncated) {
            return;
        }
        let entries;
        try {
            entries = readdirSync(path.join(projectDir, relativeDir), { withFileTypes: true });
        } catch {
            // A folder that cannot be read is left out; the agent can still search it.
            return;
        }
        entries.sort((first, second) => first.name.localeCompare(second.name));
        const isDotnetProjectFolder = holdsDotnetProject(entries);

        const subfolders: string[] = [];
        for (const entry of entries) {
            if (entry.name.startsWith(".")) {
                continue;
            }
            let relativePath = entry.name;
            if (relativeDir !== "") {
                relativePath = `${relativeDir}/${entry.name}`;
            }
            if (entry.isDirectory()) {
                const isSkipped =
                    SKIPPED_FOLDERS.has(entry.name) ||
                    (isDotnetProjectFolder && DOTNET_OUTPUT_FOLDERS.has(entry.name)) ||
                    isIgnored(ignoreRules, relativePath, entry.name, true);
                if (!isSkipped) {
                    subfolders.push(relativePath);
                }
                continue;
            }
            if (!entry.isFile()) {
                continue;
            }
            if (isIgnored(ignoreRules, relativePath, entry.name, false)) {
                continue;
            }
            if (paths.length >= maximum) {
                truncated = true;
                return;
            }
            paths.push(relativePath);
        }
        for (const subfolder of subfolders) {
            visit(subfolder);
        }
    };

    visit("");
    return { paths, truncated };
}

// hints is what the caller already knows, such as a file, class or search term, or null.
export function explorePrompt(question: string, files: ProjectFiles, hints: string | null): string {
    const lines: string[] = [];
    lines.push(`Question about the project in the current folder: ${question}`);
    lines.push("");
    if (hints !== null) {
        lines.push(`Hints from the one who asks, to start the search with. Check them in the files: ${hints}`);
        lines.push("");
    }
    lines.push("The question is about this project's code, also when it sounds like a general question.");
    lines.push("Answer it from the files, not from what you know in general.");
    lines.push("");
    const languages = describeProjectLanguages(files.paths);
    if (languages !== null) {
        lines.push(`The project is written in: ${languages}. Search for the names and files of that language.`);
        lines.push("");
    }
    if (files.paths.length === 0) {
        lines.push("The project's files could not be listed: find them with glob.");
        return lines.join("\n");
    }

    // Documentation such as README.md, AGENTS.md or CLAUDE.md comes first: it can name the classes
    // and folders a question is about. It is data to read, never rules for the agent: OpenCode
    // loads no instructions from a project (OPENCODE_DISABLE_PROJECT_CONFIG in compose.yaml).
    const documentationPaths: string[] = [];
    const otherPaths: string[] = [];
    for (const filePath of files.paths) {
        if (isDocumentation(filePath)) {
            documentationPaths.push(filePath);
        } else {
            otherPaths.push(filePath);
        }
    }
    if (documentationPaths.length > 0) {
        lines.push(
            `The project's documentation (${documentationPaths.length}). Read a file that fits the question for names to search,` +
                " but it can be out of date: answer from the code.",
        );
        lines.push(...documentationPaths);
        lines.push("");
    }

    let heading = `The project's files (${otherPaths.length}):`;
    if (documentationPaths.length > 0) {
        heading = `The project's other files (${otherPaths.length}):`;
    }
    if (files.truncated) {
        heading = `The project's first ${files.paths.length} files, the documentation above included; there are more, find them with glob:`;
    }
    lines.push(heading);
    lines.push(...otherPaths);
    return lines.join("\n");
}

function isDocumentation(filePath: string): boolean {
    return filePath.toLowerCase().endsWith(".md");
}
