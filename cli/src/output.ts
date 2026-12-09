export class HarnessError extends Error {
    readonly what: string;
    readonly fix: string | null;

    constructor(what: string, fix?: string) {
        super(what);
        this.name = "HarnessError";
        this.what = what;
        this.fix = fix ?? null;
    }
}

export function info(message: string): void {
    process.stderr.write(`==> ${message}\n`);
}

export function formatError(error: HarnessError): string {
    const firstLine = `error: ${error.what}`;
    if (error.fix === null) {
        return firstLine;
    }
    return `${firstLine}\n  fix: ${error.fix}`;
}
