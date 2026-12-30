import { element, makeButton, makeElement, setText } from "./elements.js";
import { translate } from "./language.js";
import { callServer } from "./server.js";

const VS_CODE_NOTE = "Installeer in VS Code de extensie ACP Client van formulahendry. Klik daarna links op het icoon van ACP Client en kies Local-LLM. Kies niet OpenCode of een andere agent uit die lijst, want die zijn niet afgeschermd. De extensie stuurt de maker de tekst van elk commando waarvoor de agent toestemming vraagt. De eerste regel van de instelling zet dat uit, voor heel VS Code.";

const EDITOR_NOTES = {
    Zed: "Heb je al andere agents in Zed? Zet dan alleen de regel met OpenCode erbij, onder agent_servers.",
    JetBrains: "Werkt vanaf versie 2025.3, bijvoorbeeld in PhpStorm of WebStorm.",
    Neovim: "Hiervoor heb je de plugin CodeCompanion nodig.",
    "VS Code": VS_CODE_NOTE,
};

// For an editor in WSL.
const WSL_EDITOR_NOTES = {
    ...EDITOR_NOTES,
    "VS Code": "Voor een map die je in VS Code via WSL opent. Installeer de extensie ACP Client dan ook in WSL. Zet telemetry.telemetryLevel op off in de instellingen van VS Code op Windows, want in dit bestand werkt die regel niet.",
};

// For an editor on Windows, when Local-LLM runs in WSL.
const WINDOWS_EDITOR_NOTES = {
    Zed: "Heb je de map in Zed via WSL geopend? Gebruik dan de instelling voor Zed onder ‘Je editor draait in WSL’.",
    JetBrains: "Werkt alleen met JetBrains Air. Dat zit vanaf versie 2026.3 in bijvoorbeeld PhpStorm en WebStorm. De oudere AI Assistant kan geen agent in WSL starten.",
    "VS Code": VS_CODE_NOTE,
};

let isShown = false;

function selectText(textElement) {
    const range = document.createRange();
    range.selectNodeContents(textElement);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
}

async function copyText(textElement, message) {
    try {
        await navigator.clipboard.writeText(textElement.textContent);
        message.textContent = translate("Gekopieerd.");
    } catch (error) {
        // The browser can refuse access to the clipboard.
        console.error(error);
        selectText(textElement);
        message.textContent = translate("Kopiëren mag niet van je browser. De tekst is geselecteerd: druk op Ctrl+C.");
    }
}

export function makeCopyBox(text, buttonLabel) {
    const code = makeElement("pre", "mono", text);
    const message = makeElement("p", "small", "");
    message.setAttribute("aria-live", "polite");
    const button = makeButton("button", translate("Kopiëren"), () => copyText(code, message));
    button.setAttribute("aria-label", buttonLabel);

    const actions = makeElement("div", "copy-actions", "");
    actions.append(button, message);
    const box = makeElement("div", "copy-box", "");
    box.append(code, actions);
    return box;
}

async function changeJetBrains(box) {
    try {
        const change = await callServer("/api/help/jetbrains", {});
        let text = translate("De agent staat in het bestand. Start je editor opnieuw.");
        if (change.backupPath !== null) {
            text += ` ${translate("Je vorige bestand staat in {backupPath}.", { backupPath: change.backupPath })}`;
        }
        box.replaceChildren(makeElement("p", "good lines", text));
    } catch (error) {
        console.error(error);
        box.replaceChildren(makeElement("p", "bad lines", translate("Dat is niet gelukt. De reden, in het Engels:\n{reason}", { reason: error.message })));
    }
}

// Asks first, because the file belongs to the editor and can hold other agents.
function askJetBrainsChange(box, filePath, state) {
    let question = translate("Local-LLM maakt het bestand {filePath}, met daarin deze agent.", { filePath });
    if (state === "not-added") {
        question = translate(
            "Local-LLM zet deze agent in {filePath}. Je andere agents en instellingen blijven staan. Eerst komt er een kopie van het bestand naast te staan.",
            { filePath },
        );
    }
    const confirmButton = makeButton("button main", translate("Bestand wijzigen"), () => changeJetBrains(box));
    const cancelButton = makeButton("button", translate("Annuleren"), () => showJetBrainsButton(box, filePath, state));
    const buttons = makeElement("div", "buttons", "");
    buttons.append(confirmButton, cancelButton);
    box.replaceChildren(makeElement("p", "", question), buttons);
    confirmButton.focus();
}

function showJetBrainsButton(box, filePath, state) {
    box.replaceChildren(makeButton("button", translate("Laat Local-LLM dit in het bestand zetten"), () => askJetBrainsChange(box, filePath, state)));
}

function makeJetBrainsChange(filePath, state) {
    const box = makeElement("div", "file-change", "");
    box.setAttribute("aria-live", "polite");
    if (state === "added") {
        box.append(makeElement("p", "good", translate("De agent staat al in dit bestand.")));
    } else if (state === "unreadable") {
        box.append(makeElement("p", "", translate("Local-LLM kan dit bestand niet zelf wijzigen, omdat het geen gewone JSON is. Zet de instelling er zelf in.")));
    } else {
        showJetBrainsButton(box, filePath, state);
    }
    return box;
}

function makeEditor(entry, notes, jetBrainsState) {
    const box = document.createElement("details");
    const place = makeElement("p", "", translate("Zet dit in: "));
    place.append(makeElement("span", "mono", entry.settingsFile));
    box.append(
        makeElement("summary", "", entry.editor),
        place,
        makeCopyBox(entry.snippet, translate("Instelling voor {editor} kopiëren", { editor: entry.editor })),
        makeElement("p", "field-help", translate(notes[entry.editor] ?? "")),
    );
    // In WSL the page cannot know which file the editor reads.
    if (entry.editor === "JetBrains" && jetBrainsState !== "wsl") {
        box.append(makeJetBrainsChange(entry.settingsFile, jetBrainsState));
    }
    return box;
}

for (const command of document.querySelectorAll("[data-copy]")) {
    command.replaceWith(makeCopyBox(command.textContent, translate("{name} {action}", { name: command.textContent, action: translate("Kopiëren").toLowerCase() })));
}

// Once is enough: the editors do not change while the page is open.
export async function openHelp() {
    if (isShown) {
        return;
    }
    try {
        const help = await callServer("/api/help");
        const runsInWsl = help.windowsEditors.length > 0;
        const editorNotes = runsInWsl ? WSL_EDITOR_NOTES : EDITOR_NOTES;
        element("help-windows").hidden = !runsInWsl;
        element("help-windows-editors").replaceChildren(...help.windowsEditors.map((entry) => makeEditor(entry, WINDOWS_EDITOR_NOTES, help.jetBrains)));
        element("help-editors").replaceChildren(...help.editors.map((entry) => makeEditor(entry, editorNotes, help.jetBrains)));
        setText("help-message", "");
        isShown = true;
    } catch (error) {
        console.error(error);
        setText("help-message", translate("De instellingen voor je editor zijn niet te lezen: {reason}", { reason: error.message }));
    }
}
