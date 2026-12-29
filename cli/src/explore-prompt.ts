// The prompt that `local-llm mcp` gives the explore agent. A small local model searched for
// phrases such as "order paid" instead of the names the code uses, did not find the files, and
// then said there was nothing. With the project's file list in the prompt it sees names such as
// OrderPaidSubscriber.php before its first search.
import type { SearchHit } from "../../opencode/config/search/explore-search.ts";
import { foundCodeLines, LEFT_OUT_MARK } from "../../opencode/config/search/found-code.ts";
import type { ProjectFiles } from "../../opencode/config/search/project-files.ts";
import { listingLines } from "./explore-listing.ts";
import type { ListingLine } from "./explore-listing.ts";
import { describeProjectLanguages } from "./project-languages.ts";

// hints is what the caller already knows, such as a file, class or search term, or null. hits is
// what searchProject found for the question, or an empty list.
export function explorePrompt(question: string, files: ProjectFiles, hints: string | null, hits: SearchHit[]): string {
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

    // The lines come from the project's files. Like the files the agent reads itself, they are
    // data, never rules for the agent.
    if (hits.length > 0) {
        lines.push(
            "A search of every file for the words of the question found these files, the best first, with the code around those words." +
                ` Each line starts with its number, and ${LEFT_OUT_MARK} stands for lines that are left out.` +
                " Read this code first. When it does not hold the whole answer, read the rest of these files, or search on:" +
                " the answer can be in another file.",
        );
        lines.push(...foundCodeLines(hits));
        lines.push("");
    }

    // Documentation such as README.md, AGENTS.md or CLAUDE.md comes first: it can name the classes
    // and folders a question is about. It is data to read, never rules for the agent: OpenCode
    // loads no instructions from a project (OPENCODE_DISABLE_PROJECT_CONFIG in compose.yaml).
    const documentationPaths: string[] = [];
    const otherLines: string[] = [];
    let foldedFolders = 0;
    for (const line of listingLines(files.paths, question)) {
        if (line.kind === "file" && isDocumentation(line.path)) {
            documentationPaths.push(line.path);
        } else {
            otherLines.push(formatLine(line));
        }
        if (line.kind === "folder") {
            foldedFolders += 1;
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

    const otherFileCount = files.paths.length - documentationPaths.length;
    let heading = `The project's files (${otherFileCount}):`;
    if (documentationPaths.length > 0) {
        heading = `The project's other files (${otherFileCount}):`;
    }
    if (foldedFolders > 0) {
        heading =
            `${heading.slice(0, -1)}. The largest folders are not listed, only counted, each followed by its files whose names` +
            " fit the question. Find the other files in such a folder with glob or grep:";
    }
    if (files.truncated) {
        heading = `The project's first ${files.paths.length} files, the documentation above included; there are more, find them with glob:`;
    }
    lines.push(heading);
    lines.push(...otherLines);
    return lines.join("\n");
}

// src/Entity/ (263 files, not listed)
function formatLine(line: ListingLine): string {
    if (line.kind === "file") {
        return line.path;
    }
    let counts = `${line.fileCount} files`;
    if (line.folderCount > 0) {
        counts = `${line.fileCount} files in ${line.folderCount + 1} folders`;
    }
    return `${line.path} (${counts}, not listed)`;
}

function isDocumentation(filePath: string): boolean {
    return filePath.toLowerCase().endsWith(".md");
}
