// The Dutch texts of the system page. It touches no element of the page, so the tests can call it.

const BYTES_PER_GIGABYTE = 1024 ** 3;

const SERVICE_NAMES = {
    relay: "Doorgeefluik naar het model",
    "ollama-proxy": "Filter voor het model",
    "test-runner": "Testomgeving",
    tunnel: "Verbinding met de andere pc",
    opencode: "Agent",
};

const STATE_NAMES = {
    running: "Draait",
    exited: "Gestopt",
    created: "Nog niet gestart",
    paused: "Gepauzeerd",
    restarting: "Start steeds opnieuw",
    removing: "Wordt verwijderd",
    dead: "Vastgelopen",
};

export function formatGigabytes(bytes) {
    const gigabytes = bytes / BYTES_PER_GIGABYTE;
    // Below 10 GB a tenth matters, such as for the memory of a GPU.
    const digits = gigabytes < 10 ? 1 : 0;
    return `${gigabytes.toLocaleString("nl-NL", { maximumFractionDigits: digits })} GB`;
}

export function describeUse(use) {
    const free = formatGigabytes(use.totalBytes - use.usedBytes);
    return `${formatGigabytes(use.usedBytes)} van ${formatGigabytes(use.totalBytes)} in gebruik, ${free} vrij`;
}

export function describeLoadedModel(model) {
    const name = model.baseName === null ? model.name : `${model.baseName}, voor de agent`;
    const size = formatGigabytes(model.sizeBytes);
    if (model.cpuPercent === 0) {
        return { name, text: `${size}, past helemaal op de GPU.`, isGood: true };
    }
    if (model.cpuPercent === 100) {
        return { name, text: `${size}, draait helemaal op de processor. Dat is veel trager dan op een GPU.`, isGood: false };
    }
    return {
        name,
        text: `${size}, waarvan ${model.cpuPercent}% op de processor draait. Dat maakt het trager. Kies een kleiner model of een kleinere context.`,
        isGood: false,
    };
}

export function describeContainer(container) {
    return {
        name: SERVICE_NAMES[container.service] ?? container.service,
        state: STATE_NAMES[container.state] ?? container.state,
        isGood: container.state === "running",
    };
}
