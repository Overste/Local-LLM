import { element, makeButton, makeElement, setText } from "./elements.js";
import { translate } from "./language.js";
import { describeDownload, describeModel, isFullModelName, searchError, suggestionAddress } from "./models-text.js";
import { callServer } from "./server.js";
import { draftWithModel, findChanges, makeDraft } from "./settings-form.js";

// Asking after each letter would send many requests to ollama.com.
const SUGGESTION_DELAY_MS = 400;

let models = null;
// What the lower list shows: the suggested models, or what a search found.
let foundNames = null;
let typedName = null;
// The versions of a found model, by its name, once the user asked for them.
let foundVersions = {};
let removeName = null;
let suggestionTimer = null;
// The suggested names by the address that gave them, so a corrected letter asks nothing again.
const knownSuggestions = new Map();

function showProblem(text) {
    setText("models-problem", text);
}

// Runs an action of a button and then looks again. A failure is shown above the lists.
async function run(action) {
    showProblem("");
    try {
        await action();
    } catch (error) {
        console.error(error);
        showProblem(translate("Dat is niet gelukt. De reden, in het Engels:\n{reason}", { reason: error.message }));
    }
    await refreshModels();
}

async function chooseModel(name) {
    const settings = await callServer("/api/settings");
    const saved = makeDraft(settings.config);
    const answer = await callServer("/api/settings", { changes: findChanges(saved, draftWithModel(settings.config, name)) });
    if (!answer.saved) {
        throw new Error(answer.errors.map((error) => error.what).join("\n"));
    }
}

function makeModelRow(name, text) {
    const row = makeElement("li", "model-row", "");
    const description = makeElement("div", "model-text", "");
    description.append(makeElement("h3", "mono", name), makeElement("p", "small", text));
    row.append(description);
    return row;
}

function makeNamedButton(className, text, name, onClick) {
    const label = translate(text);
    const button = makeButton(className, label, onClick);
    button.setAttribute("aria-label", translate("{name} {action}", { name, action: label.toLowerCase() }));
    return button;
}

function makeInstalledRow(model) {
    const row = makeModelRow(model.name, describeModel(model.name, model.gigabytes, models));
    const buttons = makeElement("div", "buttons", "");
    if (model.isChosen) {
        buttons.append(makeElement("strong", "good", translate("Gekozen model")));
    } else if (removeName === model.name) {
        buttons.append(
            makeNamedButton("button main", "Nu verwijderen", model.name, () => {
                removeName = null;
                void run(() => callServer("/api/models/remove", { name: model.name }));
            }),
            makeNamedButton("button", "Bewaren", model.name, () => {
                removeName = null;
                show();
            }),
        );
    } else {
        buttons.append(
            makeNamedButton("button", "Gebruiken", model.name, () => run(() => chooseModel(model.name))),
            makeNamedButton("button", "Verwijderen", model.name, () => {
                removeName = model.name;
                show();
                element("models-installed").querySelector(".button.main").focus();
            }),
        );
    }
    row.append(buttons);
    return row;
}

function makeDownloadRow(name, gigabytes) {
    const row = makeModelRow(name, describeModel(name, gigabytes, models));
    if (models.installed.some((model) => model.name === name)) {
        row.append(makeElement("strong", "good", translate("Staat er al")));
        return row;
    }
    const button = makeNamedButton("button", "Downloaden", name, () => run(() => callServer("/api/models/download", { name })));
    button.disabled = models.download?.state === "running";
    row.append(button);
    return row;
}

async function showVersions(name) {
    const answer = await callServer(`/api/models/versions?name=${encodeURIComponent(name)}`);
    foundVersions[name] = answer.versions;
    show();
}

function makeFoundRows(name) {
    const versions = foundVersions[name];
    if (versions === undefined) {
        const row = makeModelRow(name, "");
        row.append(makeNamedButton("button", "Versies bekijken", name, () => run(() => showVersions(name))));
        return [row];
    }
    if (versions.length === 0) {
        return [makeModelRow(name, translate("Geen versie gevonden die op je eigen pc kan draaien."))];
    }
    return versions.map((version) => makeDownloadRow(version.name, version.downloadGigabytes));
}

function showAvailable() {
    element("models-back").hidden = foundNames === null;
    if (foundNames === null) {
        setText("models-list-title", translate("Aanbevolen"));
        const rows = models.suggested.map((model) => makeDownloadRow(model.name, model.downloadGigabytes));
        element("models-available").replaceChildren(...rows);
        return;
    }
    const rows = foundNames.flatMap(makeFoundRows);
    if (typedName !== null) {
        rows.unshift(makeDownloadRow(typedName, null));
    }
    setText("models-list-title", rows.length === 0 ? translate("Niets gevonden") : translate("Gevonden"));
    element("models-available").replaceChildren(...rows);
}

function showDownload() {
    const download = models.download;
    element("models-download").hidden = download === null;
    if (download === null) {
        return;
    }
    setText("models-download-text", describeDownload(download));
    const bar = element("models-download-bar");
    bar.hidden = download.state !== "running" && download.state !== "paused";
    // A bar without a value shows that something happens, but not how far it is.
    if (download.totalBytes > 0) {
        bar.max = download.totalBytes;
        bar.value = download.completedBytes;
    } else {
        bar.removeAttribute("value");
    }
    element("models-pause").hidden = download.state !== "running";
    element("models-resume").hidden = download.state !== "paused" && download.state !== "failed";
}

function show() {
    const canManage = models.usesOllama && models.installed !== null;
    element("models-content").hidden = !canManage;
    if (!models.usesOllama) {
        setText("models-intro", translate("Je gebruikt een andere server dan Ollama. Download en kies een model in die server zelf, en vul de naam in bij Instellingen."));
        return;
    }
    if (!canManage) {
        setText("models-intro", translate("Ollama geeft geen antwoord. Kijk bij Status wat je kunt doen."));
        return;
    }
    setText("models-intro", translate("Kies het model waarmee de agent werkt, of download een ander."));
    element("models-installed").replaceChildren(...models.installed.map(makeInstalledRow));
    element("models-none").hidden = models.installed.length > 0;
    showDownload();
    showAvailable();
}

// Everything that the lists show. The progress of a download is not part of it.
function listState() {
    return JSON.stringify([models.usesOllama, models.installed, models.download?.name, models.download?.state]);
}

export async function refreshModels() {
    const stateBefore = models === null ? "" : listState();
    try {
        models = await callServer("/api/models");
    } catch (error) {
        console.error(error);
        showProblem(error.message);
        return;
    }
    // New rows would take the keyboard focus away from a button in the old ones.
    if (listState() === stateBefore && document.activeElement?.closest("#models-content") !== null) {
        showDownload();
    } else {
        show();
    }
}

export function isDownloading() {
    return models !== null && models.download !== null && models.download.state === "running";
}

async function readSuggestions(address) {
    if (!knownSuggestions.has(address)) {
        const answer = await callServer(address);
        knownSuggestions.set(address, answer.names ?? answer.versions.map((version) => version.name));
    }
    return knownSuggestions.get(address);
}

function typedText() {
    return element("models-search").value.trim();
}

async function suggest() {
    const address = suggestionAddress(typedText());
    if (address === null) {
        element("models-suggestions").replaceChildren();
        return;
    }
    try {
        const names = await readSuggestions(address);
        // The user can have typed on in the meantime.
        if (suggestionAddress(typedText()) === address) {
            element("models-suggestions").replaceChildren(...names.map((name) => new Option(name, name)));
        }
    } catch (error) {
        // Searching itself still works or says what is wrong.
        console.error(error);
    }
}

async function search() {
    clearTimeout(suggestionTimer);
    const text = typedText();
    const problem = searchError(text);
    setText("models-search-error", problem);
    if (problem !== "") {
        return;
    }
    element("models-search-button").disabled = true;
    try {
        typedName = isFullModelName(text) ? text : null;
        if (typedName === null) {
            foundNames = (await callServer(`/api/models/search?text=${encodeURIComponent(text)}`)).names;
        } else {
            foundNames = [];
        }
        foundVersions = {};
        show();
    } catch (error) {
        console.error(error);
        setText("models-search-error", translate(
            "Zoeken is niet gelukt. Typ de volledige naam, zoals gemma4:e4b, om zonder zoeken te downloaden. De reden, in het Engels:\n{reason}",
            { reason: error.message },
        ));
    } finally {
        element("models-search-button").disabled = false;
    }
}

element("models-search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    void search();
});
element("models-search").addEventListener("input", (event) => {
    clearTimeout(suggestionTimer);
    // The user picked a suggestion from the list. Chrome sends no inputType then.
    const isTyped = event.inputType !== undefined && event.inputType !== "insertReplacementText";
    const isSuggested = [...element("models-suggestions").options].some((option) => option.value === typedText());
    if (!isTyped && isSuggested) {
        void search();
        return;
    }
    suggestionTimer = setTimeout(suggest, SUGGESTION_DELAY_MS);
});
element("models-back").addEventListener("click", () => {
    foundNames = null;
    typedName = null;
    show();
});
element("models-pause").addEventListener("click", () => run(() => callServer("/api/models/pause", {})));
element("models-resume").addEventListener("click", () => run(() => callServer("/api/models/download", { name: models.download.name })));
