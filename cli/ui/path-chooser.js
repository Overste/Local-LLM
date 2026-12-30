// A window to choose a folder or a file of this computer. The chooser of the browser itself does not
// tell a page the path, so the server lists the names.
import { makeButton, makeElement } from "./elements.js";
import { translate } from "./language.js";
import { callServer } from "./server.js";

function makeEntries(folderList, choosesFile, openFolder, choose) {
    const entries = makeElement("ul", "chooser-list", "");
    const addEntry = (text, onClick) => {
        const item = makeElement("li", "", "");
        item.append(makeButton("chooser-entry", text, onClick));
        entries.append(item);
    };
    if (folderList.parent !== null) {
        addEntry(translate("↑ Map hierboven"), () => openFolder(folderList.parent));
    }
    for (const folder of folderList.folders) {
        addEntry(`${folder.name}/`, () => openFolder(folder.path));
    }
    if (choosesFile) {
        for (const file of folderList.files) {
            addEntry(file.name, () => choose(file.path));
        }
    }
    return entries;
}

// Calls onChosen with the path. kind is "folder" or "file".
export function choosePath(kind, startPath, onChosen) {
    const choosesFile = kind === "file";
    const dialog = makeElement("dialog", "chooser", "");
    const title = makeElement("h2", "", choosesFile ? translate("Kies een bestand") : translate("Kies een map"));
    title.id = "chooser-title";
    dialog.setAttribute("aria-labelledby", title.id);
    const place = makeElement("p", "mono", "");
    place.setAttribute("aria-live", "polite");
    const message = makeElement("p", "field-error", "");
    const listBox = makeElement("div", "chooser-box", "");
    let shownPath = "";

    function choose(path) {
        dialog.close();
        onChosen(path);
    }

    async function openFolder(path) {
        message.textContent = "";
        try {
            const folderList = await callServer(`/api/folders?path=${encodeURIComponent(path)}`);
            shownPath = folderList.path;
            place.textContent = folderList.path;
            chooseButton.disabled = shownPath === "";
            listBox.replaceChildren(makeEntries(folderList, choosesFile, openFolder, choose));
            listBox.scrollTop = 0;
            listBox.querySelector("button")?.focus();
        } catch (error) {
            console.error(error);
            message.textContent = translate("Deze map is niet te lezen. De reden, in het Engels:\n{reason}", { reason: error.message });
        }
    }

    const chooseButton = makeButton("button main", translate("Deze map kiezen"), () => choose(shownPath));
    const buttons = makeElement("div", "buttons", "");
    if (!choosesFile) {
        buttons.append(chooseButton);
    }
    buttons.append(makeButton("button", translate("Annuleren"), () => dialog.close()));
    dialog.append(title, place, listBox);
    if (choosesFile) {
        dialog.append(makeElement("p", "field-help", translate("Je ziet alleen tekstbestanden: .md, .markdown en .txt.")));
    }
    dialog.append(message, buttons);
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    openFolder(startPath);
}

// The button that fills in the path of a chosen folder or file.
export function makeBrowseButton(kind, input, subject) {
    const button = makeButton("button", translate("Bladeren"), () => {
        choosePath(kind, input.value, (path) => {
            input.value = path;
            // The same as when the user types it.
            input.dispatchEvent(new Event("input"));
            button.focus();
        });
    });
    button.setAttribute("aria-label", translate("Bladeren voor {subject}", { subject }));
    return button;
}
