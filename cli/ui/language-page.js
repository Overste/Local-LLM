// Chooses the language and translates the texts in index.html. app.js imports this file first, so the
// language is known before another file shows a text.
import { chooseLanguage, languageCode, LANGUAGES, setLanguage, translate } from "./language.js";

// A cookie, because the page is on another port each time and the browser keeps other storage per port.
const COOKIE_NAME = "local-llm-language";
const ONE_YEAR_IN_SECONDS = 365 * 24 * 60 * 60;

function readSavedLanguage() {
    const cookie = document.cookie.split("; ").find((candidate) => candidate.startsWith(`${COOKIE_NAME}=`));
    return cookie === undefined ? "" : cookie.slice(COOKIE_NAME.length + 1);
}

// An empty code removes the choice, so the language of the system applies again.
function saveLanguage(code) {
    const maximumAge = code === "" ? 0 : ONE_YEAR_IN_SECONDS;
    document.cookie = `${COOKIE_NAME}=${code}; max-age=${maximumAge}; path=/; SameSite=Strict`;
}

function hasOwnText(element) {
    return [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== "");
}

// An element with a text of its own is translated as a whole, with the links and bold words in it.
function translateElement(element) {
    const label = element.getAttribute("aria-label");
    if (label !== null) {
        element.setAttribute("aria-label", translate(label));
    }
    if (hasOwnText(element)) {
        element.innerHTML = translate(element.innerHTML.trim());
        return;
    }
    for (const child of element.children) {
        translateElement(child);
    }
}

function showLanguageChoice() {
    const select = document.getElementById("language");
    select.add(new Option(translate("Systeemtaal"), ""));
    for (const language of LANGUAGES) {
        select.add(new Option(language.name, language.code));
    }
    select.value = readSavedLanguage();
    select.addEventListener("change", () => {
        saveLanguage(select.value);
        location.reload();
    });
}

setLanguage(chooseLanguage(readSavedLanguage(), navigator.languages));
document.documentElement.lang = languageCode();
translateElement(document.body);
showLanguageChoice();
