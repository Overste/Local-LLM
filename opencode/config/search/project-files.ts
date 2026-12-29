// The list of a project's files: for the search of explore-search.ts, and for the prompt of the
// explore agent.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// The most files listProjectFiles reads, so a huge folder does not keep the question waiting. The
// prompt shows far fewer: explore-listing.ts folds large folders into one line each.
export const MAXIMUM_WALKED_FILES = 20000;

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
    // True when the project has more files than MAXIMUM_WALKED_FILES.
    truncated: boolean;
}

// Lists the project's files relative to its folder, sorted, folder by folder. Hidden files and
// folders are left out, as are the folders in SKIPPED_FOLDERS, .NET build output and what the
// simple lines of the project's .gitignore name.
export function listProjectFiles(projectDir: string, maximum: number = MAXIMUM_WALKED_FILES): ProjectFiles {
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
