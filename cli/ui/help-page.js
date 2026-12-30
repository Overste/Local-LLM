import { element, makeButton, makeElement, setText } from "./elements.js";
import { translate } from "./language.js";
import { callServer } from "./server.js";

const EDITOR_NOTES = {
    Zed: "Heb je al andere agents in Zed? Zet dan alleen de regel met OpenCode erbij, onder agent_servers.",
    JetBrains: "Werkt vanaf versie 2025.3, bijvoorbeeld in PhpStorm of WebStorm. Bestaat het bestand nog niet, maak het dan aan.",
    Neovim: "Hiervoor heb je de plugin CodeCompanion nodig.",
};

// For an editor on Windows, when Local-LLM runs in WSL.
const WINDOWS_EDITOR_NOTES = {
    Zed: "Heb je de map in Zed via WSL geopend? Gebruik dan de instelling voor Zed onder ‘Je editor draait in WSL’.",
    JetBrains: "Werkt alleen met JetBrains Air. Dat zit vanaf versie 2026.3 in bijvoorbeeld PhpStorm en WebStorm. De oudere AI Assistant kan geen agent in WSL starten.",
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

function makeCopyBox(text, buttonLabel) {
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

function makeEditor(entry, notes) {
    const box = document.createElement("details");
    const place = makeElement("p", "", translate("Zet dit in: "));
    place.append(makeElement("span", "mono", entry.settingsFile));
    box.append(
        makeElement("summary", "", entry.editor),
        place,
        makeCopyBox(entry.snippet, translate("Instelling voor {editor} kopiëren", { editor: entry.editor })),
        makeElement("p", "field-help", translate(notes[entry.editor] ?? "")),
    );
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
        element("help-windows").hidden = help.windowsEditors.length === 0;
        element("help-windows-editors").replaceChildren(...help.windowsEditors.map((entry) => makeEditor(entry, WINDOWS_EDITOR_NOTES)));
        element("help-editors").replaceChildren(...help.editors.map((entry) => makeEditor(entry, EDITOR_NOTES)));
        setText("help-message", "");
        isShown = true;
    } catch (error) {
        console.error(error);
        setText("help-message", translate("De instellingen voor je editor zijn niet te lezen: {reason}", { reason: error.message }));
    }
}
