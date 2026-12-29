// The code that the search finds for a request, and that code as text for a model. The files in this
// folder run in local-llm itself and, for the plugin found-code.ts, inside OpenCode in the
// container. So they import nothing but each other and what Node has.
import { searchProject } from "./explore-search.ts";
import type { HitLine, SearchHit } from "./explore-search.ts";
import { askExtraWords, NoExtraWordsError } from "./explore-words.ts";
import type { ChatModel } from "./explore-words.ts";
import { listProjectFiles } from "./project-files.ts";
import { questionWords } from "./question-words.ts";

// Stands for the lines between two pieces of code of one file.
export const LEFT_OUT_MARK = "...";

// The path of each file that a search found, followed by the code shown of it.
export function foundCodeLines(hits: SearchHit[]): string[] {
    const lines: string[] = [];
    for (const hit of hits) {
        lines.push(hit.path);
        lines.push(...numberedLines(hit.lines));
    }
    return lines;
}

// "  12: def refund(order):" for each line, with a mark where lines of the file are left out.
function numberedLines(hitLines: HitLine[]): string[] {
    const numbered: string[] = [];
    let previousNumber: number | null = null;
    for (const hitLine of hitLines) {
        if (previousNumber !== null && hitLine.number > previousNumber + 1) {
            numbered.push(`  ${LEFT_OUT_MARK}`);
        }
        numbered.push(`  ${hitLine.number}: ${hitLine.text}`);
        previousNumber = hitLine.number;
    }
    return numbered;
}

function withCode(hits: SearchHit[]): SearchHit[] {
    return hits.filter((hit) => hit.lines.length > 0);
}

// The note that says where the code comes from, followed by the code. Null when there is no code
// to show.
export function foundCodeWithNote(note: string, hits: SearchHit[]): string | null {
    const hitsWithCode = withCode(hits);
    if (hitsWithCode.length === 0) {
        return null;
    }
    return [note, ...foundCodeLines(hitsWithCode)].join("\n");
}

// What an agent reads before the request of the user, which follows right after it. Null when
// there is no code to show.
export function foundCodeBeforeRequest(hits: SearchHit[]): string | null {
    const note =
        "A search of the project for the words of the request below found these files, the best first, with the code around those words." +
        ` Each line starts with its number, and ${LEFT_OUT_MARK} stands for lines that are left out.` +
        " Read this code first. When it does not hold everything you need, read the rest of these files, or search on:" +
        " the right code can be in another file.";
    const code = foundCodeWithNote(note, hits);
    if (code === null) {
        return null;
    }
    return `${code}\n\nThe request:`;
}

const TITLE_START = "Found code: ";
const TITLE_SEPARATOR = ", ";

// What the user sees of the found code.
export function foundCodeTitle(hits: SearchHit[]): string {
    const paths = withCode(hits).map((hit) => hit.path);
    return TITLE_START + paths.join(TITLE_SEPARATOR);
}

// The files in a title that foundCodeTitle made, or null for another text.
export function filesOfFoundCodeTitle(title: string): string[] | null {
    if (!title.startsWith(TITLE_START)) {
        return null;
    }
    return title.slice(TITLE_START.length).split(TITLE_SEPARATOR);
}

export interface FoundCode {
    hits: SearchHit[];
    // Why the model gave no words to search for, or null. The hits are then those of the request.
    problem: string | null;
}

// Searches the project for the code that a request is about.
export async function findCode(projectDir: string, request: string, model: ChatModel, signal: AbortSignal): Promise<FoundCode> {
    const { paths } = listProjectFiles(projectDir);
    if (paths.length === 0 || questionWords(request).length === 0) {
        return { hits: [], problem: null };
    }

    let extraWords: string[] = [];
    let problem: string | null = null;
    try {
        extraWords = await askExtraWords(model, request, null, signal);
    } catch (error) {
        if (!(error instanceof NoExtraWordsError)) {
            throw error;
        }
        problem = error.message;
    }
    return { hits: await searchProject(projectDir, paths, request, null, extraWords), problem };
}
