#!/usr/bin/env bash
# Runs bin/eval-explore.sh for several question sets of this repo: the small
# shop in eval/explore, and the existing open-source projects in
# eval/explore-projects.
#   bin/eval-explore-all.sh                  measure all sets, then the report
#   bin/eval-explore-all.sh linkding umami   only these sets; the shop is explore
#   EVAL_HINTS="0 source" bin/eval-explore-all.sh    each set without hints, then
#                                            each set with the source named
#   EVAL_REPEAT=3 bin/eval-explore-all.sh    each question three times
#   EVAL_ORACLE=1 bin/eval-explore-all.sh    test the checks, without a model
# The settings of bin/eval-explore.sh work here too, except EVAL_EXPLORE_SET.
# EVAL_HINTS may hold several of its values, split on spaces.

set -euo pipefail

# die <what failed> [<command or action that fixes it>]
die() {
  printf 'error: %s\n' "$1" >&2
  if [ $# -gt 1 ]; then printf '  fix: %s\n' "$2" >&2; fi
  exit 1
}

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
oracle_mode="${EVAL_ORACLE:-0}"

all_set_dirs=()
for questions_file in "$repo_root"/eval/explore/questions.json "$repo_root"/eval/explore-projects/*/questions.json; do
  all_set_dirs+=("$(dirname "$questions_file")")
done

# Everything is checked before the first run: a run takes many minutes.
set_dirs=()
if [ $# -eq 0 ]; then
  set_dirs=("${all_set_dirs[@]}")
fi
for wanted_name in "$@"; do
  found_dir=""
  known_names=""
  for set_dir in "${all_set_dirs[@]}"; do
    set_name="$(basename "$set_dir")"
    known_names="$known_names $set_name"
    if [ "$set_name" = "$wanted_name" ]; then
      found_dir="$set_dir"
    fi
  done
  [ -n "$found_dir" ] || die "unknown question set '$wanted_name'" "use one or more of:$known_names"
  set_dirs+=("$found_dir")
done

read -r -a hints_values <<<"${EVAL_HINTS:-0}"
if [ ${#hints_values[@]} -eq 0 ]; then
  hints_values=(0)
fi
for hints in "${hints_values[@]}"; do
  [[ "$hints" =~ ^(0|1|source)$ ]] ||
    die "EVAL_HINTS may hold 0, 1 and source, got '$hints'" "for example: EVAL_HINTS=\"0 source\" bin/eval-explore-all.sh"
done
# The test of the checks covers the hints of each question already.
if [ "$oracle_mode" = 1 ]; then
  hints_values=(0)
fi

for hints in "${hints_values[@]}"; do
  for set_dir in "${set_dirs[@]}"; do
    printf '\n==> Question set: %s, EVAL_HINTS=%s\n' "$(basename "$set_dir")" "$hints"
    EVAL_HINTS="$hints" EVAL_EXPLORE_SET="$set_dir" "$repo_root/bin/eval-explore.sh"
  done
done

if [ "$oracle_mode" != 1 ]; then
  echo
  EVAL_REPORT=1 "$repo_root/bin/eval-explore.sh"
fi
