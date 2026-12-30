export function element(id) {
    return document.getElementById(id);
}

export function setText(id, text) {
    // Writing the same text again would make a screen reader repeat it.
    if (element(id).textContent !== text) {
        element(id).textContent = text;
    }
}

export function makeElement(tagName, className, text) {
    const newElement = document.createElement(tagName);
    newElement.className = className;
    newElement.textContent = text;
    return newElement;
}

export function makeButton(className, text, onClick) {
    const button = makeElement("button", className, text);
    button.type = "button";
    button.addEventListener("click", onClick);
    return button;
}
