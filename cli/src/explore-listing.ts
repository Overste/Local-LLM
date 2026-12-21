// Fits a project's file list into the prompt of the explore agent. A small project gets each file
// on a line. In a large one, the list would fill the context of a small model, and a list cut off
// after the first files left out whole folders: with 750 migrations, no file of src/ was listed.
// So the folders that take the most lines are folded, each into one line with its number of
// files, until the list fits. Under a folded folder come the files whose names hold a word of the
// question, so the agent still sees Customer.php in a folded src/Entity when it is asked about
// customers.

// About 4,000 tokens: an eighth of a 32k context.
export const MAXIMUM_LISTED_LINES = 400;

// The most files listed under folded folders because their names fit the question.
export const MAXIMUM_MATCHING_FILES = 40;

// Words of a question that say nothing about which file it is about.
const QUESTION_STOP_WORDS = new Set([
    "about", "after", "allowed", "and", "any", "are", "before", "can", "class", "code", "could", "decide", "decides",
    "does", "file", "files", "for", "from", "give", "has", "have", "how", "into", "its", "made", "make", "many",
    "may", "method", "much", "must", "new", "not", "old", "one", "should", "that", "the", "their", "there",
    "this", "what", "when", "where", "which", "who", "why", "with", "would",
]);

export type ListingLine =
    | { kind: "file"; path: string }
    // A folded folder: its files and subfolders are not listed, only counted.
    | { kind: "folder"; path: string; fileCount: number; folderCount: number };

interface Folder {
    // Relative to the project folder, "" for the project folder itself.
    path: string;
    files: string[];
    subfolders: Folder[];
    folded: boolean;
}

function buildTree(paths: string[]): Folder {
    const root: Folder = { path: "", files: [], subfolders: [], folded: false };
    const foldersByPath = new Map<string, Folder>([["", root]]);

    const findOrAddFolder = (folderPath: string): Folder => {
        const existing = foldersByPath.get(folderPath);
        if (existing !== undefined) {
            return existing;
        }
        const slashIndex = folderPath.lastIndexOf("/");
        const parentPath = slashIndex === -1 ? "" : folderPath.slice(0, slashIndex);
        const parent = findOrAddFolder(parentPath);
        const folder: Folder = { path: folderPath, files: [], subfolders: [], folded: false };
        parent.subfolders.push(folder);
        foldersByPath.set(folderPath, folder);
        return folder;
    };

    for (const filePath of paths) {
        const slashIndex = filePath.lastIndexOf("/");
        const folderPath = slashIndex === -1 ? "" : filePath.slice(0, slashIndex);
        findOrAddFolder(folderPath).files.push(filePath);
    }
    return root;
}

// The lines a folder takes in the list as it is folded now.
function countLines(folder: Folder): number {
    if (folder.folded) {
        return 1;
    }
    let lines = folder.files.length;
    for (const subfolder of folder.subfolders) {
        lines += countLines(subfolder);
    }
    return lines;
}

function countFiles(folder: Folder): number {
    let files = folder.files.length;
    for (const subfolder of folder.subfolders) {
        files += countFiles(subfolder);
    }
    return files;
}

function countFolders(folder: Folder): number {
    let folders = folder.subfolders.length;
    for (const subfolder of folder.subfolders) {
        folders += countFolders(subfolder);
    }
    return folders;
}

function allFiles(folder: Folder): string[] {
    const files = [...folder.files];
    for (const subfolder of folder.subfolders) {
        files.push(...allFiles(subfolder));
    }
    return files;
}

// The folder to fold next: the one with the most files and subfolders of its own. That is a
// folder of many similar files, such as migrations or entities, or of many small folders, such as
// one templates folder per page, and not src/, which holds a few folders of different kinds.
// Ties go to the folder that comes first in the list, so the result is always the same.
function nextFolderToFold(root: Folder): Folder | null {
    let best: Folder | null = null;
    let bestScore = 0;
    const visit = (folder: Folder): void => {
        for (const subfolder of folder.subfolders) {
            if (subfolder.folded) {
                continue;
            }
            const score = subfolder.files.length + subfolder.subfolders.length;
            if (score > bestScore) {
                best = subfolder;
                bestScore = score;
            }
            visit(subfolder);
        }
    };
    visit(root);
    return best;
}

// The words of a question that can be part of a file name, in lower case: "Which customers may
// edit a project?" gives customer, edit and project.
export function questionWords(question: string): string[] {
    const words: string[] = [];
    for (const rawWord of question.toLowerCase().split(/[^a-z0-9]+/)) {
        let word = rawWord;
        if (word.length < 3 || QUESTION_STOP_WORDS.has(word)) {
            continue;
        }
        // customers -> customer, invoices -> invoice; "address" keeps its s.
        if (word.length > 4 && word.endsWith("s") && !word.endsWith("ss")) {
            word = word.slice(0, -1);
        }
        if (!words.includes(word)) {
            words.push(word);
        }
    }
    return words;
}

function nameFitsQuestion(filePath: string, words: string[]): boolean {
    const fileName = filePath.slice(filePath.lastIndexOf("/") + 1).toLowerCase();
    const dotIndex = fileName.indexOf(".");
    const baseName = dotIndex === -1 ? fileName : fileName.slice(0, dotIndex);
    return words.some((word) => baseName.includes(word));
}

// The lines of the file list: each file of the project, or, when that is more than maximumLines,
// the large folders folded until the list fits. paths are sorted folder by folder, as
// listProjectFiles gives them, and the lines keep that order. A folded folder's line is followed
// by its files whose names fit the question; these may take the list past maximumLines, by at
// most MAXIMUM_MATCHING_FILES.
export function listingLines(paths: string[], question: string, maximumLines: number = MAXIMUM_LISTED_LINES): ListingLine[] {
    const root = buildTree(paths);
    while (countLines(root) > maximumLines) {
        const folder = nextFolderToFold(root);
        if (folder === null) {
            // Only the files in the project folder itself are left, and they are more than fit.
            break;
        }
        folder.folded = true;
    }

    const words = questionWords(question);
    let matchingFilesLeft = MAXIMUM_MATCHING_FILES;
    const lines: ListingLine[] = [];
    const visit = (folder: Folder): void => {
        if (folder.folded) {
            lines.push({ kind: "folder", path: `${folder.path}/`, fileCount: countFiles(folder), folderCount: countFolders(folder) });
            for (const filePath of allFiles(folder)) {
                if (matchingFilesLeft > 0 && nameFitsQuestion(filePath, words)) {
                    lines.push({ kind: "file", path: filePath });
                    matchingFilesLeft -= 1;
                }
            }
            return;
        }
        for (const filePath of folder.files) {
            lines.push({ kind: "file", path: filePath });
        }
        for (const subfolder of folder.subfolders) {
            visit(subfolder);
        }
    };
    visit(root);
    // Only when the project folder itself holds more files than fit, which no folding can help.
    const maximumWithMatches = maximumLines + MAXIMUM_MATCHING_FILES;
    if (lines.length > maximumWithMatches) {
        return lines.slice(0, maximumWithMatches);
    }
    return lines;
}
