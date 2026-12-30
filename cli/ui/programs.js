// What the container of the agent holds, and the search for something to add. It touches no element of
// the page, so the tests can call it.
import { translate } from "./language.js";
import { ALWAYS_PRESENT, NOT_IN_DEBIAN, PROGRAMS } from "./program-list.js";

const MAXIMUM_RESULTS = 6;

// The names that Debian allows: see isPackageName in language-packs.ts.
const PACKAGE_NAME_PATTERN = /^[a-z0-9][a-z0-9+.-]*[a-z0-9+]$/;

export function isAdded(program, draft) {
    if (program.language !== undefined) {
        return draft.languages.includes(program.language);
    }
    return draft.packages.includes(program.packageName);
}

// The field of the draft that holds this program, and its new value.
export function addProgram(program, draft) {
    if (program.language !== undefined) {
        return { field: "languages", value: [...draft.languages, program.language].sort() };
    }
    return { field: "packages", value: [...draft.packages, program.packageName].sort() };
}

export function removeProgram(program, draft) {
    if (program.language !== undefined) {
        return { field: "languages", value: draft.languages.filter((language) => language !== program.language) };
    }
    return { field: "packages", value: draft.packages.filter((packageName) => packageName !== program.packageName) };
}

function programOfPackage(packageName) {
    const knownProgram = PROGRAMS.find((program) => program.packageName === packageName);
    return knownProgram ?? { name: packageName, packageName };
}

function describeAdded(program, foundFile) {
    if (foundFile !== undefined) {
        return translate("Zelf toegevoegd. Ook gevonden in je projecten: {file}.", { file: foundFile });
    }
    if (program.packageName !== undefined && program.packageName !== program.name) {
        return translate("Zelf toegevoegd. Pakket van Debian: {packageName}.", { packageName: program.packageName });
    }
    return translate("Zelf toegevoegd.");
}

// Everything in the container: what the user added, what the projects use and what is always there.
/** @param {{ language: string, file: string }[]} foundLanguages */
export function listPrograms(draft, foundLanguages) {
    const addedRows = [];
    const foundRows = [];
    const fileOfLanguage = new Map(foundLanguages.map(({ language, file }) => [language, file]));

    for (const program of PROGRAMS.filter(({ language }) => language !== undefined)) {
        const foundFile = fileOfLanguage.get(program.language);
        if (isAdded(program, draft)) {
            addedRows.push({ program, text: describeAdded(program, foundFile), isRemovable: true });
        } else if (foundFile !== undefined) {
            foundRows.push({ program, text: translate("Gevonden in je projecten: {file}.", { file: foundFile }), isRemovable: false });
        }
    }
    for (const packageName of draft.packages) {
        const program = programOfPackage(packageName);
        addedRows.push({ program, text: describeAdded(program, undefined), isRemovable: true });
    }
    const fixedRows = ALWAYS_PRESENT.map((program) => ({ program, text: translate("Zit er altijd in."), isRemovable: false }));
    return [...addedRows, ...foundRows, ...fixedRows];
}

function namesOf(program) {
    const names = [program.name, program.packageName ?? "", ...(program.otherNames ?? [])];
    return names.map((name) => name.toLowerCase());
}

// The programs with a name that starts with the text, those with exactly that name first.
function findByName(programs, text) {
    const matches = programs.filter((program) => namesOf(program).some((name) => name.startsWith(text)));
    const exactMatches = matches.filter((program) => namesOf(program).includes(text));
    const otherMatches = matches.filter((program) => !exactMatches.includes(program));
    return [...exactMatches, ...otherMatches];
}

// What the page shows below the search field. Only a result with canAdd gets a button.
export function searchPrograms(typedText, draft, foundLanguages) {
    const text = typedText.trim().toLowerCase();
    if (text === "") {
        return [];
    }
    const presentRows = listPrograms(draft, foundLanguages);
    const results = [];
    for (const program of findByName([...ALWAYS_PRESENT, ...PROGRAMS], text)) {
        const presentRow = presentRows.find((row) => row.program === program);
        if (presentRow !== undefined) {
            results.push({ program, text: presentRow.text, canAdd: false });
        } else {
            results.push({ program, text: "", canAdd: true });
        }
    }
    for (const program of findByName(NOT_IN_DEBIAN, text)) {
        results.push({ program, text: translate("Dit kan er niet in, want Debian heeft het niet."), canAdd: false });
    }
    if (results.length === 0 && PACKAGE_NAME_PATTERN.test(text)) {
        const program = { name: text, packageName: text };
        if (isAdded(program, draft)) {
            results.push({ program, text: describeAdded(program, undefined), canAdd: false });
        } else {
            results.push({
                program,
                text: translate("Niet bekend bij Local-LLM. Voeg dit alleen toe als het de naam van een pakket van Debian is. Dat zoek je op packages.debian.org op."),
                canAdd: true,
            });
        }
    }
    return results.slice(0, MAXIMUM_RESULTS);
}
