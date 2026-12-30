// The containers and the old builds on the system page.
import { element, makeButton, makeElement, setText } from "./elements.js";
import { translate } from "./language.js";
import { callServer } from "./server.js";
import { describeBuild, describeBuildGroups, describeCache, describeContainer, describeRemoval, searchLog } from "./system-text.js";

// The newest old builds, which the page shows before the user asks for all of them.
const FIRST_BUILD_COUNT = 3;

let containers = null;
// The container that restarts now, or null.
let restartingId = null;
let builds = null;
// The old builds that the page asks to confirm, or an empty list.
let buildsToConfirm = [];
let isRemoving = false;
let showsAllBuilds = false;

function makeNamedButton(className, text, name, onClick) {
    const label = translate(text);
    const button = makeButton(className, label, onClick);
    button.setAttribute("aria-label", translate("{name} {action}", { name, action: label.toLowerCase() }));
    return button;
}

function makeTextRow(text) {
    return makeElement("li", "", text);
}

function describeFailure(error) {
    return translate("Dat is niet gelukt. De reden, in het Engels:\n{reason}", { reason: error.message });
}

async function restart(container) {
    restartingId = container.id;
    setText("containers-problem", "");
    showContainerRows();
    try {
        await callServer("/api/docker/restart", { id: container.id });
        container.state = "running";
    } catch (error) {
        console.error(error);
        setText("containers-problem", describeFailure(error));
    }
    restartingId = null;
    showContainerRows();
}

function showLog(name, log) {
    const dialog = makeElement("dialog", "chooser container-log", "");
    // A click outside the popup closes it too, in browsers that know this.
    dialog.setAttribute("closedby", "any");
    const title = makeElement("h2", "", translate("Log van {name}", { name }));
    title.id = "container-log-title";
    dialog.setAttribute("aria-labelledby", title.id);
    const text = makeElement("pre", "mono", log.text === "" ? translate("Hier staat niets in.") : log.text);
    // So the arrow keys can scroll it.
    text.tabIndex = 0;
    const summary = makeElement("p", "small", "");
    summary.setAttribute("aria-live", "polite");
    const searchField = document.createElement("input");
    searchField.type = "search";
    searchField.className = "field";
    searchField.placeholder = translate("Zoeken in de log");
    searchField.setAttribute("aria-label", translate("Zoeken in de log"));
    searchField.addEventListener("input", () => {
        const found = searchLog(log.text, searchField.value);
        text.textContent = found.text;
        summary.textContent = found.summary;
        text.scrollTop = text.scrollHeight;
    });
    const searchBar = makeElement("div", "search", "");
    searchBar.append(searchField, summary);
    dialog.append(title);
    if (log.text !== "") {
        dialog.append(searchBar);
    }
    dialog.append(text);
    if (log.leavesOutStatusRequests) {
        dialog.append(makeElement("p", "field-help", translate("Verzoeken waarmee deze pagina kijkt of Ollama draait, zijn weggelaten. Mislukte verzoeken staan er wel bij.")));
    }
    const buttons = makeElement("div", "buttons", "");
    buttons.append(makeButton("button", translate("Sluiten"), () => dialog.close()));
    dialog.append(buttons);
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    // The newest lines are at the end.
    text.scrollTop = text.scrollHeight;
}

async function openLog(container) {
    setText("containers-problem", "");
    try {
        const log = await callServer(`/api/docker/log?id=${encodeURIComponent(container.id)}`);
        showLog(describeContainer(container).name, log);
    } catch (error) {
        console.error(error);
        setText("containers-problem", describeFailure(error));
    }
}

function makeContainerRow(container) {
    const description = describeContainer(container);
    const isRestarting = container.id === restartingId;
    const row = document.createElement("li");
    const text = makeElement("div", "row-text", description.name);
    const state = isRestarting ? translate("Start opnieuw…") : description.state;
    text.append(makeElement("span", description.isGood && !isRestarting ? "small good" : "small skipped", state));
    row.append(text);
    if (container.canRestart) {
        const buttons = makeElement("div", "buttons", "");
        const isStopped = container.state === "exited" || container.state === "created";
        const action = isStopped ? "Starten" : "Herstarten";
        const restartButton = makeNamedButton("button", action, description.name, () => restart(container));
        restartButton.disabled = restartingId !== null;
        buttons.append(makeNamedButton("button", "Log", description.name, () => openLog(container)), restartButton);
        row.append(buttons);
    }
    return row;
}

function showContainerRows() {
    let rows;
    if (containers === null) {
        rows = [makeTextRow(translate("Docker geeft geen antwoord"))];
    } else if (containers.length === 0) {
        rows = [makeTextRow(translate("Er zijn geen containers"))];
    } else {
        rows = containers.map(makeContainerRow);
    }
    element("system-containers").replaceChildren(...rows);
}

export function showContainers(newContainers) {
    // New rows would take the keyboard focus away from a button in the old ones.
    const isSame = JSON.stringify(newContainers) === JSON.stringify(containers);
    if (isSame && element("system-containers").childElementCount > 0) {
        return;
    }
    containers = newContainers;
    showContainerRows();
}

async function removeConfirmedBuilds() {
    const ids = buildsToConfirm.map((build) => build.id);
    isRemoving = true;
    buildsToConfirm = [];
    setText("builds-problem", "");
    showBuilds();
    try {
        await callServer("/api/docker/remove-builds", { ids });
    } catch (error) {
        console.error(error);
        setText("builds-problem", describeFailure(error));
    }
    isRemoving = false;
    await refreshBuilds();
}

function askToRemove(chosenBuilds) {
    buildsToConfirm = chosenBuilds;
    showBuilds();
    element("builds-remove-now").focus();
}

function makeBuildRow(build) {
    const description = describeBuild(build);
    const row = document.createElement("li");
    const text = makeElement("div", "row-text", description.name);
    text.append(makeElement("span", "small", description.detail));
    row.append(text);
    if (!build.isInUse) {
        const button = makeNamedButton("button", "Verwijderen", description.name, () => askToRemove([build]));
        button.disabled = isRemoving;
        row.append(button);
    }
    return row;
}

function showBuilds() {
    const removableBuilds = builds.oldBuilds.filter((build) => !build.isInUse);
    const shownBuilds = showsAllBuilds ? builds.oldBuilds : builds.oldBuilds.slice(0, FIRST_BUILD_COUNT);
    let rows = shownBuilds.map(makeBuildRow);
    if (rows.length === 0) {
        rows = [makeTextRow(translate("Er zijn geen oude builds"))];
    }
    element("builds-list").replaceChildren(...rows);
    element("builds-show-all").hidden = builds.oldBuilds.length <= FIRST_BUILD_COUNT;
    element("builds-show-all").setAttribute("aria-expanded", String(showsAllBuilds));
    setText("builds-show-all", showsAllBuilds ? translate("Minder tonen") : translate("Alle {count} tonen", { count: builds.oldBuilds.length }));
    element("builds-remove-all").hidden = removableBuilds.length < 2;
    element("builds-remove-all").disabled = isRemoving;
    setText("builds-message", isRemoving ? translate("Bezig met verwijderen…") : "");
    setText("builds-cache", describeCache(builds.unusedCacheBytes));

    element("builds-confirm").hidden = buildsToConfirm.length === 0;
    if (buildsToConfirm.length > 0) {
        setText("builds-confirm-text", describeRemoval(buildsToConfirm));
        element("builds-confirm-list").replaceChildren(...describeBuildGroups(buildsToConfirm).map((text) => makeElement("li", "", text)));
    }
}

// Docker measures its disk use for this, which can take a while, so the page does not repeat it.
export async function refreshBuilds() {
    // The list must not change under a question that is still open.
    if (isRemoving || buildsToConfirm.length > 0) {
        return;
    }
    if (builds === null) {
        setText("builds-message", translate("Docker meet hoeveel ruimte de builds innemen…"));
    }
    try {
        const newBuilds = await callServer("/api/docker/builds");
        if (isRemoving || buildsToConfirm.length > 0) {
            return;
        }
        builds = newBuilds;
        showBuilds();
    } catch (error) {
        console.error(error);
        setText("builds-message", translate("De builds zijn niet te lezen. De reden, in het Engels:\n{reason}", { reason: error.message }));
    }
}

element("builds-show-all").addEventListener("click", () => {
    showsAllBuilds = !showsAllBuilds;
    showBuilds();
});
element("builds-remove-all").addEventListener("click", () => {
    askToRemove(builds.oldBuilds.filter((build) => !build.isInUse));
});
element("builds-remove-now").addEventListener("click", removeConfirmedBuilds);
element("builds-keep").addEventListener("click", () => {
    buildsToConfirm = [];
    showBuilds();
});
