import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { ignoresCase, pathFor, toolHomeDir } from "./host.ts";
import type { HostInfo } from "./host.ts";
import { HarnessError } from "./output.ts";

const MAX_LINK_HOPS = 40;

export interface ProjectsDirContext {
    host: HostInfo;
    toolPaths: string[];
}

interface ProtectedFolder {
    path: string;
    insideReason: string;
    // Set when a folder that holds this one is refused too.
    holderReason: string | null;
    // True for a fixed system folder: it does not refuse a folder in a home folder below it.
    allowsFolderInHome: boolean;
}

const LINUX_SYSTEM_FOLDERS = [
    "/bin", "/boot", "/dev", "/etc", "/lib", "/lib32", "/lib64", "/libx32",
    "/opt", "/proc", "/run", "/sbin", "/snap", "/sys", "/usr", "/var",
];
const MAC_SYSTEM_FOLDERS = [
    "/System", "/Library", "/Applications", "/bin", "/sbin", "/usr",
    "/etc", "/var", "/private", "/dev", "/opt", "/cores",
];

// Removes "..", unifies separators and drops a trailing separator (but keeps a root such as "/" or "C:\").
function normalizePath(target: string, host: HostInfo): string {
    const hostPath = pathFor(host);
    const normalized = hostPath.normalize(target);
    const root = hostPath.parse(normalized).root;
    if (normalized.length <= root.length) {
        return normalized;
    }
    if (normalized.endsWith(hostPath.sep)) {
        return normalized.slice(0, -1);
    }
    return normalized;
}

function comparable(target: string, host: HostInfo): string {
    const normalized = normalizePath(target, host);
    if (ignoresCase(host)) {
        return normalized.toLowerCase();
    }
    return normalized;
}

export function isInside(child: string, parent: string, host: HostInfo): boolean {
    const childPath = comparable(child, host);
    const parentPath = comparable(parent, host);
    if (childPath === parentPath) {
        return true;
    }
    const separator = pathFor(host).sep;
    let parentWithSeparator = parentPath;
    if (!parentPath.endsWith(separator)) {
        parentWithSeparator = parentPath + separator;
    }
    return childPath.startsWith(parentWithSeparator);
}

// Returns where a symbolic link points to, or null when the path is not a link or does not exist.
function readLinkTarget(target: string): string | null {
    try {
        if (!lstatSync(target).isSymbolicLink()) {
            return null;
        }
        return readlinkSync(target);
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || code === "ENOTDIR") {
            return null;
        }
        throw error;
    }
}

export function resolveRealPath(target: string, host: HostInfo): string {
    const hostPath = pathFor(host);
    const absolutePath = hostPath.resolve(target);
    // Symlinks can only be read on the operating system this process runs on.
    if (host.os !== process.platform) {
        return absolutePath;
    }

    // Resolve the longest part that exists, then put the missing part back.
    let existingPart = absolutePath;
    const missingNames: string[] = [];
    let linkHops = 0;
    while (true) {
        try {
            const realPart = realpathSync.native(existingPart);
            return hostPath.join(realPart, ...missingNames.reverse());
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code !== "ENOENT" && code !== "ENOTDIR") {
                throw error;
            }
        }

        // A dangling link does not exist, but like "realpath -m" we follow it to its target.
        const linkTarget = readLinkTarget(existingPart);
        if (linkTarget !== null) {
            linkHops += 1;
            if (linkHops > MAX_LINK_HOPS) {
                throw new HarnessError(
                    `Too many symbolic links while resolving ${absolutePath} (more than ${MAX_LINK_HOPS})`,
                    "check the folder for a link that points back to itself",
                );
            }
            existingPart = hostPath.resolve(hostPath.dirname(existingPart), linkTarget);
            continue;
        }

        const parentPart = hostPath.dirname(existingPart);
        if (parentPart === existingPart) {
            return absolutePath;
        }
        missingNames.push(hostPath.basename(existingPart));
        existingPart = parentPart;
    }
}

// System folders with a fixed path: a folder is refused when it is equal to or inside one of them.
function fixedSystemFolders(host: HostInfo): string[] {
    if (host.os === "darwin") {
        return MAC_SYSTEM_FOLDERS;
    }
    if (host.os === "win32") {
        return [];
    }
    return LINUX_SYSTEM_FOLDERS;
}

// System folders whose path can differ per machine or sits in a shared folder: a folder
// that holds one of them (such as /tmp holding /tmp/.X11-unix) is refused as well.
function holdingSystemFolders(host: HostInfo): string[] {
    if (host.os === "darwin") {
        return [];
    }
    if (host.os === "win32") {
        return [
            host.env.SystemRoot ?? "C:\\Windows",
            host.env.ProgramData ?? "C:\\ProgramData",
            host.env.ProgramFiles ?? "C:\\Program Files",
            host.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
        ];
    }
    // X11 and Wayland sockets let a process send keystrokes to desktop applications.
    const folders = ["/tmp/.X11-unix", "/mnt/wslg"];
    const runtimeDir = host.env.XDG_RUNTIME_DIR;
    if (runtimeDir !== undefined && runtimeDir !== "") {
        folders.push(runtimeDir);
    }
    return folders;
}

function appDataFolders(host: HostInfo): string[] {
    const hostPath = pathFor(host);
    if (host.os === "darwin") {
        return [hostPath.join(host.homeDir, "Library")];
    }
    if (host.os === "win32") {
        const folders = [hostPath.join(host.homeDir, "AppData")];
        if (host.env.APPDATA !== undefined) {
            folders.push(host.env.APPDATA);
        }
        if (host.env.LOCALAPPDATA !== undefined) {
            folders.push(host.env.LOCALAPPDATA);
        }
        return folders;
    }
    return [];
}

// PowerShell runs the profile in these folders at each start, on the host. OneDrive can move
// Documents into its own folder.
function powerShellProfileFolders(host: HostInfo): string[] {
    if (host.os !== "win32") {
        return [];
    }
    const hostPath = pathFor(host);
    const documentsFolders = [hostPath.join(host.homeDir, "Documents")];
    const oneDriveFolder = host.env.OneDrive;
    if (oneDriveFolder !== undefined && oneDriveFolder !== "") {
        documentsFolders.push(hostPath.join(oneDriveFolder, "Documents"));
    }
    const folders: string[] = [];
    for (const documentsFolder of documentsFolders) {
        folders.push(hostPath.join(documentsFolder, "WindowsPowerShell"));
        folders.push(hostPath.join(documentsFolder, "PowerShell"));
    }
    return folders;
}

function protectedFolders(context: ProjectsDirContext): ProtectedFolder[] {
    const folders: ProtectedFolder[] = [];
    for (const path of fixedSystemFolders(context.host)) {
        // A holder of a fixed system folder is a root; the rules for roots and home catch those.
        folders.push({ path, insideReason: "lies in a system folder", holderReason: null, allowsFolderInHome: true });
    }
    for (const path of holdingSystemFolders(context.host)) {
        folders.push({
            path,
            insideReason: "lies in a system folder",
            holderReason: "holds a system folder",
            allowsFolderInHome: false,
        });
    }
    for (const path of appDataFolders(context.host)) {
        folders.push({
            path,
            insideReason: "lies in an application data folder",
            holderReason: "holds an application data folder",
            allowsFolderInHome: false,
        });
    }
    for (const path of powerShellProfileFolders(context.host)) {
        folders.push({
            path,
            insideReason: "lies in a PowerShell profile folder",
            holderReason: "holds a PowerShell profile folder",
            allowsFolderInHome: false,
        });
    }
    for (const path of context.toolPaths) {
        folders.push({
            path,
            insideReason: "lies in the tool's own files",
            holderReason: "holds the tool's own files",
            allowsFolderInHome: false,
        });
    }
    return folders;
}

// The path as given and, when it differs, with symlinks resolved (like macOS /var and /private/var).
function givenAndResolvedForms(target: string, host: HostInfo): string[] {
    const givenForm = normalizePath(target, host);
    const resolvedForm = normalizePath(resolveRealPath(target, host), host);
    if (comparable(givenForm, host) === comparable(resolvedForm, host)) {
        return [givenForm];
    }
    return [givenForm, resolvedForm];
}

function firstHomeReason(folder: string, homeForms: string[], host: HostInfo): string | null {
    for (const home of homeForms) {
        if (comparable(folder, host) === comparable(home, host)) {
            return `is your home folder: ${home}`;
        }
        if (isInside(home, folder, host)) {
            return `holds your home folder: ${folder}`;
        }
    }
    return null;
}

// On Fedora Atomic (Silverblue, Kinoite, Bazzite, Bluefin, Aurora) home is /var/home/<user>,
// below the system folder /var. True when folder lies in a home folder that lies below
// systemFolder. A home folder that is the system folder itself, or a root, does not count.
function liesInHomeBelow(folder: string, systemFolder: string, homeForms: string[], host: HostInfo): boolean {
    for (const home of homeForms) {
        const homeIsBelow = isInside(home, systemFolder, host) && comparable(home, host) !== comparable(systemFolder, host);
        if (homeIsBelow && isInside(folder, home, host)) {
            return true;
        }
    }
    return false;
}

// The first folder name below home, for a folder inside home. Keeps the case of the input.
function firstHiddenFolderOfHome(folder: string, homeForms: string[], host: HostInfo): string | null {
    const hostPath = pathFor(host);
    for (const home of homeForms) {
        if (!isInside(folder, home, host)) {
            continue;
        }
        if (comparable(folder, host) === comparable(home, host)) {
            continue;
        }
        const belowHome = folder.slice(home.length + 1);
        const firstName = belowHome.split(hostPath.sep)[0] ?? "";
        if (firstName.startsWith(".")) {
            return hostPath.join(home, firstName);
        }
    }
    return null;
}

function windowsReasons(folder: string): string[] {
    const reasons: string[] = [];
    const lowerFolder = folder.toLowerCase();
    if (folder.startsWith("\\\\")) {
        reasons.push(`is a network path: ${folder}`);
    }
    if (/^[a-z]:\\$/.test(lowerFolder)) {
        reasons.push(`is a drive root: ${folder}`);
    }
    if (/^[a-z]:\\users(\\[^\\]+)?$/.test(lowerFolder)) {
        reasons.push(`is a Windows user folder or the Users folder: ${folder}`);
    }
    return reasons;
}

// Under WSL a Windows drive is mounted at /mnt/<letter>. Compared in lower case.
function wslReasons(folder: string): string[] {
    const reasons: string[] = [];
    const lowerFolder = folder.toLowerCase();
    if (/^\/mnt(\/[a-z](\/users(\/[^/]+)?)?)?$/.test(lowerFolder)) {
        reasons.push(`is a Windows drive or user folder under /mnt: ${folder}`);
    }
    const systemMatch = /^(\/mnt\/[a-z]\/(windows|program files|program files \(x86\)|programdata))(\/|$)/.exec(lowerFolder);
    if (systemMatch !== null) {
        reasons.push(`lies in a Windows system folder: ${folder.slice(0, systemMatch[1].length)}`);
    }
    const userDataMatch = /^(\/mnt\/[a-z]\/users\/[^/]+\/(appdata|\.[^/]*))(\/|$)/.exec(lowerFolder);
    if (userDataMatch !== null) {
        reasons.push(`lies in a hidden or application data folder of a Windows user: ${folder.slice(0, userDataMatch[1].length)}`);
    }
    return reasons;
}

export function checkProjectsDir(projectsDir: string, context: ProjectsDirContext): string[] {
    const host = context.host;
    const folder = normalizePath(projectsDir, host);
    const reasons: string[] = [];

    // Each protected folder is tested as given and with its symlinks resolved, because the
    // projects folder is resolved. A reason is reported once, for the first form that matches.
    const homeForms = givenAndResolvedForms(host.homeDir, host);
    const homeReason = firstHomeReason(folder, homeForms, host);
    if (homeReason !== null) {
        reasons.push(homeReason);
    }
    const hiddenFolder = firstHiddenFolderOfHome(folder, homeForms, host);
    if (hiddenFolder !== null) {
        reasons.push(`lies in a hidden folder of your home folder: ${hiddenFolder}`);
    }

    for (const protectedFolder of protectedFolders(context)) {
        for (const protectedPath of givenAndResolvedForms(protectedFolder.path, host)) {
            // The home rules above still refuse home itself and its hidden folders.
            const isFolderInHome = protectedFolder.allowsFolderInHome && liesInHomeBelow(folder, protectedPath, homeForms, host);
            if (isInside(folder, protectedPath, host) && !isFolderInHome) {
                reasons.push(`${protectedFolder.insideReason}: ${protectedPath}`);
                break;
            }
            if (protectedFolder.holderReason !== null && isInside(protectedPath, folder, host)) {
                reasons.push(`${protectedFolder.holderReason}: ${protectedPath}`);
                break;
            }
        }
    }

    if (host.os === "win32") {
        reasons.push(...windowsReasons(folder));
    }
    if (host.os === "linux") {
        reasons.push(...wslReasons(folder));
    }
    return reasons;
}

// Folders in the home folder that setup offers as the projects folder, in this order. ~/Projects
// can hold the tool itself, such as a clone of its repository that it runs from.
const SUGGESTED_PROJECTS_FOLDER_NAMES = ["Projects", "llm-projects", "local-llm-projects"];
const LAST_SUGGESTED_PROJECTS_FOLDER_NAME = "local-llm-projects";
// The projects folder that setup offers in the folder LOCAL_LLM_HOME names.
const PROJECTS_FOLDER_NAME_IN_TOOL_HOME = "projects";

function sameFolder(first: string, second: string, host: HostInfo): boolean {
    return comparable(normalizePath(first, host), host) === comparable(normalizePath(second, host), host);
}

// The first suggested folder that may be the projects folder and is not the refused one.
export function suggestedProjectsDir(context: ProjectsDirContext, refusedFolder: string | null): string {
    const hostPath = pathFor(context.host);
    const candidates: string[] = [];
    const toolHome = toolHomeDir(context.host);
    if (toolHome !== null) {
        candidates.push(hostPath.join(toolHome, PROJECTS_FOLDER_NAME_IN_TOOL_HOME));
    }
    for (const name of SUGGESTED_PROJECTS_FOLDER_NAMES) {
        candidates.push(hostPath.join(context.host.homeDir, name));
    }

    for (const candidate of candidates) {
        if (refusedFolder !== null && sameFolder(candidate, refusedFolder, context.host)) {
            continue;
        }
        if (checkProjectsDir(candidate, context).length === 0) {
            return candidate;
        }
    }
    return hostPath.join(context.host.homeDir, LAST_SUGGESTED_PROJECTS_FOLDER_NAME);
}
