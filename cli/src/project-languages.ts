// Names the languages of a project from the files that each ecosystem keeps in the project folder,
// such as composer.json for PHP or go.mod for Go. A small model then searches for the names and
// files of that language, and does not guess from what it knows of another one.

interface LanguageMarker {
    language: string;
    // A file name in the project folder itself, such as "go.mod", or a suffix that any listed
    // file may end with, such as ".csproj".
    fileName?: string;
    suffix?: string;
}

const LANGUAGE_MARKERS: LanguageMarker[] = [
    { language: "PHP", fileName: "composer.json" },
    { language: "JavaScript", fileName: "package.json" },
    { language: "TypeScript", fileName: "tsconfig.json" },
    { language: "Python", fileName: "pyproject.toml" },
    { language: "Python", fileName: "requirements.txt" },
    { language: "Python", fileName: "setup.py" },
    { language: "Go", fileName: "go.mod" },
    { language: "Rust", fileName: "Cargo.toml" },
    { language: "Java", fileName: "pom.xml" },
    { language: "Java or Kotlin", fileName: "build.gradle" },
    { language: "Kotlin", fileName: "build.gradle.kts" },
    { language: "Ruby", fileName: "Gemfile" },
    { language: "C#", suffix: ".csproj" },
    { language: "F#", suffix: ".fsproj" },
    { language: "Visual Basic", suffix: ".vbproj" },
];

export interface ProjectLanguage {
    language: string;
    // The files that show it, such as "composer.json".
    evidence: string[];
}

// paths are the project's files relative to its folder, as listProjectFiles gives them.
export function detectProjectLanguages(paths: string[]): ProjectLanguage[] {
    const languages: ProjectLanguage[] = [];

    for (const marker of LANGUAGE_MARKERS) {
        const evidence: string[] = [];
        for (const filePath of paths) {
            if (marker.fileName !== undefined && filePath === marker.fileName) {
                evidence.push(filePath);
            }
            if (marker.suffix !== undefined && filePath.endsWith(marker.suffix)) {
                evidence.push(filePath);
            }
        }
        if (evidence.length === 0) {
            continue;
        }

        const known = languages.find((entry) => entry.language === marker.language);
        if (known === undefined) {
            languages.push({ language: marker.language, evidence });
        } else {
            known.evidence.push(...evidence);
        }
    }
    return languages;
}

// "PHP (composer.json), TypeScript (tsconfig.json)", or null when no marker was found. At most
// three files are named per language, so a solution with many projects takes one short line.
export function describeProjectLanguages(paths: string[]): string | null {
    const languages = detectProjectLanguages(paths);
    if (languages.length === 0) {
        return null;
    }
    const parts = languages.map((entry) => {
        let evidence = entry.evidence.slice(0, 3).join(", ");
        if (entry.evidence.length > 3) {
            evidence += ", ...";
        }
        return `${entry.language} (${evidence})`;
    });
    return parts.join(", ");
}
