import { expect, test } from "bun:test";
import { configDir, dataDir } from "../src/host.ts";
import { HarnessError, formatError } from "../src/output.ts";
import { linuxHost, macHost, windowsHost } from "./hosts.ts";

test("Linux folders follow the XDG defaults", () => {
    expect(configDir(linuxHost)).toBe("/home/ann/.config/local-llm");
    expect(dataDir(linuxHost)).toBe("/home/ann/.local/share/local-llm");
});
test("XDG variables win on Linux", () => {
    const host = { ...linuxHost, env: { XDG_CONFIG_HOME: "/x/config", XDG_DATA_HOME: "/x/data" } };
    expect(configDir(host)).toBe("/x/config/local-llm");
    expect(dataDir(host)).toBe("/x/data/local-llm");
});
test("macOS uses Application Support", () => {
    expect(configDir(macHost)).toBe("/Users/ann/Library/Application Support/local-llm");
    expect(dataDir(macHost)).toBe("/Users/ann/Library/Application Support/local-llm/data");
});
test("Windows uses APPDATA and LOCALAPPDATA", () => {
    expect(configDir(windowsHost)).toBe("C:\\Users\\ann\\AppData\\Roaming\\local-llm");
    expect(dataDir(windowsHost)).toBe("C:\\Users\\ann\\AppData\\Local\\local-llm");
});
test("Windows falls back to the home folder without APPDATA", () => {
    const host = { ...windowsHost, env: {} };
    expect(configDir(host)).toBe("C:\\Users\\ann\\AppData\\Roaming\\local-llm");
});
test("formatError shows what failed and the fix", () => {
    expect(formatError(new HarnessError("Docker does not answer", "start Docker Desktop")))
        .toBe("error: Docker does not answer\n  fix: start Docker Desktop");
    expect(formatError(new HarnessError("no fix known"))).toBe("error: no fix known");
});
