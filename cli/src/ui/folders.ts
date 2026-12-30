import fs from "node:fs";
import { pathFor, type HostInfo } from "../host.ts";
import { HarnessError } from "../output.ts";

const RULES_FILE_PATTERN = /\.(md|markdown|txt)$/i;
const DRIVE_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

export interface FolderList {
    // Empty for the list of drives of Windows.
    path: string;
    // The folder that holds this one, or null at the top.
    parent: string | null;
    folders: { name: string; path: string }[];
    // Only the files that can hold coding rules.
    files: { name: string; path: string }[];
}

function listDrives(): FolderList {
    const drives = DRIVE_LETTERS.map((letter) => `${letter}:\\`).filter((drive) => fs.existsSync(drive));
    return { path: "", parent: null, folders: drives.map((drive) => ({ name: drive, path: drive })), files: [] };
}

// Null for a path that does not exist, or that this user may not look at.
function statOrNull(filePath: string): fs.Stats | null {
    try {
        return fs.statSync(filePath);
    } catch {
        return null;
    }
}

// The folder itself, or the nearest one above it that exists: a user may have typed half a path.
function nearestFolder(host: HostInfo, startPath: string): string {
    const hostPath = pathFor(host);
    if (!hostPath.isAbsolute(startPath)) {
        return host.homeDir;
    }
    let folder = hostPath.normalize(startPath);
    while (!statOrNull(folder)?.isDirectory()) {
        const parent = hostPath.dirname(folder);
        if (parent === folder) {
            return host.homeDir;
        }
        folder = parent;
    }
    return folder;
}

function parentOf(host: HostInfo, folder: string): string | null {
    const parent = pathFor(host).dirname(folder);
    if (parent !== folder) {
        return parent;
    }
    return host.os === "win32" ? "" : null;
}

function isKind(filePath: string, entry: fs.Dirent, kind: "folder" | "file"): boolean {
    // A link counts as what it points to.
    const target = entry.isSymbolicLink() ? statOrNull(filePath) : entry;
    return kind === "folder" ? target?.isDirectory() === true : target?.isFile() === true;
}

function readEntries(folder: string): fs.Dirent[] {
    try {
        return fs.readdirSync(folder, { withFileTypes: true });
    } catch {
        throw new HarnessError(`could not read the folder ${folder}`, "choose another folder");
    }
}

// The names in a folder of this computer, for choosing a path. Without startPath, it starts at home.
export function listFolder(host: HostInfo, startPath: string | null): FolderList {
    if (startPath === "" && host.os === "win32") {
        return listDrives();
    }
    const hostPath = pathFor(host);
    const folder = nearestFolder(host, startPath ?? "");
    const entries = readEntries(folder)
        .filter((entry) => !entry.name.startsWith("."))
        .map((entry) => ({ entry, name: entry.name, path: hostPath.join(folder, entry.name) }))
        .toSorted((first, second) => first.name.localeCompare(second.name));
    const toChoice = ({ name, path }: { name: string; path: string }) => ({ name, path });
    return {
        path: folder,
        parent: parentOf(host, folder),
        folders: entries.filter(({ entry, path }) => isKind(path, entry, "folder")).map(toChoice),
        files: entries.filter(({ entry, name, path }) => RULES_FILE_PATTERN.test(name) && isKind(path, entry, "file")).map(toChoice),
    };
}
