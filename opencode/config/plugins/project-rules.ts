// Gives each agent the coding rules of the project that it works in, after the general rules in
// AGENTS.md. The config of the user names the file with the rules of each project, in projectRules.
// The CLI copies their text to one file outside the projects folder, which no agent can change.
// OpenCode itself could read such rules only from the project, where anyone can write them.

import { Plugin } from "@opencode/plugin";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The parts of the rules that hold for this folder: a project, or a folder in one.
function rulesForFolder(folder: string, projectsDir: string, rulesByProject: Record<string, string>): string[] {
    const texts: string[] = [];
    for (const [project, rules] of Object.entries(rulesByProject)) {
        const projectFolder = join(projectsDir, project);
        const isInProject = folder === projectFolder || folder.startsWith(`${projectFolder}/`);
        if (isInProject && rules.trim() !== "") {
            texts.push(`The coding rules of the project ${project}. Where they differ from the general rules, these hold:\n${rules.trim()}`);
        }
    }
    return texts;
}

export default Plugin.define({
    id: "project-rules",
    async setup(ctx) {
        // Both are set in compose.yaml.
        const rulesFile = process.env.LOCAL_LLM_PROJECT_RULES ?? "";
        const projectsDir = process.env.PROJECTS_DIR ?? "";
        if (rulesFile === "" || projectsDir === "") {
            return;
        }
        const rulesByProject = JSON.parse(readFileSync(rulesFile, "utf8")) as Record<string, string>;
        const texts = rulesForFolder(ctx.location.directory, projectsDir, rulesByProject);
        if (texts.length === 0) {
            return;
        }

        await ctx.session.hook("context", (event) => {
            for (const text of texts) {
                event.system.push({ type: "text", text });
            }
        });
    },
});
