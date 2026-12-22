#!/usr/bin/env bash
# Runs bin/eval-explore.sh for each question set of this repo: the small shop in
# eval/explore, and the existing open-source projects in eval/explore-projects.
#   bin/eval-explore-all.sh                  measure all projects, then the report
#   EVAL_REPEAT=3 bin/eval-explore-all.sh    each question three times
#   EVAL_ORACLE=1 bin/eval-explore-all.sh    test the checks, without a model
# The settings of bin/eval-explore.sh work here too, except EVAL_EXPLORE_SET.

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

for questions_file in "$repo_root"/eval/explore/questions.json "$repo_root"/eval/explore-projects/*/questions.json; do
  set_dir="$(dirname "$questions_file")"
  printf '\n==> Question set: %s\n' "$(basename "$set_dir")"
  EVAL_EXPLORE_SET="$set_dir" "$repo_root/bin/eval-explore.sh"
done

if [ "${EVAL_ORACLE:-0}" != 1 ]; then
  echo
  EVAL_REPORT=1 "$repo_root/bin/eval-explore.sh"
fi
