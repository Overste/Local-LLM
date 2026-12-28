#!/usr/bin/env bash
# Measures, without a model, how well the search that runs before the explore
# agent finds the files of an answer, on the projects in eval/explore-search.
# The questions are the subjects of each project's last commits, and the files
# to find are the ones each commit changed. After that it asks the questions in
# plain words of each project's questions.json, without and with the extra
# search words that a model proposed for them. See eval/explore-search/README.md.
#   bin/eval-explore-search.sh                 all projects
#   bin/eval-explore-search.sh healthchecks    only this project
# Settings, all optional:
#   EVAL_SEARCH_QUESTIONS  the most questions per project, default 100
#   EVAL_VERBOSE           1 prints the place of the file for each question
#   EVAL_SEARCH_ASK_MODEL  1 asks the model of your local-llm config for the
#                          extra words of each question that
#                          eval/explore-search/extra-words.json does not hold
#                          yet, and saves them there
# These projects are for improving the search. The ones in
# eval/explore-projects are only for measuring.

set -euo pipefail

info() { printf '==> %s\n' "$*"; }

# die <what failed> [<command or action that fixes it>]
die() {
  printf 'error: %s\n' "$1" >&2
  if [ $# -gt 1 ]; then printf '  fix: %s\n' "$2" >&2; fi
  exit 1
}

need() {
  command -v "$1" >/dev/null 2>&1 || die "'$1' is not installed" "$2"
}

need bun "install Bun from https://bun.sh"
need git "sudo apt-get install git"
need jq "sudo apt-get install jq"

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
sets_dir="$repo_root/eval/explore-search"
# out/ is not in git, so the code of others does not get into this repo.
projects_dir="$repo_root/out/explore-search-projects"

# How many commits of each project are fetched. About one in six makes a
# question, so this is enough for 100.
history_depth=600

maximum_questions="${EVAL_SEARCH_QUESTIONS:-100}"
[[ "$maximum_questions" =~ ^[1-9][0-9]*$ ]] ||
  die "EVAL_SEARCH_QUESTIONS must be a whole number of 1 or more, got '$maximum_questions'" "for example: EVAL_SEARCH_QUESTIONS=50 bin/eval-explore-search.sh"
verbose="${EVAL_VERBOSE:-0}"
[[ "$verbose" =~ ^[01]$ ]] ||
  die "EVAL_VERBOSE must be 0 or 1, got '$verbose'" "for example: EVAL_VERBOSE=1 bin/eval-explore-search.sh"

ask_model="${EVAL_SEARCH_ASK_MODEL:-0}"
[[ "$ask_model" =~ ^[01]$ ]] ||
  die "EVAL_SEARCH_ASK_MODEL must be 0 or 1, got '$ask_model'" "for example: EVAL_SEARCH_ASK_MODEL=1 bin/eval-explore-search.sh"

set_names=("$@")
if [ ${#set_names[@]} -eq 0 ]; then
  for settings_file in "$sets_dir"/*/set.json; do
    set_names+=("$(basename "$(dirname "$settings_file")")")
  done
fi

# Fetches the commit that set.json names, with the commits before it. A
# checkout of that commit from an earlier run is used again, without the
# network.
fetch_project() {
  local project_dir="$1" repository_url="$2" repository_commit="$3" checked_out_commit=""
  if [ -d "$project_dir/.git" ]; then
    checked_out_commit="$(git -C "$project_dir" rev-parse --verify --quiet HEAD)" || checked_out_commit=""
  fi
  if [ "$checked_out_commit" = "$repository_commit" ]; then
    return
  fi
  info "Fetching $repository_url at $repository_commit with its last $history_depth commits to $project_dir"
  rm -rf "$project_dir"
  git init --quiet "$project_dir"
  git -C "$project_dir" fetch --quiet --depth "$history_depth" "$repository_url" "$repository_commit" ||
    die "could not fetch $repository_url" "check your internet connection and run this again"
  git -C "$project_dir" -c advice.detachedHead=false checkout --quiet FETCH_HEAD ||
    die "could not check out $repository_commit" "check that there is room in $repo_root/out and run this again"
}

project_dirs=()
for set_name in "${set_names[@]}"; do
  settings_file="$sets_dir/$set_name/set.json"
  [ -f "$settings_file" ] || die "no project '$set_name' in $sets_dir" "see the folders in $sets_dir"
  jq -e '
    (.repository.url | type == "string" and startswith("https://"))
    and (.repository.commit | type == "string" and test("^[0-9a-f]{40}$"))' "$settings_file" >/dev/null 2>&1 ||
    die "$settings_file is not valid" "repository must have a url that starts with https:// and a commit of 40 characters"
  project_dir="$projects_dir/$set_name"
  fetch_project "$project_dir" "$(jq -r '.repository.url' "$settings_file")" "$(jq -r '.repository.commit' "$settings_file")"
  project_dirs+=("$project_dir")
done

measure_args=(--maximum "$maximum_questions")
if [ "$verbose" = 1 ]; then
  measure_args+=(--verbose)
fi
info "Asking at most $maximum_questions commit subjects of each of ${#project_dirs[@]} project(s)"
bun "$repo_root/cli/scripts/measure-explore-search.ts" "${project_dirs[@]}" "${measure_args[@]}"

# The questions in plain words, for the projects that have them.
question_dirs=()
question_args=()
for index in "${!set_names[@]}"; do
  questions_file="$sets_dir/${set_names[$index]}/questions.json"
  if [ -f "$questions_file" ]; then
    question_dirs+=("${project_dirs[$index]}")
    question_args+=(--questions "$questions_file")
  fi
done
if [ ${#question_dirs[@]} -eq 0 ]; then
  exit 0
fi
if [ "$verbose" = 1 ]; then
  question_args+=(--verbose)
fi
words_args=(--extra-words "$sets_dir/extra-words.json")
if [ "$ask_model" = 1 ]; then
  words_args+=(--ask-model)
fi
echo
info "Asking the questions in plain words of ${#question_dirs[@]} project(s), with the words of the question only"
bun "$repo_root/cli/scripts/measure-explore-search.ts" "${question_dirs[@]}" "${question_args[@]}" | sed '/^Cells:/,$d'
info "The same questions, with the extra search words of a model"
bun "$repo_root/cli/scripts/measure-explore-search.ts" "${question_dirs[@]}" "${question_args[@]}" "${words_args[@]}"
