import os from "node:os";

function currentFolderIsLost(): boolean {
    try {
        process.cwd();
        return false;
    } catch {
        return true;
    }
}

// A terminal can stand in a folder that Linux no longer finds, although its path exists: the folder
// was removed and made again, or in WSL its drive was mounted again. Then wslpath and each Windows
// program fail. The shell keeps the path in PWD, so going there again repairs it.
export function repairCurrentFolder(): void {
    if (!currentFolderIsLost()) {
        return;
    }
    try {
        process.chdir(process.env.PWD ?? os.homedir());
    } catch {
        process.chdir(os.homedir());
    }
}
