// Searches the library on ollama.com. Ollama has no API for it, so this reads the web pages. It looks
// only at the links, the abilities and the sizes, because the layout changes more often than those.
import { HarnessError } from "../output.ts";
import { isCloudModelName } from "../model-download.ts";

export const OLLAMA_LIBRARY = "https://ollama.com";

const REQUEST_TIMEOUT_MS = 10_000;
const LIBRARY_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i;

// What the user can ask for in a search. The names are those of ollama.com.
export const ASKED_ABILITIES = ["thinking", "vision"];

export interface FoundModel {
    name: string;
    // Such as "tools" and "vision". Null when the page shows none.
    abilities: string[] | null;
}

export interface ModelVersion {
    // With its tag, such as "gemma4:e4b".
    name: string;
    // Null when the page shows none.
    downloadGigabytes: number | null;
}

async function readPage(url: string): Promise<string> {
    let response: Response;
    try {
        response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new HarnessError(`could not read ${url}: ${reason}`, "check your internet connection");
    }
    if (!response.ok) {
        throw new HarnessError(`${url} answered ${response.status}`, "try again later");
    }
    return response.text();
}

// Each ability is the whole text of an element.
function findAbilities(html: string): string[] | null {
    const abilities = new Set<string>();
    for (const match of html.matchAll(/>\s*(tools|thinking|vision|cloud)\s*</g)) {
        abilities.add(match[1]);
    }
    return abilities.size === 0 ? null : [...abilities];
}

// The models that the search page links to, in its order. The abilities of a model stand between its
// link and that of the next one. After the last model come the filters of the page, with the same
// words, so its part ends with its list item.
export function parseSearchPage(html: string): FoundModel[] {
    const links = [...html.matchAll(/href="\/library\/([a-z0-9][a-z0-9._-]*)"/gi)];
    const models: FoundModel[] = [];
    links.forEach((link, index) => {
        const name = link[1];
        const start = link.index + link[0].length;
        const isLast = index === links.length - 1;
        const end = isLast ? html.indexOf("</li>", start) : links[index + 1].index;
        const abilities = findAbilities(html.slice(start, end === -1 ? undefined : end));
        const known = models.find((model) => model.name === name);
        if (known === undefined) {
            models.push({ name, abilities });
        } else {
            known.abilities ??= abilities;
        }
    });
    return models;
}

function findGigabytes(html: string): number | null {
    const text = html.replace(/<[^>]*>/g, " ");
    const match = /(\d+(?:\.\d+)?)\s*(MB|GB|TB)\b/.exec(text);
    if (match === null) {
        return null;
    }
    const size = Number(match[1]);
    if (match[2] === "MB") {
        return size / 1000;
    }
    if (match[2] === "TB") {
        return size * 1000;
    }
    return size;
}

// The versions on the page with the tags of one model. The size of a version stands between its link
// and that of the next one. A version that runs on ollama.com is left out.
export function parseVersionsPage(html: string): ModelVersion[] {
    const links = [...html.matchAll(/href="\/library\/([a-z0-9][a-z0-9._-]*:[a-z0-9._-]+)"/gi)];
    const versions: ModelVersion[] = [];
    links.forEach((link, index) => {
        const name = link[1];
        if (isCloudModelName(name)) {
            return;
        }
        const nextLink = links[index + 1];
        const downloadGigabytes = findGigabytes(html.slice(link.index + link[0].length, nextLink?.index));
        // The page can link to a version twice, once for a small screen.
        const known = versions.find((version) => version.name === name);
        if (known === undefined) {
            versions.push({ name, downloadGigabytes });
        } else {
            known.downloadGigabytes ??= downloadGigabytes;
        }
    });
    return versions;
}

// Only models that can call tools: the agent cannot work without them. The answer is checked too,
// because ollama.com does not say how it combines more than one ability. A model without known
// abilities stays, so a changed page does not hide everything.
export async function searchModels(text: string, askedAbilities: string[], libraryUrl = OLLAMA_LIBRARY): Promise<FoundModel[]> {
    for (const ability of askedAbilities) {
        if (!ASKED_ABILITIES.includes(ability)) {
            throw new HarnessError(`${ability} is not an ability to search for`, `use ${ASKED_ABILITIES.join(" or ")}`);
        }
    }
    const neededAbilities = ["tools", ...askedAbilities];
    const query = new URLSearchParams({ q: text });
    for (const ability of neededAbilities) {
        query.append("c", ability);
    }
    const models = parseSearchPage(await readPage(`${libraryUrl}/search?${query}`));
    return models.filter(({ abilities }) => {
        return abilities === null || neededAbilities.every((ability) => abilities.includes(ability));
    });
}

export async function listVersions(name: string, libraryUrl = OLLAMA_LIBRARY): Promise<ModelVersion[]> {
    if (!LIBRARY_NAME_PATTERN.test(name)) {
        throw new HarnessError(`${name} is not the name of a model in Ollama's library`);
    }
    return parseVersionsPage(await readPage(`${libraryUrl}/library/${name}/tags`));
}
