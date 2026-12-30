import { element, makeElement, setText } from "./elements.js";
import { translate } from "./language.js";
import { callServer } from "./server.js";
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

function makeRow(name, value, className) {
    const row = document.createElement("li");
    row.append(makeElement("span", "", name), makeElement("span", className, value));
    return row;
}

function makeNote(text) {
    return makeElement("p", "field-help", text);
}

function graphicsElements(system) {
    if (system.graphicsCards.length === 0) {
        return [makeNote(translate("Geen NVIDIA-kaart gevonden. Van andere kaarten kan Local-LLM het geheugen niet uitlezen."))];
    }
    return system.graphicsCards.map((card) => {
        const busyText = card.busyPercent === null ? "" : translate(". De kaart is voor {percent}% bezig", { percent: card.busyPercent });
        return makeUse(card.name, card.memory, `${busyText}.`);
    });
}

function loadedModelElements(system) {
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

function containerRows(system) {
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

function show(system) {
    element("system-elsewhere").hidden = !system.modelIsElsewhere;
    element("system-graphics").replaceChildren(...graphicsElements(system));
    element("system-models").replaceChildren(...loadedModelElements(system));

    const computerElements = [makeUse(translate("Werkgeheugen"), system.memory, ".")];
    if (system.disk !== null) {
        computerElements.push(makeUse(translate("Schijf met je projecten"), system.disk, "."));
    }
    element("system-computer").replaceChildren(...computerElements);

    element("system-containers").replaceChildren(...containerRows(system));
    element("system-versions").replaceChildren(
        makeRow("Local-LLM", system.versions.tool, ""),
        makeRow("OpenCode", system.versions.opencode, ""),
        makeRow("Ollama", system.versions.ollama ?? translate("Geen antwoord"), ""),
        makeRow("Docker", system.versions.docker ?? translate("Geen antwoord"), ""),
    );
    element("system-content").hidden = false;
}

export async function refreshSystem() {
    try {
        show(await callServer("/api/system"));
        setText("system-message", "");
    } catch (error) {
        console.error(error);
        setText("system-message", translate("Dit is niet bijgewerkt: {reason}", { reason: error.message }));
    }
}
