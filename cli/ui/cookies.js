// The choices of the user that only concern the page. They are in cookies, because the page is on
// another port each time and the browser keeps other storage per port.
const ONE_YEAR_IN_SECONDS = 365 * 24 * 60 * 60;

export function readCookie(name) {
    const cookie = document.cookie.split("; ").find((candidate) => candidate.startsWith(`${name}=`));
    return cookie === undefined ? "" : cookie.slice(name.length + 1);
}

// An empty value removes the cookie, so the setting of the system applies again.
export function saveCookie(name, value) {
    const maximumAge = value === "" ? 0 : ONE_YEAR_IN_SECONDS;
    document.cookie = `${name}=${value}; max-age=${maximumAge}; path=/; SameSite=Strict`;
}
