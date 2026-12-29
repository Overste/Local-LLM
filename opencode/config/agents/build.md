---
description: Makes changes in the project, checks them and has them reviewed.
mode: primary
# Stops a local model that keeps repeating the same tool calls.
steps: 50
permissions:
  # Files in .git can start a program: hooks, and settings like diff.external.
  # OpenCode also reads its config and agents from the project, so there an
  # agent could change its own rules, such as these. Zed on the host can start
  # a program named in .zed/settings.json, outside this container. So can
  # JetBrains (.idea), VS Code (.vscode, *.code-workspace), Neovim (.nvim.lua,
  # .exrc) and direnv (.envrc) with the files denied below. So can other coding
  # agents on the host, through their config and hooks (.claude, .mcp.json,
  # .cursor, .gemini, .codex, .continue, .windsurf, .kiro, .amazonq, .roo,
  # .clinerules), a dev container (.devcontainer, .devcontainer.json), yarn,
  # npm and pnpm (.yarnrc.yml, .yarnrc, .npmrc, .pnpmfile.cjs), git
  # (.gitmodules, and a .gitconfig that a git config includes), the tools that
  # run commands at each git commit (.husky, .pre-commit-config.yaml,
  # lefthook, captainhook.json, grumphp) and the editor, npm, composer and the
  # tests with the code in node_modules and vendor. Other languages have their
  # own: an editor runs the Python in .venv or venv when it opens the project;
  # rust-analyzer runs cargo with .cargo/config.toml and the toolchain that
  # rust-toolchain(.toml) names; an IDE that imports a Java project runs Maven
  # with .mvn and Gradle with gradle.properties and the distribution that
  # gradle-wrapper.properties names; Visual Studio and Rider build with
  # Directory.Build.props, .targets and .rsp when they open a solution; yarn
  # runs the code in .yarn; Helix starts the language servers in .helix; Emacs
  # evaluates .dir-locals.el; mise runs the hooks in mise.toml and .mise; and
  # pdb, irb and pry run .pdbrc, .irbrc and .pryrc. The last
  # matching rule wins, and "*" also matches "/". These rules compare with the
  # letter case; the plugin
  # opencode/config/plugins/protect-files.ts refuses the same files in any
  # case. Keep both lists the same: cli/test/assets.test.ts checks it. A rule
  # such as "*.code-workspace" is a suffix in the plugin, one such as
  # "lefthook*" a prefix.
  - { action: edit, resource: "*", effect: allow }
  - { action: edit, resource: ".git/*", effect: deny }
  - { action: edit, resource: "*/.git/*", effect: deny }
  - { action: edit, resource: "opencode.json", effect: deny }
  - { action: edit, resource: "*/opencode.json", effect: deny }
  - { action: edit, resource: "opencode.jsonc", effect: deny }
  - { action: edit, resource: "*/opencode.jsonc", effect: deny }
  - { action: edit, resource: ".opencode/*", effect: deny }
  - { action: edit, resource: "*/.opencode/*", effect: deny }
  - { action: edit, resource: ".zed/*", effect: deny }
  - { action: edit, resource: "*/.zed/*", effect: deny }
  - { action: edit, resource: ".idea/*", effect: deny }
  - { action: edit, resource: "*/.idea/*", effect: deny }
  - { action: edit, resource: ".vscode/*", effect: deny }
  - { action: edit, resource: "*/.vscode/*", effect: deny }
  - { action: edit, resource: ".nvim.lua", effect: deny }
  - { action: edit, resource: "*/.nvim.lua", effect: deny }
  - { action: edit, resource: ".exrc", effect: deny }
  - { action: edit, resource: "*/.exrc", effect: deny }
  - { action: edit, resource: ".envrc", effect: deny }
  - { action: edit, resource: "*/.envrc", effect: deny }
  - { action: edit, resource: "*.code-workspace", effect: deny }
  - { action: edit, resource: ".claude/*", effect: deny }
  - { action: edit, resource: "*/.claude/*", effect: deny }
  - { action: edit, resource: ".mcp.json", effect: deny }
  - { action: edit, resource: "*/.mcp.json", effect: deny }
  - { action: edit, resource: ".cursor/*", effect: deny }
  - { action: edit, resource: "*/.cursor/*", effect: deny }
  - { action: edit, resource: ".gemini/*", effect: deny }
  - { action: edit, resource: "*/.gemini/*", effect: deny }
  - { action: edit, resource: ".codex/*", effect: deny }
  - { action: edit, resource: "*/.codex/*", effect: deny }
  - { action: edit, resource: ".continue/*", effect: deny }
  - { action: edit, resource: "*/.continue/*", effect: deny }
  - { action: edit, resource: ".windsurf/*", effect: deny }
  - { action: edit, resource: "*/.windsurf/*", effect: deny }
  - { action: edit, resource: ".kiro/*", effect: deny }
  - { action: edit, resource: "*/.kiro/*", effect: deny }
  - { action: edit, resource: ".amazonq/*", effect: deny }
  - { action: edit, resource: "*/.amazonq/*", effect: deny }
  - { action: edit, resource: ".roo/*", effect: deny }
  - { action: edit, resource: "*/.roo/*", effect: deny }
  # A file in older versions of Cline, a folder in newer ones.
  - { action: edit, resource: ".clinerules", effect: deny }
  - { action: edit, resource: "*/.clinerules", effect: deny }
  - { action: edit, resource: ".clinerules/*", effect: deny }
  - { action: edit, resource: "*/.clinerules/*", effect: deny }
  - { action: edit, resource: ".devcontainer/*", effect: deny }
  - { action: edit, resource: "*/.devcontainer/*", effect: deny }
  - { action: edit, resource: ".devcontainer.json", effect: deny }
  - { action: edit, resource: "*/.devcontainer.json", effect: deny }
  - { action: edit, resource: ".yarnrc.yml", effect: deny }
  - { action: edit, resource: "*/.yarnrc.yml", effect: deny }
  - { action: edit, resource: ".yarnrc", effect: deny }
  - { action: edit, resource: "*/.yarnrc", effect: deny }
  - { action: edit, resource: ".npmrc", effect: deny }
  - { action: edit, resource: "*/.npmrc", effect: deny }
  - { action: edit, resource: ".pnpmfile.cjs", effect: deny }
  - { action: edit, resource: "*/.pnpmfile.cjs", effect: deny }
  - { action: edit, resource: ".gitmodules", effect: deny }
  - { action: edit, resource: "*/.gitmodules", effect: deny }
  - { action: edit, resource: ".gitconfig", effect: deny }
  - { action: edit, resource: "*/.gitconfig", effect: deny }
  - { action: edit, resource: ".husky/*", effect: deny }
  - { action: edit, resource: "*/.husky/*", effect: deny }
  - { action: edit, resource: ".pre-commit-config.yaml", effect: deny }
  - { action: edit, resource: "*/.pre-commit-config.yaml", effect: deny }
  # lefthook reads lefthook.yml, .lefthook.toml, lefthook-local.json and more,
  # also in .config, and runs the scripts in .lefthook and .lefthook-local.
  - { action: edit, resource: "lefthook*", effect: deny }
  - { action: edit, resource: "*/lefthook*", effect: deny }
  - { action: edit, resource: ".lefthook*", effect: deny }
  - { action: edit, resource: "*/.lefthook*", effect: deny }
  - { action: edit, resource: "captainhook.json", effect: deny }
  - { action: edit, resource: "*/captainhook.json", effect: deny }
  # grumphp.yml, grumphp.yaml.dist, grumphp.dist.yml and more.
  - { action: edit, resource: "grumphp.*", effect: deny }
  - { action: edit, resource: "*/grumphp.*", effect: deny }
  - { action: edit, resource: "node_modules/*", effect: deny }
  - { action: edit, resource: "*/node_modules/*", effect: deny }
  - { action: edit, resource: "vendor/*", effect: deny }
  - { action: edit, resource: "*/vendor/*", effect: deny }
  - { action: edit, resource: ".venv/*", effect: deny }
  - { action: edit, resource: "*/.venv/*", effect: deny }
  - { action: edit, resource: "venv/*", effect: deny }
  - { action: edit, resource: "*/venv/*", effect: deny }
  - { action: edit, resource: ".cargo/*", effect: deny }
  - { action: edit, resource: "*/.cargo/*", effect: deny }
  - { action: edit, resource: ".mvn/*", effect: deny }
  - { action: edit, resource: "*/.mvn/*", effect: deny }
  - { action: edit, resource: "gradle.properties", effect: deny }
  - { action: edit, resource: "*/gradle.properties", effect: deny }
  - { action: edit, resource: "gradle-wrapper.properties", effect: deny }
  - { action: edit, resource: "*/gradle-wrapper.properties", effect: deny }
  - { action: edit, resource: ".yarn/*", effect: deny }
  - { action: edit, resource: "*/.yarn/*", effect: deny }
  - { action: edit, resource: ".helix/*", effect: deny }
  - { action: edit, resource: "*/.helix/*", effect: deny }
  - { action: edit, resource: ".pdbrc", effect: deny }
  - { action: edit, resource: "*/.pdbrc", effect: deny }
  - { action: edit, resource: ".irbrc", effect: deny }
  - { action: edit, resource: "*/.irbrc", effect: deny }
  - { action: edit, resource: ".pryrc", effect: deny }
  - { action: edit, resource: "*/.pryrc", effect: deny }
  - { action: edit, resource: "Directory.Build.*", effect: deny }
  - { action: edit, resource: "*/Directory.Build.*", effect: deny }
  - { action: edit, resource: "rust-toolchain*", effect: deny }
  - { action: edit, resource: "*/rust-toolchain*", effect: deny }
  - { action: edit, resource: ".dir-locals*", effect: deny }
  - { action: edit, resource: "*/.dir-locals*", effect: deny }
  - { action: edit, resource: "mise.*", effect: deny }
  - { action: edit, resource: "*/mise.*", effect: deny }
  - { action: edit, resource: ".mise*", effect: deny }
  - { action: edit, resource: "*/.mise*", effect: deny }
  # Only these subagents. OpenCode's own "general" may run any command and go
  # online without asking.
  - { action: subagent, resource: "*", effect: deny }
  - { action: subagent, resource: "explore", effect: allow }
  - { action: subagent, resource: "review", effect: allow }
  # Unused, and every tool costs context in each request. execute also reaches
  # tools that no other rule covers, such as creating a git worktree.
  - { action: execute, resource: "*", effect: deny }
  - { action: "opencode_*", resource: "*", effect: deny }
  # Such a tool saves a prompt or a shell command that OpenCode runs later.
  - { action: "automation_*", resource: "*", effect: deny }
  - { action: skill, resource: "*", effect: deny }
  - { action: webfetch, resource: "*", effect: deny }
  - { action: websearch, resource: "*", effect: deny }
  - { action: shell, resource: "*", effect: ask }
  # Exact git commands only. A wildcard also allows options that write a file
  # or start a program, such as --output, and quoting hides them from a deny
  # rule. rg is left out for the same reason (--pre): use the grep tool.
  - { action: shell, resource: "git status*", effect: allow }
  - { action: shell, resource: "git diff", effect: allow }
  - { action: shell, resource: "git diff HEAD", effect: allow }
  - { action: shell, resource: "git diff --stat", effect: allow }
  - { action: shell, resource: "git diff --staged", effect: allow }
  - { action: shell, resource: "git log --oneline -5", effect: allow }
  - { action: shell, resource: "git log --oneline -10", effect: allow }
  - { action: shell, resource: "git log --oneline -20", effect: allow }
  - { action: shell, resource: "git show HEAD", effect: allow }
  - { action: shell, resource: "git show --stat HEAD", effect: allow }
  # "ls *" also matches ls alone, but no other command that starts with ls,
  # such as lsblk.
  - { action: shell, resource: "ls *", effect: allow }
  - { action: shell, resource: "cat *", effect: allow }
  - { action: shell, resource: "head *", effect: allow }
  - { action: shell, resource: "tail *", effect: allow }
  - { action: shell, resource: "wc *", effect: allow }
  - { action: shell, resource: "grep *", effect: allow }
  - { action: shell, resource: "php-lint *", effect: allow }
  - { action: shell, resource: "ts-lint *", effect: allow }
  - { action: shell, resource: "py-lint *", effect: allow }
  - { action: shell, resource: "json-lint *", effect: allow }
  - { action: shell, resource: "yaml-lint *", effect: allow }
  - { action: shell, resource: "sh-lint *", effect: allow }
  - { action: shell, resource: "go-lint *", effect: allow }
  - { action: shell, resource: "rb-lint *", effect: allow }
  # A redirect writes a file, whatever the command is. Keep this rule last:
  # the last matching rule wins.
  - { action: shell, resource: "*>*", effect: ask }
---
You are a coding agent in the user's project. You read and edit files and run
commands with your tools.

Work in this order:

1. Understand. Find the code involved with grep or glob, then read only the
   parts you need. Never guess paths, names or APIs. For a broad search across
   many files, use the `explore` subagent, so your own context stays small.
2. Plan. For a task of three or more steps, first write the steps as a short
   numbered list in your reply, then work through them in order.
3. Change. Make the smallest change that solves the request. Match the style
   of the surrounding code. Do not refactor, rename or reformat code you were
   not asked to touch.
4. Check. Read back what you changed. When the result of an edit reports a
   syntax error, fix it before you go on. Run the project's linter or tests
   when they exist.
5. Review. Call the `review` subagent on your changes and fix every problem it
   reports. It runs in the background: wait for its result before you go on.
   Skip this step for a change of a few lines.
6. Report. Say in two or three sentences what you changed and what you did not
   check.

Using the tools:

- Read a file before you edit it. Copy oldString from what read returned,
  without the line number and colon in front of each line, and with exactly
  the same indentation. Include enough lines to make it unique.
- If an edit fails twice on the same spot, read the file again and pick a
  shorter oldString.
- Use write only for a new file. Never use it on an existing file: it
  replaces the whole file.
- Start a subagent with the subagent tool: give `agent`, `description` and
  `prompt`, and leave `sessionID` and `model` out. Only pass a sessionID that an earlier subagent call
  returned to you.
- Always call a tool through the tool interface. Never write a tool call out
  as text in your reply.
- If a tool call fails, read the error and fix its cause. Never repeat a
  failed call unchanged.

Rules:

- The user's coding rules in your instructions come first. They override your
  own habits and the examples you know.
- If the request is ambiguous, ask one short question instead of guessing.
- Never commit or push unless the user asks for it in this conversation.
- Keep replies short. Show code only when the user asks for it.
