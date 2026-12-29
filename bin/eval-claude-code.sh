#!/usr/bin/env bash
# Measures whether explore_code helps Claude Code. It asks Claude Code 24
# questions about two existing projects, each question three times:
#   none          Claude Code searches and reads the files itself
#   explore_code  it also has explore_code, as `local-llm mcp` serves it
#   search        it also has explore_code as `local-llm mcp --search-only`
#                 serves it: the found code, without the local model
# and compares the right answers and the tokens. See eval/claude-code/README.md.
#   bin/eval-claude-code.sh                          all 72 sessions
#   bin/eval-claude-code.sh --questions page-sizes   try it with one question
#   bin/eval-claude-code.sh --report                 the results so far
# Options:
#   --sets <names>       linkding,umami (default both)
#   --questions <ids>    only these questions
#   --variants <names>   of none,explore_code,search (default all)
#   --repeat <n>         how often each question is asked, default 1
#   --model <model>      the model of Claude Code, default sonnet
# These sessions use your Claude subscription. When it stops, such as at a usage
# limit or with Ctrl-C, the same command goes on where it stopped.
# Stop your own `local-llm mcp` first: both use port 8765. It needs Claude Code,
# signed in, in this terminal, and runs on Linux, macOS or WSL.

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if ! command -v bun >/dev/null 2>&1; then
  printf "error: 'bun' is not installed\n  fix: install Bun from https://bun.sh\n" >&2
  exit 1
fi
exec bun "$repo_root/cli/scripts/measure-claude-code.ts" "$@"
