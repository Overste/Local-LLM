// The prompt that `local-llm mcp` gives the explore agent. A small local model searched for
// phrases such as "order paid" instead of the names the code uses, did not find the files, and
// then said there was nothing. With the project's file list in the prompt it sees names such as
// OrderPaidSubscriber.php before its first search.
import { readdirSync } from "node:fs";
import path from "node:path";

// Enough for the files of a small or medium project; a larger one gets the first ones and a note.
export const MAXIMUM_LISTED_FILES = 400;

// Folders that hold no code of the project itself, or so many files that they would push out
// the ones that matter.
const SKIPPED_FOLDERS = new Set([".git", "node_modules", "vendor", "var", "cache", "dist", "build", "out", "coverage"]);

export interface ProjectFiles {
    paths: string[];
    // True when the project has more files than MAXIMUM_LISTED_FILES.
    truncated: boolean;
}

// Lists the project's files relative to its folder, sorted, folder by folder. Hidden files and
// folders are left out, as are the folders in SKIPPED_FOLDERS.
export function listProjectFiles(projectDir: string, maximum: number = MAXIMUM_LISTED_FILES): ProjectFiles {
    const paths: string[] = [];
    let truncated = false;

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
                if (!SKIPPED_FOLDERS.has(entry.name)) {
                    subfolders.push(relativePath);
                }
                continue;
            }
            if (!entry.isFile()) {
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
