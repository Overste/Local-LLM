// The Dutch texts of the system page. It touches no element of the page, so the tests can call it.

import { formatNumber, translate } from "./language.js";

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
    return `${formatNumber(gigabytes, digits)} GB`;
}

export function describeUse(use) {
    return translate("{used} van {total} in gebruik, {free} vrij", {
        used: formatGigabytes(use.usedBytes),
        total: formatGigabytes(use.totalBytes),
        free: formatGigabytes(use.totalBytes - use.usedBytes),
    });
}

export function describeLoadedModel(model) {
    const name = model.baseName === null ? model.name : translate("{name}, voor de agent", { name: model.baseName });
    const size = formatGigabytes(model.sizeBytes);
    if (model.cpuPercent === 0) {
        return { name, text: translate("{size}, past helemaal op de GPU.", { size }), isGood: true };
    }
    if (model.cpuPercent === 100) {
        return { name, text: translate("{size}, draait helemaal op de processor. Dat is veel trager dan op een GPU.", { size }), isGood: false };
    }
    return {
        name,
        text: translate("{size}, waarvan {percent}% op de processor draait. Dat maakt het trager. Kies een kleiner model of een kleinere context.", {
            size,
            percent: model.cpuPercent,
        }),
        isGood: false,
    };
}

export function describeContainer(container) {
    return {
        name: translate(SERVICE_NAMES[container.service] ?? container.service),
        state: translate(STATE_NAMES[container.state] ?? container.state),
        isGood: container.state === "running",
    };
}
