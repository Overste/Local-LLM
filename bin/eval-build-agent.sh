#!/usr/bin/env bash
# Measures whether the build agent of OpenCode answers better when it gets the
# code that a search of the project finds. It asks the agent 36 questions
# about two existing projects, each question twice in two ways:
#   without_code  only the question, as you would type it
#   plugin        the same, and the plugin found-code.ts adds the found code
# and compares the right answers and the time. See eval/build-agent/README.md.
#   bin/eval-build-agent.sh                          all 144 runs
#   bin/eval-build-agent.sh --questions page-sizes   try it with one question
#   bin/eval-build-agent.sh --report                 the results so far
# Options:
#   --sets <names>      linkding,umami (default both)
#   --questions <ids>   only these questions
#   --variants <names>  without_code,plugin (default both), or with_code, where
#                       this script puts the code before the question itself
#   --repeat <n>        how often each question is asked in each way, default 2
#   --require-gpu       stop when a part of the model runs on the CPU (Ollama)
# It uses the local model of your local-llm config, and nothing online except
# to fetch the two projects once. After Ctrl-C, the same command goes on where
# it stopped. It runs on Linux, macOS or WSL.

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if ! command -v bun >/dev/null 2>&1; then
  printf "error: 'bun' is not installed\n  fix: install Bun from https://bun.sh\n" >&2
  exit 1
fi
exec bun "$repo_root/cli/scripts/measure-build-agent.ts" "$@"
