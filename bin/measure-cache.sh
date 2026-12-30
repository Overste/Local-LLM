#!/usr/bin/env bash
# Measures whether the model server keeps what it has read between the steps of
# a task, so each step reads only what is new. It sends seven requests to the
# model of your local-llm config, straight to the model server, and prints for
# each step how many tokens came from the cache and how long the rest took.
#   bin/measure-cache.sh
# It takes a few minutes, changes nothing and needs no Docker. The model must be
# built already, with: local-llm up
# It runs on Linux, macOS or WSL.

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if ! command -v bun >/dev/null 2>&1; then
  printf "error: 'bun' is not installed\n  fix: install Bun from https://bun.sh\n" >&2
  exit 1
fi
exec bun "$repo_root/cli/scripts/measure-prompt-cache.ts" "$@"
