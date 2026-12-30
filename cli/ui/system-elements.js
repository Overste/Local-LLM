// Builds the parts of the system page that only show something. view.js uses them too, for a device that
// may only look, so nothing here makes a button or asks the server for something.
import { makeElement } from "./elements.js";
import { translate } from "./language.js";
import { describeContainer, describeLoadedModel, describeUse } from "./system-text.js";

function makeUse(title, use, extraText = "") {
    const box = makeElement("div", "use", "");
    const bar = document.createElement("progress");
    bar.max = use.totalBytes;
    bar.value = use.usedBytes;
    bar.setAttribute("aria-label", title);
    box.append(makeElement("h3", "", title), bar, makeElement("p", "small", describeUse(use) + extraText));
    return box;
}

export function makeRow(name, value, className) {
    const row = document.createElement("li");
    row.append(makeElement("span", "", name), makeElement("span", className, value));
    return row;
}

function makeNote(text) {
    return makeElement("p", "field-help", text);
}

export function graphicsElements(system) {
    if (system.graphicsCards.length === 0) {
        return [makeNote(translate("Geen NVIDIA-kaart gevonden. Van andere kaarten kan Local-LLM het geheugen niet uitlezen."))];
    }
    return system.graphicsCards.map((card) => {
        const busyText = card.busyPercent === null ? "" : translate(". De kaart is voor {percent}% bezig", { percent: card.busyPercent });
        return makeUse(card.name, card.memory, `${busyText}.`);
    });
}

export function loadedModelElements(system) {
    if (system.loadedModels === null) {
        return [makeNote(translate("Niet bekend. Alleen Ollama vertelt dit, en alleen als het draait."))];
    }
    if (system.loadedModels.length === 0) {
        return [makeNote(translate("Er is nu geen model geladen. Dat gebeurt vanzelf bij je eerste vraag aan de agent."))];
    }
    return system.loadedModels.map((model) => {
        const description = describeLoadedModel(model);
        const box = makeElement("div", "use", "");
        box.append(makeElement("h3", "", description.name), makeElement("p", description.isGood ? "small good" : "small bad", description.text));
        return box;
    });
}

export function containerRows(system) {
    if (system.containers === null) {
        return [makeRow(translate("Docker geeft geen antwoord"), "", "")];
    }
    if (system.containers.length === 0) {
        return [makeRow(translate("Er zijn geen containers"), "", "")];
    }
    return system.containers.map((container) => {
        const description = describeContainer(container);
        return makeRow(description.name, description.state, description.isGood ? "good" : "skipped");
    });
}

export function computerElements(system) {
    const elements = [makeUse(translate("Werkgeheugen"), system.memory, ".")];
    if (system.disk !== null) {
        elements.push(makeUse(translate("Schijf met je projecten"), system.disk, "."));
    }
    return elements;
}

export function versionRows(system) {
    return [
        makeRow("Local-LLM", system.versions.tool, ""),
        makeRow("OpenCode", system.versions.opencode, ""),
        makeRow("Ollama", system.versions.ollama ?? translate("Geen antwoord"), ""),
        makeRow("Docker", system.versions.docker ?? translate("Geen antwoord"), ""),
    ];
}
