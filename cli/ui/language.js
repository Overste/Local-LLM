// The language of the page. The texts in the code are Dutch, and each other language has a file that
// holds the translation of each text. This file touches no element of the page, so the tests can call it.
import { ENGLISH_TEXTS } from "./texts-en.js";

// To add a language: write a file such as texts-en.js and add it here.
/** @type {{ code: string, name: string, locale: string, texts: Record<string, string> }[]} */
export const LANGUAGES = [
    { code: "nl", name: "Nederlands", locale: "nl-NL", texts: {} },
    { code: "en", name: "English", locale: "en-GB", texts: ENGLISH_TEXTS },
];

const FALLBACK_LANGUAGE = "en";

let currentLanguage = LANGUAGES[0];

export function setLanguage(code) {
    currentLanguage = LANGUAGES.find((language) => language.code === code);
}

export function languageCode() {
    return currentLanguage.code;
}

export function formatNumber(value, maximumFractionDigits) {
    return value.toLocaleString(currentLanguage.locale, { maximumFractionDigits });
}

export function formatTime(date) {
    return date.toLocaleTimeString(currentLanguage.locale, { hour: "2-digit", minute: "2-digit" });
}

export function formatDateAndTime(date) {
    return date.toLocaleString(currentLanguage.locale, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

// text can hold names in braces, such as "Om {time}: alles in orde.", which get their value here.
/** @param {string} text @param {Record<string, string | number>} values */
export function translate(text, values = {}) {
    let result = currentLanguage.texts[text] ?? text;
    for (const [name, value] of Object.entries(values)) {
        // A function, because a $ in the value would otherwise have a meaning.
        result = result.replace(`{${name}}`, () => String(value));
    }
    return result;
}

// systemLanguages is what the browser prefers, such as ["nl-BE", "en"], the best one first.
export function chooseLanguage(savedCode, systemLanguages) {
    const isKnown = (code) => LANGUAGES.some((language) => language.code === code);
    if (isKnown(savedCode)) {
        return savedCode;
    }
    const systemCodes = systemLanguages.map((name) => name.toLowerCase().split("-")[0]);
    return systemCodes.find(isKnown) ?? FALLBACK_LANGUAGE;
}
