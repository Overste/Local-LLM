import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    detectNetworkDrive,
    parseFindmntFsType,
    parseMacMountFsType,
    parseWindowsDriveType,
    validateProjectsDir,
} from "../src/network-drive.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { catchHarnessError, linuxHost, macHost, windowsHost } from "./hosts.ts";

const windowsContext = { host: windowsHost, toolPaths: [] };

const macMountOutput = [
    "/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)",
    "//ann@nas/share on /Volumes/share (smbfs, nodev, nosuid, mounted by ann)",
].join("\n");

test("findmnt output gives the type", () => {
    expect(parseFindmntFsType("cifs\n")).toBe("cifs");
    expect(parseFindmntFsType("")).toBeNull();
});

test("the longest mount point wins on macOS", () => {
    expect(parseMacMountFsType("/Volumes/share/projects", macMountOutput)).toBe("smbfs");
    expect(parseMacMountFsType("/Users/ann/Projects", macMountOutput)).toBe("apfs");
});

test("a mount point is not matched by a longer folder name that only starts the same", () => {
    expect(parseMacMountFsType("/Volumes/share2/projects", macMountOutput)).toBe("apfs");
});

test("Windows drive type 4 is a network drive", () => {
    expect(parseWindowsDriveType("4\r\n")).toBe(4);
    expect(parseWindowsDriveType("")).toBeNull();
});

test("detectNetworkDrive reports a mapped Windows drive", () => {
    const fakeRunner: CommandRunner = () => ({ status: 0, stdout: "4\r\n", stderr: "" });
    expect(detectNetworkDrive("S:\\projects", windowsHost, fakeRunner)).toBe("network drive S:");
});

test("detectNetworkDrive accepts a local Windows drive", () => {
    const fakeRunner: CommandRunner = () => ({ status: 0, stdout: "3\r\n", stderr: "" });
    expect(detectNetworkDrive("C:\\projects", windowsHost, fakeRunner)).toBeNull();
});

test("detectNetworkDrive asks for the drive letter of the path", () => {
    const calls: string[][] = [];
    const fakeRunner: CommandRunner = (_command, args) => {
        calls.push(args);
        return { status: 0, stdout: "3\r\n", stderr: "" };
    };
    detectNetworkDrive("d:\\projects", windowsHost, fakeRunner);
    expect(calls[0].join(" ")).toContain("DeviceID='D:'");
});

test("detectNetworkDrive reports a cifs mount on Linux", () => {
    const fakeRunner: CommandRunner = () => ({ status: 0, stdout: "cifs\n", stderr: "" });
    expect(detectNetworkDrive("/mnt/nas/projects", linuxHost, fakeRunner)).toBe("cifs mount");
});

test("detectNetworkDrive accepts a local Linux folder", () => {
    const fakeRunner: CommandRunner = () => ({ status: 0, stdout: "ext4\n", stderr: "" });
    expect(detectNetworkDrive("/home/ann/Projects", linuxHost, fakeRunner)).toBeNull();
});

test("detectNetworkDrive reports an smbfs mount on macOS", () => {
    // On a Mac the check asks about the nearest folder that exists, so the share's mount point must exist.
    const mountPoint = mkdtempSync(join(tmpdir(), "network-drive-test-"));
    try {
        const mountOutput = [
            "/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)",
            `//ann@nas/share on ${mountPoint} (smbfs, nodev, nosuid, mounted by ann)`,
        ].join("\n");
        const fakeRunner: CommandRunner = () => ({ status: 0, stdout: mountOutput, stderr: "" });
        expect(detectNetworkDrive(`${mountPoint}/projects`, macHost, fakeRunner)).toBe("smbfs mount");
    } finally {
        rmSync(mountPoint, { recursive: true, force: true });
    }
});

test("detectNetworkDrive gives null when the query tool fails", () => {
    const failingRunner: CommandRunner = () => ({ status: 127, stdout: "", stderr: "not found" });
    expect(detectNetworkDrive("S:\\projects", windowsHost, failingRunner)).toBeNull();
    expect(detectNetworkDrive("/mnt/nas", linuxHost, failingRunner)).toBeNull();
    expect(detectNetworkDrive("/Volumes/share", macHost, failingRunner)).toBeNull();
});

test("validateProjectsDir lists every reason", () => {
    const localDisk: CommandRunner = () => ({ status: 0, stdout: "3\r\n", stderr: "" });
    expect(() => validateProjectsDir("C:\\Users\\ann", windowsContext, localDisk)).toThrow(/is your home folder/);
});

test("validateProjectsDir puts a network drive and the other reasons in one error", () => {
    const networkDisk: CommandRunner = () => ({ status: 0, stdout: "4\r\n", stderr: "" });
    const error = catchHarnessError(() => validateProjectsDir("C:\\Users\\ann", windowsContext, networkDisk));
    expect(error.what).toContain("cannot be the projects folder: ");
    expect(error.what).toContain("is your home folder");
    expect(error.what).toContain("network drive C:");
    expect(error.fix).toBe(
        "choose a plain folder on this computer, such as C:\\Users\\ann\\Projects; for a project on a network drive, use a local copy",
    );
});

test("validateProjectsDir returns the resolved path of a good folder", () => {
    const localDisk: CommandRunner = () => ({ status: 0, stdout: "3\r\n", stderr: "" });
    expect(validateProjectsDir("C:\\work\\projects", windowsContext, localDisk)).toBe("C:\\work\\projects");
});
