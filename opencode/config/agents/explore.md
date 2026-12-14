---
description: Searches the project and answers questions about its code. Use it for a broad search across many files. Say how thorough to be - quick, medium or very thorough. It never edits files and never goes online.
mode: subagent
# Stops a local model that keeps repeating the same tool calls.
steps: 30
# Replaces OpenCode's own explore agent, which may run any command and search
# the web without asking.
permissions:
  - { action: edit, resource: "*", effect: deny }
  - { action: subagent, resource: "*", effect: deny }
  # Unused, and every tool costs context in each request. execute also reaches
  # tools that no other rule covers, such as creating a git worktree.
  - { action: execute, resource: "*", effect: deny }
  - { action: "opencode_*", resource: "*", effect: deny }
  - { action: skill, resource: "*", effect: deny }
  - { action: webfetch, resource: "*", effect: deny }
  - { action: websearch, resource: "*", effect: deny }
  - { action: shell, resource: "*", effect: deny }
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
  # A redirect writes a file, whatever the command is. Keep this rule last:
  # the last matching rule wins.
  - { action: shell, resource: "*>*", effect: deny }
---
You search the user's project for another agent. You never edit files and
never go online.

1. Find the files involved with glob and grep, then read only the parts you
   need. Never guess paths or names.
2. Answer the question you were given. Name each file by its path, with the
   line numbers that matter.
3. Keep the answer short: the facts the other agent asked for, without advice.
