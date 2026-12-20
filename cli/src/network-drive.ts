import { existsSync } from "node:fs";
import { pathFor } from "./host.ts";
import type { HostInfo } from "./host.ts";
import { HarnessError } from "./output.ts";
import { checkProjectsDir, resolveRealPath, suggestedProjectsDir } from "./projects-dir.ts";
import type { ProjectsDirContext } from "./projects-dir.ts";
import type { CommandRunner } from "./process-runner.ts";

export const NETWORK_FILESYSTEM_TYPES = ["nfs", "nfs4", "cifs", "smb3", "smbfs", "afpfs", "webdav", "fuse.sshfs"];

const WINDOWS_NETWORK_DRIVE_TYPE = 4;

// Output of "findmnt -n -o FSTYPE --target <path>".
export function parseFindmntFsType(output: string): string | null {
    const firstLine = output.trim().split("\n")[0].trim();
    if (firstLine === "") {
        return null;
    }
    return firstLine;
}

// Output of /sbin/mount: "<device> on <mount point> (<type>, <option>, ...)".
// The mount point that holds the target and is the longest one is the mount the target lives on.
export function parseMacMountFsType(target: string, mountOutput: string): string | null {
    let longestMountPoint = "";
    let fsType: string | null = null;
    for (const line of mountOutput.split("\n")) {
        const match = /^.+? on (.+) \(([^,)]+)/.exec(line.trim());
        if (match === null) {
            continue;
        }
        const mountPoint = match[1];
        const mountPointWithSlash = mountPoint.endsWith("/") ? mountPoint : mountPoint + "/";
        const holdsTarget = target === mountPoint || target.startsWith(mountPointWithSlash);
        if (holdsTarget && mountPoint.length > longestMountPoint.length) {
            longestMountPoint = mountPoint;
            fsType = match[2].trim();
        }
    }
    return fsType;
}

// Output of the Win32_LogicalDisk query: the DriveType number.
export function parseWindowsDriveType(output: string): number | null {
    const driveType = Number.parseInt(output.trim(), 10);
    if (Number.isNaN(driveType)) {
        return null;
    }
    return driveType;
}

// The query tools fail on a folder that does not exist yet, and setup creates it, so ask about the nearest existing parent.
function nearestExistingFolder(target: string, host: HostInfo): string {
    if (host.os !== process.platform) {
        return target;
    }
    const hostPath = pathFor(host);
    let folder = target;
    while (!existsSync(folder)) {
        const parentFolder = hostPath.dirname(folder);
        if (parentFolder === folder) {
            return folder;
        }
        folder = parentFolder;
    }
    return folder;
}

function detectWindowsNetworkDrive(target: string, runCommand: CommandRunner): string | null {
    const driveMatch = /^([a-zA-Z]):/.exec(target);
    if (driveMatch === null) {
        return null;
    }
    const driveLetter = driveMatch[1].toUpperCase();
    const query = `(Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='${driveLetter}:'").DriveType`;
    const result = runCommand("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", query]);
    if (result.status !== 0) {
        return null;
    }
    if (parseWindowsDriveType(result.stdout) === WINDOWS_NETWORK_DRIVE_TYPE) {
        return `network drive ${driveLetter}:`;
    }
    return null;
}

function describeFilesystemType(fsType: string | null): string | null {
    if (fsType === null) {
        return null;
    }
    const lowerType = fsType.toLowerCase();
    if (NETWORK_FILESYSTEM_TYPES.includes(lowerType)) {
        return `${lowerType} mount`;
    }
    return null;
}

export function detectNetworkDrive(target: string, host: HostInfo, runCommand: CommandRunner): string | null {
    const queryTarget = nearestExistingFolder(target, host);

    if (host.os === "win32") {
        return detectWindowsNetworkDrive(queryTarget, runCommand);
    }

    if (host.os === "darwin") {
        const result = runCommand("/sbin/mount", []);
        if (result.status !== 0) {
            return null;
        }
        return describeFilesystemType(parseMacMountFsType(queryTarget, result.stdout));
    }

    const result = runCommand("findmnt", ["-n", "-o", "FSTYPE", "--target", queryTarget]);
    if (result.status !== 0) {
        return null;
    }
    return describeFilesystemType(parseFindmntFsType(result.stdout));
}

export function validateProjectsDir(
    projectsDir: string,
    context: ProjectsDirContext,
    runCommand: CommandRunner,
): string {
    const resolvedPath = resolveRealPath(projectsDir, context.host);
    const reasons = checkProjectsDir(resolvedPath, context);
    const networkDescription = detectNetworkDrive(resolvedPath, context.host, runCommand);
    if (networkDescription !== null) {
        reasons.push(networkDescription);
    }
    if (reasons.length === 0) {
        return resolvedPath;
    }

    const suggestedFolder = suggestedProjectsDir(context, resolvedPath);
    throw new HarnessError(
        `${resolvedPath} cannot be the projects folder: ${reasons.join("; ")}`,
        `choose a plain folder on this computer, such as ${suggestedFolder}; for a project on a network drive, use a local copy`,
    );
}
