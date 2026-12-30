// Talks to the server of local-llm ui.

const TOKEN_KEY = "local-llm-token";

// The address holds the token behind the #. It moves to the storage of this tab, so it does not stay
// in the address bar, and reloading the page still works.
function readToken() {
    const match = /^#token=(.+)$/.exec(location.hash);
    if (match !== null) {
        sessionStorage.setItem(TOKEN_KEY, match[1]);
        history.replaceState(null, "", location.pathname);
    }
    return sessionStorage.getItem(TOKEN_KEY);
}

const token = readToken();

export function hasToken() {
    return token !== null;
}

// These two are for view.js, which gets its token for a password.
export function saveToken(newToken) {
    sessionStorage.setItem(TOKEN_KEY, newToken);
}

export function removeToken() {
    sessionStorage.removeItem(TOKEN_KEY);
}

// The server answered with an error. When it does not answer at all, fetch throws a TypeError.
export class ServerError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

export async function callServer(path, body) {
    const request = { headers: { Authorization: `Bearer ${token}` } };
    if (body !== undefined) {
        request.method = "POST";
        request.headers["Content-Type"] = "application/json";
        request.body = JSON.stringify(body);
    }
    const response = await fetch(path, request);
    const answer = await response.json();
    if (!response.ok) {
        throw new ServerError(response.status, answer.error);
    }
    return answer;
}
