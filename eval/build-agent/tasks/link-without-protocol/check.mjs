import { loadTypeScript } from "./load-typescript.mjs";

const { normalizeLink } = loadTypeScript("packages/common/src/url.ts", ["normalizeLink"], {
    sanitizeUrl: (link) => link,
    escapeDoubleQuotes: (text) => text.replace(/"/g, "&quot;"),
    location: { origin: "https://excalidraw.example" },
});

const expected = [
    ["example.com", "https://example.com"],
    [" www.example.com/a?b=c ", "https://www.example.com/a?b=c"],
    ["https://example.com", "https://example.com"],
    ["http://example.com", "http://example.com"],
    ["mailto:ada@example.com", "mailto:ada@example.com"],
    ["/drawing", "/drawing"],
    ["#room", "#room"],
    ["", ""],
];

for (const [link, normalized] of expected) {
    const result = normalizeLink(link);
    if (result !== normalized) {
        console.log(`the link "${link}" becomes "${result}", expected "${normalized}"`);
        process.exit(1);
    }
}
