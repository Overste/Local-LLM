// The choice between light and dark. Without a choice, style.css follows the system by itself.
import { readCookie, saveCookie } from "./cookies.js";
import { element } from "./elements.js";
import { translate } from "./language.js";

const COOKIE_NAME = "local-llm-theme";

const THEMES = [
    { value: "", label: "Systeemthema" },
    { value: "light", label: "Licht" },
    { value: "dark", label: "Donker" },
];

function showTheme(value) {
    document.documentElement.dataset.theme = value;
}

const select = element("theme");
for (const theme of THEMES) {
    select.add(new Option(translate(theme.label), theme.value));
}
select.value = readCookie(COOKIE_NAME);
showTheme(select.value);
select.addEventListener("change", () => {
    saveCookie(COOKIE_NAME, select.value);
    showTheme(select.value);
});
