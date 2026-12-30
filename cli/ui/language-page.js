// Chooses the language and translates the texts in index.html. app.js imports this file first, so the
// language is known before another file shows a text.
import { readCookie, saveCookie } from "./cookies.js";
import { chooseLanguage, languageCode, LANGUAGES, setLanguage, translate } from "./language.js";

const COOKIE_NAME = "local-llm-language";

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
    select.value = readCookie(COOKIE_NAME);
    select.addEventListener("change", () => {
        saveCookie(COOKIE_NAME, select.value);
        location.reload();
    });
}

setLanguage(chooseLanguage(readCookie(COOKIE_NAME), navigator.languages));
document.documentElement.lang = languageCode();
translateElement(document.body);
showLanguageChoice();
