// An explanation behind an icon. It opens with a click, a tap or the keyboard, and style.css also
// shows it while the mouse is on the icon.
import { makeButton, makeElement } from "./elements.js";
import { translate } from "./language.js";

function setOpen(info, isOpen) {
    info.classList.toggle("open", isOpen);
    info.querySelector("button").setAttribute("aria-expanded", String(isOpen));
}

function closeOthers(info) {
    for (const openInfo of document.querySelectorAll(".info.open")) {
        if (openInfo !== info) {
            setOpen(openInfo, false);
        }
    }
}

// id is the id of the explanation, for the aria-describedby of the field.
export function makeInfo(subject, text, id) {
    const info = makeElement("span", "info", "");
    const button = makeButton("info-button", "i", () => setOpen(info, !info.classList.contains("open")));
    button.setAttribute("aria-label", translate("Uitleg bij {subject}", { subject }));
    button.setAttribute("aria-controls", id);
    const explanation = makeElement("span", "info-text", text);
    explanation.id = id;
    info.append(button, explanation);
    setOpen(info, false);
    return info;
}

document.addEventListener("click", (event) => closeOthers(event.target.closest(".info")));
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
        closeOthers(null);
    }
});
