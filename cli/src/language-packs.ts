// Runtimes that the opencode image can hold besides Node, PHP and Python, which it always has.
// The config names them in "languages", and the image is built with their Debian packages, so the
// agent can run and test code in that language. Only the names in this list are accepted: the
// packages go into an apt-get command line in opencode/Dockerfile.

export const LANGUAGE_PACKAGES: Record<string, string[]> = {
    go: ["golang-go"],
    java: ["default-jdk-headless", "maven"],
    ruby: ["ruby"],
    rust: ["rustc", "cargo"],
};

export const LANGUAGE_NAMES = Object.keys(LANGUAGE_PACKAGES).sort();

// The Debian packages for the languages, sorted and each once, separated by spaces: the value of
// the build argument EXTRA_PACKAGES. Empty when no language is chosen.
export function extraPackages(languages: string[]): string {
    const packages = new Set<string>();
    for (const language of languages) {
        const languagePackages = LANGUAGE_PACKAGES[language];
        if (languagePackages === undefined) {
            throw new Error(`unknown language ${language}; use ${LANGUAGE_NAMES.join(", ")}`);
        }
        for (const languagePackage of languagePackages) {
            packages.add(languagePackage);
        }
    }
    return [...packages].sort().join(" ");
}
