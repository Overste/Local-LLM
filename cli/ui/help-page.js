import { element, makeButton, makeElement, setText } from "./elements.js";
import { callServer } from "./server.js";

const EDITOR_NOTES = {
    Zed: "Heb je al andere agents in Zed? Zet dan alleen de regel met OpenCode erbij, onder agent_servers.",
    JetBrains: "Werkt vanaf versie 2025.3, bijvoorbeeld in PhpStorm of WebStorm. Bestaat het bestand nog niet, maak het dan aan.",
    Neovim: "Hiervoor heb je de plugin CodeCompanion nodig.",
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
        message.textContent = "Gekopieerd.";
    } catch (error) {
        // The browser can refuse access to the clipboard.
        console.error(error);
        selectText(textElement);
        message.textContent = "Kopiëren mag niet van je browser. De tekst is geselecteerd: druk op Ctrl+C.";
    }
}

function makeCopyBox(text, buttonLabel) {
    const code = makeElement("pre", "mono", text);
    const message = makeElement("p", "small", "");
    message.setAttribute("aria-live", "polite");
    const button = makeButton("button", "Kopiëren", () => copyText(code, message));
    button.setAttribute("aria-label", buttonLabel);

    const actions = makeElement("div", "copy-actions", "");
    actions.append(button, message);
    const box = makeElement("div", "copy-box", "");
    box.append(code, actions);
    return box;
}

function makeEditor(entry) {
    const box = document.createElement("details");
    const place = makeElement("p", "", "Zet dit in: ");
    place.append(makeElement("span", "mono", entry.settingsFile));
    box.append(
        makeElement("summary", "", entry.editor),
        place,
        makeCopyBox(entry.snippet, `Instelling voor ${entry.editor} kopiëren`),
        makeElement("p", "field-help", EDITOR_NOTES[entry.editor] ?? ""),
    );
    return box;
}

for (const command of document.querySelectorAll("[data-copy]")) {
    command.replaceWith(makeCopyBox(command.textContent, `${command.textContent} kopiëren`));
}

// Once is enough: the editors do not change while the page is open.
export async function openHelp() {
    if (isShown) {
        return;
    }
    try {
        const help = await callServer("/api/help");
        element("help-wsl").hidden = !help.runsInWsl;
        element("help-editors").replaceChildren(...help.editors.map(makeEditor));
        setText("help-message", "");
        isShown = true;
    } catch (error) {
        console.error(error);
        setText("help-message", `De instellingen voor je editor zijn niet te lezen: ${error.message}`);
    }
}
