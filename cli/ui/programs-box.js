// The languages and programs in the container of the agent: one search field and one list.
import { makeButton, makeElement } from "./elements.js";
import { translate } from "./language.js";
import { makeInfo } from "./info.js";
import { addProgram, listPrograms, removeProgram, searchPrograms } from "./programs.js";

const SEARCH_ID = "programs-search";
const HELP_ID = "programs-search-help";

function makeProgramRow(name, text) {
    const row = makeElement("li", "program-row", "");
    const description = makeElement("div", "program-text", "");
    description.append(makeElement("span", "program-name", name));
    if (text !== "") {
        description.append(makeElement("span", "field-help", text));
    }
    row.append(description);
    return row;
}

// readDraft gives the values that the page holds now. changeDraft(field, value) changes one of them.
export function makeProgramsBox(readDraft, foundLanguages, changeDraft) {
    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.id = SEARCH_ID;
    searchInput.className = "field";
    searchInput.autocomplete = "off";
    searchInput.spellcheck = false;
    searchInput.placeholder = translate("Bijvoorbeeld Haskell, Lua of SQLite");
    searchInput.setAttribute("aria-describedby", HELP_ID);

    const results = makeElement("ul", "program-results", "");
    const note = makeElement("p", "field-help", "");
    note.setAttribute("aria-live", "polite");
    const list = makeElement("ul", "program-list", "");

    function change(program, action, noteText) {
        const { field, value } = action(program, readDraft());
        changeDraft(field, value);
        searchInput.value = "";
        showResults();
        showList();
        note.textContent = noteText;
        // The button that was clicked is gone.
        searchInput.focus();
    }

    function showResults() {
        const found = searchPrograms(searchInput.value, readDraft(), foundLanguages);
        const rows = found.map(({ program, text, canAdd }) => {
            const row = makeProgramRow(program.name, text);
            if (canAdd) {
                const button = makeButton("button", translate("Toevoegen"), () => {
                    change(program, addProgram, translate("{name} staat in de lijst. Klik op Opslaan om dit te bewaren.", { name: program.name }));
                });
                button.setAttribute("aria-label", translate("{name} toevoegen", { name: program.name }));
                row.append(button);
            }
            return row;
        });
        results.replaceChildren(...rows);
        results.hidden = rows.length === 0;
        const isNothingFound = rows.length === 0 && searchInput.value.trim() !== "";
        note.textContent = isNothingFound ? translate("Niets gevonden. Probeer een andere naam.") : "";
    }

    function showList() {
        const rows = listPrograms(readDraft(), foundLanguages).map(({ program, text, isRemovable }) => {
            const row = makeProgramRow(program.name, text);
            if (isRemovable) {
                const button = makeButton("button", translate("Verwijderen"), () => {
                    change(program, removeProgram, translate("{name} is uit je keuze gehaald. Klik op Opslaan om dit te bewaren.", { name: program.name }));
                });
                button.setAttribute("aria-label", translate("{name} verwijderen", { name: program.name }));
                row.append(button);
            }
            return row;
        });
        list.replaceChildren(...rows);
    }

    searchInput.addEventListener("input", showResults);
    showResults();
    showList();

    const label = makeElement("label", "field-label", translate("Taal of programma toevoegen"));
    label.htmlFor = SEARCH_ID;
    const labelRow = makeElement("div", "label-row", "");
    const help = translate("Typ de gewone naam. Local-LLM installeert het uit Debian zodra je opnieuw start. Dat duurt een paar minuten. De container blijft zonder internet.");
    labelRow.append(label, makeInfo(translate("Taal of programma toevoegen"), help, HELP_ID));

    const listTitle = makeElement("h4", "program-list-title", translate("In de container"));
    const box = makeElement("div", "form-programs", "");
    box.append(labelRow, searchInput, results, note, listTitle, list);
    return box;
}
