#!/usr/bin/env bash
# Measures whether the build agent of OpenCode changes code better when it gets
# the code that the search of the project finds. It gives the agent 10 small
# tasks in three existing projects, each task three times in two ways:
#   without_code  only the task, as you would type it
#   with_code     first the code that the search finds, then the task
# and compares the solved tasks. See eval/build-agent/README.md.
#   bin/eval-build-agent-tasks.sh                        all 60 runs
#   bin/eval-build-agent-tasks.sh --tasks video-formats  try it with one task
#   bin/eval-build-agent-tasks.sh --report               the results so far
#   bin/eval-build-agent-tasks.sh --check-tasks          test the tasks, without
#                                                        a model
# Options:
#   --tasks <ids>   only these tasks
#   --variants <names>  without_code,with_code (default both)
#   --repeat <n>    how often each task is done in each way, default 3
#   --require-gpu   stop when a part of the model runs on the CPU (Ollama)
# It uses the local model of your local-llm config, and nothing online except
# to fetch the three projects once. After Ctrl-C, the same command goes on where
# it stopped. It runs on Linux, macOS or WSL.

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if ! command -v bun >/dev/null 2>&1; then
  printf "error: 'bun' is not installed\n  fix: install Bun from https://bun.sh\n" >&2
  exit 1
fi
exec bun "$repo_root/cli/scripts/measure-build-agent-tasks.ts" "$@"
