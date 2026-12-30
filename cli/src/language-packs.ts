// Runtimes that the opencode image can hold besides Node, PHP and Python, which it always has.
// The image gets those that the projects use (see found-languages.ts) and those that the config names
// in "languages". It is built with their Debian packages, so the agent can run and test code in that
// language. For any other language the config names the Debian packages itself, in "packages".

export const LANGUAGE_PACKAGES: Record<string, string[]> = {
    cpp: ["g++", "make", "cmake"],
    elixir: ["elixir"],
    go: ["golang-go"],
    java: ["default-jdk-headless", "maven"],
    ruby: ["ruby"],
    rust: ["rustc", "cargo"],
};

export const LANGUAGE_NAMES = Object.keys(LANGUAGE_PACKAGES).sort();

// The file that shows that a project uses a language. Gradle's files are not here: the image has no
// Gradle, and its wrapper downloads Gradle, which the container cannot.
export const LANGUAGE_OF_PROJECT_FILE = new Map<string, string>([
    ["CMakeLists.txt", "cpp"],
    ["mix.exs", "elixir"],
    ["go.mod", "go"],
    ["pom.xml", "java"],
    ["Gemfile", "ruby"],
    ["Cargo.toml", "rust"],
]);

// The names that Debian allows, so without a space or another sign with a meaning for the shell or
// apt-get in opencode/Dockerfile. apt-get would remove a package when its name ends in "-".
const PACKAGE_NAME_PATTERN = /^[a-z0-9][a-z0-9+.-]*[a-z0-9+]$/;

export function isPackageName(name: string): boolean {
    return PACKAGE_NAME_PATTERN.test(name);
}

// The Debian packages for the languages and those that the config names itself, sorted and each once, separated by spaces: the value of
// the build argument EXTRA_PACKAGES. Empty when there are none.
export function extraPackages(languages: string[], morePackages: string[]): string {
    const packages = new Set<string>(morePackages);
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
