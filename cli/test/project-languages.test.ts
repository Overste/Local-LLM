import { expect, test } from "bun:test";
import { describeProjectLanguages, detectProjectLanguages } from "../src/project-languages.ts";

test("detectProjectLanguages names each language once, with the files that show it", () => {
    const languages = detectProjectLanguages([
        "composer.json",
        "package.json",
        "tsconfig.json",
        "src/Kernel.php",
        "assets/app.ts",
    ]);
    expect(languages).toEqual([
        { language: "PHP", evidence: ["composer.json"] },
        { language: "JavaScript", evidence: ["package.json"] },
        { language: "TypeScript", evidence: ["tsconfig.json"] },
    ]);
});

test("detectProjectLanguages reads marker files only in the project folder itself", () => {
    expect(detectProjectLanguages(["tools/go.mod", "docs/requirements.txt"])).toEqual([]);
});

test("detectProjectLanguages finds .NET project files in subfolders", () => {
    expect(detectProjectLanguages(["Shop/Shop.csproj", "Shop.Tests/Shop.Tests.csproj"])).toEqual([
        { language: "C#", evidence: ["Shop/Shop.csproj", "Shop.Tests/Shop.Tests.csproj"] },
    ]);
});

test("describeProjectLanguages gives one short line, or null", () => {
    expect(describeProjectLanguages(["pyproject.toml", "requirements.txt", "app/main.py"])).toBe(
        "Python (pyproject.toml, requirements.txt)",
    );
    expect(describeProjectLanguages(["a.csproj", "b.csproj", "c.csproj", "d.csproj"])).toBe(
        "C# (a.csproj, b.csproj, c.csproj, ...)",
    );
    expect(describeProjectLanguages(["notes.txt"])).toBeNull();
});
