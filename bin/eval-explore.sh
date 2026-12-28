#!/usr/bin/env bash
# Asks `local-llm mcp` a fixed set of questions about a small Symfony project,
# the way an online LLM does with the explore_code tool, and reports how long
# each answer took and whether it holds the facts it should. It measures the
# MCP server as a whole, so a change to the server, such as a container that
# keeps running, shows in the same numbers.
#   bin/eval-explore.sh                          all questions in eval/explore
#   bin/eval-explore.sh vat-germany refunds      only these questions
#   EVAL_REPEAT=3 bin/eval-explore.sh            each question three times
#                                                (default: until the result is clear)
#   EVAL_HINTS=1 bin/eval-explore.sh             pass each question's hints
#   EVAL_HINTS=source bin/eval-explore.sh        name the file and lines of each answer
#   EVAL_SIZE=l bin/eval-explore.sh              the project made about 100 times larger
#   EVAL_ORACLE=1 bin/eval-explore.sh            test the checks, without a model
#   EVAL_REPORT=1 bin/eval-explore.sh            a table of the results so far
# Settings, all optional:
#   LOCAL_LLM_BIN      the CLI, default bin/local-llm of this repository, which
#                      needs Bun. Set it to measure another one, such as a
#                      released executable. It may hold a command with
#                      arguments. It is split on spaces, so a path with spaces
#                      is not supported.
#   EVAL_REPEAT        how often each question is asked: a number, or auto to
#                      ask all questions round after round until the result is
#                      clear. Default the repeat of the set's set.json, or else
#                      auto. auto asks at least 2 rounds and stops when the 95%
#                      interval of the share of right answers is at most
#                      EVAL_TARGET_WIDTH points wide, or after EVAL_MAX_REPEAT
#                      rounds
#   EVAL_TARGET_WIDTH  with auto: the widest interval that counts as clear, in
#                      percentage points, default 20, such as 60-80%
#   EVAL_MAX_REPEAT    with auto: the most rounds, default 10
#   EVAL_HINTS         1 passes the hints of each question that has them to
#                      explore_code, as an online LLM can; default 0, none.
#                      source passes, instead of those hints, the question's
#                      source file and the lines in it that hold the answer.
#                      The model then only has to read: its score is the most
#                      that a better search can reach
#   EVAL_SIZE          the size of the project: s as it is (default), m with
#                      about 300 files added, l with about 3,000, see
#                      cli/src/explore-grow.ts. The questions stay the same, so
#                      the report shows how the answers change with the size.
#                      m and l also add the files of the set's decoys folder,
#                      if it has one: files that look like an answer but are
#                      not. m and l need Bun. Measure all three with:
#                      for size in s m l; do EVAL_SIZE=$size bin/eval-explore.sh; done
#   EVAL_KV_CACHE      the KV cache type of the model server, for the kv_cache
#                      column, default n/a
#   EVAL_RESULTS       the results file, default out/explore-results.tsv
#   EVAL_EXPLORE_SET   a folder with questions.json and an optional set.json,
#                      default eval/explore. Copy eval/explore-template to
#                      start a set for your own project, or name one of the
#                      existing projects in eval/explore-projects. Without
#                      questions.json, the eval proposes questions from the
#                      project's code, and stops so you can read them.
# set.json, all fields optional:
#   project            the project the questions are about, absolute or
#                      relative to the set folder, default project
#   repository         instead of project: the url and the full commit of a
#                      public git repository, fetched once to
#                      out/explore-projects/<name of the set folder>
#   exclude            folders and files to leave out of the copy of the
#                      project, as tar --exclude matches them, default none
#   repeat             how often each question is asked, a number or auto,
#                      default auto, see EVAL_REPEAT
#   propose.perKind    without questions.json: the most proposed questions of
#                      each kind, or auto for more in a project with more
#                      routes, tables and other facts, from 2 to 10 per kind;
#                      default auto
#   propose.kinds      without questions.json: the kinds to propose, default
#                      all, see cli/src/explore-propose.ts
# The eval starts its own `local-llm mcp`, so the results name the commit of
# the server that answered. Stop your own one first: both use port 8765.
# Every answer is added to the results file. Each attempt keeps the MCP
# response and the answer in out/explore-runs/<run>/<question>.<try>/.
# It runs on Linux, macOS or WSL, where the host path of a folder equals its
# path in the container.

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

need curl "sudo apt-get install curl"
need git "sudo apt-get install git"
need jq "sudo apt-get install jq"
need tar "sudo apt-get install tar"

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
results_file="${EVAL_RESULTS:-$repo_root/out/explore-results.tsv}"
set_dir="${EVAL_EXPLORE_SET:-$repo_root/eval/explore}"
questions_file="$set_dir/questions.json"
settings_file="$set_dir/set.json"

# The address in cli/src/commands/mcp.ts.
mcp_url="http://127.0.0.1:8765/mcp"
# The client timeout that `local-llm mcp` prints for Claude Code, plus a little
# for the queue: the server stops the agent after 4 minutes.
request_timeout_seconds=330

# An awk function that gives the 95% Wilson interval of <passed> of <total> runs,
# such as "50-86%": the range the real share of right answers lies in. The same
# as in bin/eval.sh.
wilson_awk='
function wilson(passed, total,    z, rate, denominator, center, margin) {
  z = 1.96
  rate = passed / total
  denominator = 1 + z * z / total
  center = (rate + z * z / (2 * total)) / denominator
  margin = z * sqrt(rate * (1 - rate) / total + z * z / (4 * total * total)) / denominator
  return sprintf("%.0f-%.0f%%", 100 * (center - margin), 100 * (center + margin))
}

# The width of that interval in percentage points, rounded up, such as 36 for
# 50-86%.
function wilson_width(passed, total,    z, rate, denominator, margin, width) {
  z = 1.96
  rate = passed / total
  denominator = 1 + z * z / total
  margin = z * sqrt(rate * (1 - rate) / total + z * z / (4 * total * total)) / denominator
  width = 200 * margin
  if (width > int(width)) {
    width = int(width) + 1
  }
  return width
}'

# The report needs no model and no local-llm, only the results file. A column
# holds the answers of one model, context, KV cache, sampling and harness
# commit: the commit tells a change to the MCP server apart.
if [ "${EVAL_REPORT:-0}" = 1 ]; then
  [ -s "$results_file" ] || die "no results in $results_file" "run bin/eval-explore.sh first, or set EVAL_RESULTS to your results file"
  # Prints the table of one set: each set has its own questions.
  report_set() {
    awk -F '\t' -v wanted_set="$1" "$wilson_awk"'
    # The median of values[1..count], after an insertion sort: the awk on macOS
    # has no sort function.
    function median(values, count,    i, j, value) {
      for (i = 2; i <= count; i++) {
        value = values[i]
        j = i - 1
        while (j >= 1 && values[j] > value) {
          values[j + 1] = values[j]
          j--
        }
        values[j + 1] = value
      }
      if (count % 2 == 1) {
        return values[(count + 1) / 2]
      }
      return (values[count / 2] + values[count / 2 + 1]) / 2
    }

    # The median of one measure of a column, in the printf format given, or "-".
    function column_median(column, measure, format,    i, count) {
      count = measure_count[column, measure]
      if (count == 0) {
        return "-"
      }
      delete values
      for (i = 1; i <= count; i++) {
        values[i] = measure_values[column, measure, i]
      }
      return sprintf(format, median(values, count))
    }

    function add_measure(column, measure, value) {
      measure_count[column, measure]++
      measure_values[column, measure, measure_count[column, measure]] = value
    }

    NR == 1 {
      for (i = 1; i <= NF; i++) {
        field[$i] = i
      }
      next
    }
    {
      # A row from before the set column is about eval/explore.
      set_name = "explore"
      if ("set" in field && $field["set"] != "") {
        set_name = $field["set"]
      }
      if (set_name != wanted_set) {
        next
      }
      question = $field["question"]
      column = $field["model"] " " $field["context"] " " $field["kv_cache"] " " $field["sampling"] " " $field["harness_commit"]
      # A row from before the hints column was asked without hints.
      if ("hints" in field && $field["hints"] == "yes") {
        column = column " hints"
      }
      if ("hints" in field && $field["hints"] == "source") {
        column = column " source-given"
      }
      # A row from before the size column was asked about the project as it is.
      size = "s"
      if ("size" in field && $field["size"] != "") {
        size = $field["size"]
      }
      column = column " size=" size
      if (!(column in column_number)) {
        column_count++
        column_number[column] = column_count
        column_name[column_count] = column
      }
      if (!(question in question_number)) {
        question_count++
        question_number[question] = question_count
        question_name[question_count] = question
      }
      runs[question, column]++
      column_runs[column]++
      if ($field["result"] == "PASS") {
        correct[question, column]++
        column_correct[column]++
      }
      if ($field["names_source"] == "yes") {
        column_sources[column]++
      }
      if ($field["names_source"] != "n/a") {
        column_source_questions[column]++
      }
      # A row from before the code_holds_answer column came without code.
      if ("code_holds_answer" in field && ($field["code_holds_answer"] == "yes" || $field["code_holds_answer"] == "no")) {
        column_code_runs[column]++
        if ($field["result"] == "PASS" || $field["code_holds_answer"] == "yes") {
          column_right_or_in_code[column]++
        }
      }
      add_measure(column, "seconds", $field["seconds"])
      # A row from before the overhead column has none.
      if ("overhead_seconds" in field && $field["overhead_seconds"] != "") {
        add_measure(column, "overhead_seconds", $field["overhead_seconds"])
      }
      add_measure(column, "tool_calls", $field["tool_calls"])
      if ($field["peak_prompt_tokens"] != "n/a") {
        add_measure(column, "peak_prompt_tokens", $field["peak_prompt_tokens"])
      }
      if ("project_files" in field && $field["project_files"] != "") {
        add_measure(column, "project_files", $field["project_files"])
      }
    }

    END {
      label_width = length("median peak prompt tokens")
      if (label_width < length("right, or in the code")) {
        label_width = length("right, or in the code")
      }
      for (q = 1; q <= question_count; q++) {
        if (length(question_name[q]) > label_width) {
          label_width = length(question_name[q])
        }
      }
      printf "%-" label_width "s", "question"
      for (c = 1; c <= column_count; c++) {
        width[c] = length(column_name[c])
        if (width[c] < 12) {
          width[c] = 12
        }
        printf "  %-" width[c] "s", column_name[c]
      }
      printf "\n"

      for (q = 1; q <= question_count; q++) {
        printf "%-" label_width "s", question_name[q]
        for (c = 1; c <= column_count; c++) {
          key = question_name[q] SUBSEP column_name[c]
          cell = "-"
          if (runs[key] > 0) {
            cell = (correct[key] + 0) "/" runs[key]
          }
          printf "  %-" width[c] "s", cell
        }
        printf "\n"
      }

      printf "%-" label_width "s", "total"
      for (c = 1; c <= column_count; c++) {
        column = column_name[c]
        cell = (column_correct[column] + 0) "/" column_runs[column] " " wilson(column_correct[column] + 0, column_runs[column])
        printf "  %-" width[c] "s", cell
      }
      printf "\n"

      printf "%-" label_width "s", "names its source"
      for (c = 1; c <= column_count; c++) {
        column = column_name[c]
        cell = (column_sources[column] + 0) "/" (column_source_questions[column] + 0)
        printf "  %-" width[c] "s", cell
      }
      printf "\n"

      printf "%-" label_width "s", "right, or in the code"
      for (c = 1; c <= column_count; c++) {
        column = column_name[c]
        cell = "-"
        if (column_code_runs[column] > 0) {
          cell = (column_right_or_in_code[column] + 0) "/" column_code_runs[column]
        }
        printf "  %-" width[c] "s", cell
      }
      printf "\n"

      printf "%-" label_width "s", "median seconds"
      for (c = 1; c <= column_count; c++) {
        printf "  %-" width[c] "s", column_median(column_name[c], "seconds", "%.0f")
      }
      printf "\n"

      printf "%-" label_width "s", "overhead seconds"
      for (c = 1; c <= column_count; c++) {
        printf "  %-" width[c] "s", column_median(column_name[c], "overhead_seconds", "%.1f")
      }
      printf "\n"

      printf "%-" label_width "s", "median tool calls"
      for (c = 1; c <= column_count; c++) {
        printf "  %-" width[c] "s", column_median(column_name[c], "tool_calls", "%.0f")
      }
      printf "\n"

      printf "%-" label_width "s", "median peak prompt tokens"
      for (c = 1; c <= column_count; c++) {
        printf "  %-" width[c] "s", column_median(column_name[c], "peak_prompt_tokens", "%.0f")
      }
      printf "\n"

      printf "%-" label_width "s", "project files"
      for (c = 1; c <= column_count; c++) {
        printf "  %-" width[c] "s", column_median(column_name[c], "project_files", "%.0f")
      }
      printf "\n"
    }' "$results_file"
  }

  # The names of the sets in the results, in the order they were first asked.
  mapfile -t reported_sets < <(awk -F '\t' '
    NR == 1 {
      for (i = 1; i <= NF; i++) {
        field[$i] = i
      }
      next
    }
    {
      set_name = "explore"
      if ("set" in field && $field["set"] != "") {
        set_name = $field["set"]
      }
      if (!(set_name in seen)) {
        seen[set_name] = 1
        print set_name
      }
    }' "$results_file")
  for reported_set in "${reported_sets[@]}"; do
    echo "Question set: $reported_set"
    report_set "$reported_set"
    echo
  done
  echo "Columns: model, context, KV cache, sampling, harness commit, hints if given, project size"
  echo "(EVAL_SIZE). source-given: the question named the file and lines of its answer"
  echo "(EVAL_HINTS=source). Cells: right answers of answers."
  echo "Right, or in the code: answers that are right, or that came with code which holds each fact of"
  echo "the answer, so the one who asked can still find it. Of the answers that came with code."
  echo "Median seconds and tool calls: of all answers, wrong ones and errors included."
  echo "Overhead seconds: the median time of a question that needs no work, the part of each answer"
  echo "that does not depend on the question, such as starting the container and OpenCode."
  exit 0
fi

# The name of the set in the results, such as explore or symfony-demo.
[ -d "$set_dir" ] || die "no question set at $set_dir" "set EVAL_EXPLORE_SET to a folder with questions.json"
set_name="$(basename "$(cd "$set_dir" && pwd)")"

# The settings of the set, each with its default when set.json leaves it out
# or does not exist.
settings_json="{}"
if [ -f "$settings_file" ]; then
  settings_json="$(cat "$settings_file")"
fi
jq -e '
  type == "object"
  and (.repository == null or .project == null)
  and (.repository == null or (
    (.repository.url | type == "string" and startswith("https://"))
    and (.repository.commit | type == "string" and test("^[0-9a-f]{40}$"))))
  and ((.project // "project") | type == "string" and length > 0)
  and ((.exclude // []) | type == "array" and all(.[]; type == "string" and length > 0))
  and ((.repeat // "auto") | . == "auto" or (type == "number" and . >= 1 and . == floor))
  and ((.propose.perKind // "auto") | . == "auto" or (type == "number" and . >= 1 and . == floor))
  and ((.propose.kinds // []) | type == "array" and all(.[]; type == "string"))' <<<"$settings_json" >/dev/null 2>&1 ||
  die "$settings_file is not valid" "project must be a path, or repository a url that starts with https:// and a commit of 40 characters, exclude a list of names, repeat and propose.perKind auto or whole numbers of 1 or more, propose.kinds a list of names; see eval/explore-template/README.md"
project_setting="$(jq -r '.project // "project"' <<<"$settings_json")"
repository_url="$(jq -r '.repository.url // ""' <<<"$settings_json")"
repository_commit="$(jq -r '.repository.commit // ""' <<<"$settings_json")"
if [ -n "$repository_url" ]; then
  # out/ is not in git, so the code of others does not get into this repo.
  source_project_dir="$repo_root/out/explore-projects/$set_name"
elif [[ "$project_setting" = /* ]]; then
  source_project_dir="$project_setting"
else
  source_project_dir="$set_dir/$project_setting"
fi
mapfile -t exclude_patterns < <(jq -r '(.exclude // [])[]' <<<"$settings_json")
set_repeat="$(jq -r '.repeat // "auto"' <<<"$settings_json")"
propose_per_kind="$(jq -r '.propose.perKind // "auto"' <<<"$settings_json")"
propose_kinds="$(jq -r '(.propose.kinds // []) | join(",")' <<<"$settings_json")"

# Fetches the one commit that the questions are about. A checkout of that commit
# from an earlier run is used again, without the network.
fetch_repository() {
  local checked_out_commit=""
  if [ -d "$source_project_dir/.git" ]; then
    checked_out_commit="$(git -C "$source_project_dir" rev-parse --verify --quiet HEAD)" || checked_out_commit=""
  fi
  if [ "$checked_out_commit" = "$repository_commit" ]; then
    return
  fi
  info "Fetching $repository_url at $repository_commit to $source_project_dir"
  rm -rf "$source_project_dir"
  git init --quiet "$source_project_dir"
  git -C "$source_project_dir" fetch --quiet --depth 1 "$repository_url" "$repository_commit" ||
    die "could not fetch $repository_url" "check your internet connection and run this again"
  git -C "$source_project_dir" -c advice.detachedHead=false checkout --quiet FETCH_HEAD ||
    die "could not check out $repository_commit" "check that there is room in $repo_root/out and run this again"
}

# Without questions.json, the set gets questions proposed from its project's
# code, with answers taken from the code. The eval then stops, so you read them
# first: drop what is dull and add a few of your own about how things work.
if [ ! -f "$questions_file" ]; then
  if [ -n "$repository_url" ]; then
    fetch_repository
  fi
  [ -d "$source_project_dir" ] ||
    die "no questions at $questions_file, and no project at $source_project_dir to propose them from" "set project in $settings_file, or copy eval/explore-template"
  need bun "install Bun from https://bun.sh, or run on Windows: bun cli/scripts/propose-explore-questions.ts <project> --output <set>/questions.json"
  propose_args=(--output "$questions_file" --per-kind "$propose_per_kind")
  if [ -n "$propose_kinds" ]; then
    propose_args+=(--kinds "$propose_kinds")
  fi
  info "No questions in $set_dir yet: proposing them from the code of $source_project_dir"
  bun "$repo_root/cli/scripts/propose-explore-questions.ts" "$source_project_dir" "${propose_args[@]}" ||
    die "could not propose questions" "write $questions_file yourself, see eval/explore-template/README.md"
  info "Read $questions_file, change what you like, then run bin/eval-explore.sh again"
  exit 0
fi

jq -e 'type == "array" and length > 0' "$questions_file" >/dev/null ||
  die "$questions_file is not a list of questions" "see eval/explore/questions.json for the format"

question_ids=("$@")
if [ ${#question_ids[@]} -eq 0 ]; then
  mapfile -t question_ids < <(jq -r '.[].id' "$questions_file")
fi
for question_id in "${question_ids[@]}"; do
  jq -e --arg id "$question_id" 'any(.[]; .id == $id)' "$questions_file" >/dev/null ||
    die "unknown question '$question_id'" "see the ids in $questions_file"
done


# Prints one field of a question as JSON.
question_field() {
  jq -c --arg id "$1" --arg field "$2" '.[] | select(.id == $id) | .[$field]' "$questions_file"
}

# Prints nothing for an answer that holds each expected pattern and no
# rejected one, or else the patterns that decided it. Patterns are regular
# expressions, matched without regard to case. answer_file holds the answer.
answer_problem() {
  local question_id="$1" answer_file="$2"
  jq -r --arg id "$question_id" --rawfile answer "$answer_file" '
    .[] | select(.id == $id)
    | ([.expect[] as $pattern | select($answer | test($pattern; "i") | not) | "missing /\($pattern)/"]
       + [.reject[] as $pattern | select($answer | test($pattern; "i")) | "rejected /\($pattern)/"])
    | join("; ")' "$questions_file"
}

# Prints yes when the code that came with the answer holds each expected
# pattern, so the one who asked can find the answer in it, else no. Prints n/a
# when no code came with the answer.
code_holds_answer() {
  local question_id="$1" found_code_file="$2" missing_count
  if [ ! -s "$found_code_file" ]; then
    echo "n/a"
    return
  fi
  missing_count="$(jq -r --arg id "$question_id" --rawfile code "$found_code_file" '
    .[] | select(.id == $id)
    | [.expect[] as $pattern | select($code | test($pattern; "i") | not)]
    | length' "$questions_file")"
  if [ "$missing_count" = 0 ]; then
    echo "yes"
  else
    echo "no"
  fi
}

# Prints the expected patterns that the hints in hints_file already hold, or
# nothing.
hints_problem() {
  local question_id="$1" hints_file="$2"
  jq -r --arg id "$question_id" --rawfile hints "$hints_file" '
    .[] | select(.id == $id)
    | [.expect[] as $pattern | select($hints | test($pattern; "i")) | "/\($pattern)/"]
    | join(", ")' "$questions_file"
}

# How many lines of its source file the hint of EVAL_HINTS=source names at most.
maximum_source_hint_lines=3

# Prints the hint of EVAL_HINTS=source: the question's source file and the lines
# in it that hold most of the expected patterns, or the file alone when no line
# holds one. Prints nothing for a question without a source file.
source_hint() {
  local question_id="$1" searched_project_dir="$2" source line_numbers
  source="$(question_field "$question_id" source | jq -r '. // ""')"
  if [ -z "$source" ] || [ ! -f "$searched_project_dir/$source" ]; then
    return
  fi
  line_numbers="$(jq -r --arg id "$question_id" --rawfile content "$searched_project_dir/$source" \
    --argjson maximum "$maximum_source_hint_lines" '
    (.[] | select(.id == $id) | .expect) as $patterns
    | [$content | split("\n") | to_entries[]
       | .value as $line
       | {number: (.key + 1), matched: ([$patterns[] | select(. as $pattern | $line | test($pattern; "i"))] | length)}
       | select(.matched > 0)]
    | sort_by(-.matched) | .[0:$maximum] | map(.number) | sort | map(tostring) | join(", ")' "$questions_file")"
  if [ -z "$line_numbers" ]; then
    printf 'The answer is in the file %s.\n' "$source"
  else
    printf 'The answer is in the file %s, at or near line(s) %s.\n' "$source" "$line_numbers"
  fi
}

# Prints yes when the answer names the question's source file, no when it does
# not, and n/a for a question without one, such as one about code that does not
# exist.
names_source() {
  local question_id="$1" answer_file="$2" source
  source="$(question_field "$question_id" source | jq -r '. // ""')"
  if [ -z "$source" ]; then
    echo "n/a"
  elif grep -qF "$source" "$answer_file"; then
    echo "yes"
  else
    echo "no"
  fi
}

# Oracle mode tests the questions, not a model: each reference answer must
# pass its check and name its source, and a wrong answer must fail it. A check
# that a right answer cannot pass makes each model look worse than it is.
if [ "${EVAL_ORACLE:-0}" = 1 ]; then
  problems=0
  scratch_dir="$(mktemp -d)"
  trap 'rm -rf "$scratch_dir"' EXIT
  printf '%s\n' "PaymentRefunder in src/Service/PaymentRefunder.php does it." >"$scratch_dir/wrong.txt"
  info "Checking ${#question_ids[@]} question(s) without a model"
  printf '%-24s %-9s %-7s %-7s  %s\n' question reference source wrong reason
  for question_id in "${question_ids[@]}"; do
    question_field "$question_id" reference | jq -r '. // ""' >"$scratch_dir/reference.txt"
    reference_problem="$(answer_problem "$question_id" "$scratch_dir/reference.txt")"
    reference_result=PASS
    if [ -n "$reference_problem" ]; then
      reference_result=FAIL
    fi
    reference_source="$(names_source "$question_id" "$scratch_dir/reference.txt")"
    wrong_result=FAIL
    if [ -z "$(answer_problem "$question_id" "$scratch_dir/wrong.txt")" ]; then
      wrong_result=PASS
    fi

    # Hints are what the one who asks already knows. A hint that holds an
    # expected fact hands the model the answer.
    question_field "$question_id" hints | jq -r '. // ""' >"$scratch_dir/hints.txt"
    hints_giving_answer=""
    if [ -s "$scratch_dir/hints.txt" ]; then
      hints_giving_answer="$(hints_problem "$question_id" "$scratch_dir/hints.txt")"
    fi

    reason=""
    if [ -n "$hints_giving_answer" ]; then
      reason="the hints give away $hints_giving_answer"
    elif [ "$reference_result" = FAIL ]; then
      reason="the reference fails: $reference_problem"
    elif [ "$reference_source" = no ]; then
      reason="the reference does not name its source"
    elif [ "$reference_source" = yes ] && [ -d "$source_project_dir" ] &&
      [ ! -f "$source_project_dir/$(question_field "$question_id" source | jq -r '.')" ]; then
      reason="the project has no such source file"
    elif [ "$wrong_result" = PASS ]; then
      reason="a wrong answer passes"
    fi
    if [ -n "$reason" ]; then
      problems=$((problems + 1))
    fi
    printf '%-24s %-9s %-7s %-7s  %s\n' "$question_id" "$reference_result" "$reference_source" "$wrong_result" "$reason"
  done
  echo
  if [ "$problems" -gt 0 ]; then
    die "the check of $problems question(s) does not tell a right answer from a wrong one" "fix expect, reject, source, reference or hints of each question above with a reason"
  fi
  info "Each reference passes its check and names its source, and a wrong answer fails"
  exit 0
fi

if [ -n "$repository_url" ]; then
  fetch_repository
fi
[ -d "$source_project_dir" ] ||
  die "no project at $source_project_dir" "set project in $settings_file to your project's folder; in WSL a Windows folder is under /mnt/c/"

# Without LOCAL_LLM_BIN, the CLI and its container files come from this checkout,
# so they belong to the harness commit in the results.
local_llm=("$repo_root/bin/local-llm")
if [ -n "${LOCAL_LLM_BIN:-}" ]; then
  read -r -a local_llm <<<"$LOCAL_LLM_BIN"
fi
need "${local_llm[0]}" "set LOCAL_LLM_BIN to the local-llm executable, or leave it out to run the CLI of this repository"
# bin/local-llm embeds the container files itself. "bun cli/src/main.ts" does
# not, and would measure the ones of an older checkout.
if [ "${local_llm[0]}" = bun ] && [[ "${local_llm[1]:-}" == *cli/src/main.ts ]]; then
  info "Building the container files into the CLI: bun run generate"
  (cd "$repo_root/cli" && bun run --silent generate >/dev/null) ||
    die "bun run generate failed" "cd cli && bun install && bun run generate"
fi

repeat_setting="${EVAL_REPEAT:-$set_repeat}"
[[ "$repeat_setting" =~ ^([1-9][0-9]*|auto)$ ]] ||
  die "EVAL_REPEAT must be auto or a whole number of 1 or more, got '$repeat_setting'" "for example: EVAL_REPEAT=3 bin/eval-explore.sh"
target_width="${EVAL_TARGET_WIDTH:-20}"
[[ "$target_width" =~ ^[1-9][0-9]*$ ]] ||
  die "EVAL_TARGET_WIDTH must be a whole number of percentage points, got '$target_width'" "for example: EVAL_TARGET_WIDTH=20 bin/eval-explore.sh"
maximum_rounds="${EVAL_MAX_REPEAT:-10}"
[[ "$maximum_rounds" =~ ^[1-9][0-9]*$ ]] ||
  die "EVAL_MAX_REPEAT must be a whole number of 1 or more, got '$maximum_rounds'" "for example: EVAL_MAX_REPEAT=10 bin/eval-explore.sh"
# With auto, the eval asks at least this many rounds: one round says little
# about a model whose answers differ from try to try.
minimum_rounds=2
if [ "$repeat_setting" = auto ]; then
  if [ "$maximum_rounds" -lt "$minimum_rounds" ]; then
    minimum_rounds="$maximum_rounds"
  fi
else
  minimum_rounds="$repeat_setting"
  maximum_rounds="$repeat_setting"
fi
kv_cache="${EVAL_KV_CACHE:-n/a}"
use_hints="${EVAL_HINTS:-0}"
[[ "$use_hints" =~ ^(0|1|source)$ ]] ||
  die "EVAL_HINTS must be 0, 1 or source, got '$use_hints'" "for example: EVAL_HINTS=1 bin/eval-explore.sh"
project_size="${EVAL_SIZE:-s}"
[[ "$project_size" =~ ^[sml]$ ]] ||
  die "EVAL_SIZE must be s, m or l, got '$project_size'" "for example: EVAL_SIZE=l bin/eval-explore.sh"
if [ "$project_size" != s ]; then
  need bun "install Bun from https://bun.sh: EVAL_SIZE=$project_size makes the project larger with it"
fi
run_id="$(date +%Y%m%d-%H%M%S)"
# out/ is not in git: the answers quote the project.
runs_dir="$repo_root/out/explore-runs/$run_id"

config_json="$("${local_llm[@]}" config)" ||
  die "could not read the config from '${local_llm[*]} config'" "run: ${local_llm[*]} setup"
projects_dir="$(jq -r '.projectsDir' <<<"$config_json")"
context_tokens="$(jq -r '.model.contextTokens' <<<"$config_json")"
model_label="$(jq -r '.model.ollamaBase // .model.name' <<<"$config_json")"
server_kind="$(jq -r '.model.serverKind' <<<"$config_json")"
rules_file="$(jq -r '.rulesFile // ""' <<<"$config_json")"
override="${LOCAL_LLM_CONFIG_OVERRIDE:-none}"
sampling="$(jq -r '
  if .model.ollamaBase == null then "n/a"
  elif (.model.sampling // {}) == {} then "default"
  else .model.sampling | to_entries | map("\(.key)=\(.value)") | join(" ")
  end' <<<"$config_json")"

harness_commit="$(git -C "$repo_root" rev-parse --short HEAD)" ||
  die "could not read the commit of $repo_root" "run bin/eval-explore.sh from a git checkout of the repo"
if [ -n "$(git -C "$repo_root" status --porcelain)" ]; then
  harness_commit="$harness_commit-dirty"
fi
rules_hash="none"
if [ -n "$rules_file" ]; then
  rules_hash="$(git hash-object "$rules_file" | cut -c1-12)" ||
    die "could not read the rules file $rules_file" "fix rulesFile in the config, see: ${local_llm[*]} config"
fi

if curl -s --max-time 2 -o /dev/null "$mcp_url"; then
  die "something already answers at $mcp_url" "stop your own local-llm mcp with Ctrl-C: the eval starts its own"
fi

# The same start as bin/eval.sh: a failed build, a stopped Docker or a broken
# model server stops the eval instead of filling the results with errors.
opencode_version_output="$("${local_llm[@]}" exec require-harness opencode --version </dev/null)" ||
  die "could not start OpenCode in its container" "run: ${local_llm[*]} verify --no-agent"
opencode_version="${opencode_version_output##* v}"
info "Checking the setup first: ${local_llm[*]} verify --no-agent"
"${local_llm[@]}" verify --no-agent </dev/null ||
  die "verify found a problem in the setup, see the failed checks above" "fix it, then run: ${local_llm[*]} verify --no-agent"

# The MCP server only answers about projects in the projects folder. The agent
# only reads, but each run still gets a fresh copy, so nothing from an earlier
# run can be in it.
project_dir="$projects_dir/.local-llm-eval-explore.$$"
mkdir -p "$runs_dir" "$project_dir"
# tar can leave out folders such as vendor/, which cp cannot. Both ends run in
# the project folders, so the names in exclude match at any depth.
tar_excludes=()
# The ${name[@]+...} form keeps an empty list working under set -u in bash 4.3
# and older.
for pattern in ${exclude_patterns[@]+"${exclude_patterns[@]}"}; do
  tar_excludes+=("--exclude=$pattern")
done
info "Copying $source_project_dir to $project_dir"
tar -C "$source_project_dir" ${tar_excludes[@]+"${tar_excludes[@]}"} -cf - . | tar -C "$project_dir" -xf - ||
  die "could not copy the project $source_project_dir" "check that you may read it and that the projects folder has room"
# The copy grows, the project of the set stays as it is.
if [ "$project_size" != s ]; then
  grow_args=(--size "$project_size")
  if [ -d "$set_dir/decoys" ]; then
    grow_args+=(--decoys "$set_dir/decoys")
  fi
  info "Making the copy larger: size $project_size"
  bun "$repo_root/cli/scripts/grow-explore-project.ts" "$project_dir" "${grow_args[@]}" ||
    die "could not make the project larger" "run bin/eval-explore.sh without EVAL_SIZE, or see the error above"
fi
project_files="$(find "$project_dir" -type f | wc -l | tr -d ' ')"

mcp_log="$runs_dir/mcp.log"
"${local_llm[@]}" mcp </dev/null >"$mcp_log" 2>&1 &
mcp_pid=$!

# Ctrl-C stops the server the way a user does, so it unloads the model.
stop_mcp() {
  if kill -0 "$mcp_pid" 2>/dev/null; then
    kill -INT "$mcp_pid" 2>/dev/null || true
    wait "$mcp_pid" 2>/dev/null || true
  fi
  rm -rf "$project_dir"
}
trap stop_mcp EXIT

# Sends one JSON-RPC request and prints the response. Fails when the server
# gives no response within the timeout.
mcp_request() {
  curl -fsS --max-time "$request_timeout_seconds" -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' --data-binary "$1" "$mcp_url"
}

mcp_running() {
  kill -0 "$mcp_pid" 2>/dev/null
}

info "Starting ${local_llm[*]} mcp, its output in $mcp_log"
ping_request='{"jsonrpc":"2.0","id":0,"method":"ping"}'
waited_seconds=0
until mcp_request "$ping_request" >/dev/null 2>&1; do
  mcp_running || die "local-llm mcp stopped: $(tail -n 3 "$mcp_log")" "run ${local_llm[*]} mcp yourself to see why"
  [ "$waited_seconds" -lt 60 ] || die "local-llm mcp did not answer within 60 seconds" "see $mcp_log"
  sleep 1
  waited_seconds=$((waited_seconds + 1))
done

# With Ollama, the server loads the model after it starts to listen. The
# questions wait for that, so the load time does not count in the first one.
if [ "$server_kind" = ollama ]; then
  info "Waiting until the model is loaded"
  waited_seconds=0
  until grep -q 'is loaded' "$mcp_log"; do
    mcp_running || die "local-llm mcp stopped: $(tail -n 3 "$mcp_log")" "check that the model loads: ${local_llm[*]} verify"
    [ "$waited_seconds" -lt 600 ] || die "the model did not load within 10 minutes" "see $mcp_log"
    sleep 1
    waited_seconds=$((waited_seconds + 1))
  done
fi

initialize_request='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"eval-explore","version":"1"}}}'
mcp_request "$initialize_request" >/dev/null || die "local-llm mcp did not answer initialize" "see $mcp_log"

# Milliseconds since 1970. EPOCHREALTIME needs bash 5; older bash gets whole
# seconds from date, as the date of macOS has no %N.
now_milliseconds() {
  if [ -n "${EPOCHREALTIME:-}" ]; then
    local seconds="${EPOCHREALTIME%[.,]*}" fraction="${EPOCHREALTIME#*[.,]}"
    echo $((seconds * 1000 + 10#${fraction:0:3}))
  else
    echo $(($(date +%s) * 1000))
  fi
}

# The fixed cost of each question: a question that needs no tools and a
# one-word answer, asked three times. The first warms Ollama's prompt cache,
# so the median of the last two is what each question spends on starting the
# container and OpenCode and on reading the cached prompt. A server that keeps
# running would save most of it.
overhead_question="Reply with the single word OK. Do not use any tools."
overhead_request="$(jq -n --arg project "$project_dir" --arg question "$overhead_question" \
  '{jsonrpc: "2.0", id: 2, method: "tools/call", params: {name: "explore_code", arguments: {project: $project, question: $question}}}')"
info "Measuring the fixed cost of a question"
overhead_times=()
for overhead_try in 1 2 3; do
  started_milliseconds="$(now_milliseconds)"
  mcp_request "$overhead_request" >"$runs_dir/overhead.$overhead_try.json" ||
    die "local-llm mcp did not answer a question that needs no work" "see $mcp_log"
  overhead_times+=($(($(now_milliseconds) - started_milliseconds)))
done
overhead_seconds="$(awk -v first="${overhead_times[1]}" -v second="${overhead_times[2]}" 'BEGIN { printf "%.1f", (first + second) / 2000 }')"
info "Fixed cost of a question: $overhead_seconds seconds"

results_header="$(printf 'run\tmodel\tcontext\tquestion\tresult\tseconds\tserver_seconds\tsteps\ttool_calls\tfailed_tool_calls\toutput_tokens\tpeak_prompt_tokens\tnames_source\treason\tkv_cache\topencode_version\tharness_commit\trules_hash\tserver_kind\toverride\tsampling\toverhead_seconds\thints\tsize\tproject_files\tset\tcode_holds_answer')"
mkdir -p "$(dirname "$results_file")"
if [ ! -f "$results_file" ]; then
  printf '%s\n' "$results_header" >"$results_file"
else
  existing_header="$(head -n 1 "$results_file")"
  if [ "$existing_header" != "$results_header" ]; then
    # New columns come at the end, so the header of an older file is the start
    # of this one. It gets the names of the new columns; its rows keep theirs.
    case "$results_header" in
      "$existing_header"*)
        { printf '%s\n' "$results_header"; tail -n +2 "$results_file"; } >"$results_file.new"
        mv "$results_file.new" "$results_file"
        ;;
      *)
        die "the results file $results_file has other columns than this script writes" "set EVAL_RESULTS to a new file"
        ;;
    esac
  fi
fi

# Prints one value of how the run went, or n/a when the server did not say.
meta_value() {
  jq -r --arg key "$1" '.[$key] // "n/a"' <<<"$run_meta"
}

correct=0
request_id=2
# The hints column says how the run asked, so the report keeps a run with
# hints apart from one without, also for a question that has none.
hints_column=no
hints_note="without hints"
if [ "$use_hints" = 1 ]; then
  hints_column=yes
  hints_note="with the hints of each question that has them"
elif [ "$use_hints" = source ]; then
  hints_column=source
  hints_note="with the file and lines of each answer as the hint"
fi
repeat_note="$repeat_setting time(s) each"
if [ "$repeat_setting" = auto ]; then
  repeat_note="round after round until the 95% interval is at most $target_width points wide ($minimum_rounds to $maximum_rounds rounds)"
fi
info "Asking ${#question_ids[@]} question(s) $repeat_note about $set_name of $model_label, context $context_tokens, KV cache $kv_cache, $hints_note, project size $project_size ($project_files files)"
printf '%-24s %3s %-6s %8s %6s %6s  %s\n' question try result seconds tools source reason

# Each round asks every question once, so each question counts as often as the
# others, also when auto stops early.
answer_count=0
rounds_asked=0
for attempt in $(seq 1 "$maximum_rounds"); do
  for question_id in "${question_ids[@]}"; do
    question="$(question_field "$question_id" question | jq -r '.')"
    hints=""
    if [ "$use_hints" = 1 ]; then
      hints="$(question_field "$question_id" hints | jq -r '. // ""')"
    elif [ "$use_hints" = source ]; then
      hints="$(source_hint "$question_id" "$project_dir")"
    fi
    answer_count=$((answer_count + 1))
    attempt_dir="$runs_dir/$question_id.$attempt"
    mkdir -p "$attempt_dir"
    request_id=$((request_id + 1))
    request="$(jq -n --argjson id "$request_id" --arg project "$project_dir" --arg question "$question" --arg hints "$hints" '
      {project: $project, question: $question}
      | if $hints == "" then . else . + {hints: $hints} end
      | {jsonrpc: "2.0", id: $id, method: "tools/call", params: {name: "explore_code", arguments: .}}')"

    started_seconds="$SECONDS"
    response=""
    request_failed=0
    response="$(mcp_request "$request")" || request_failed=1
    seconds=$((SECONDS - started_seconds))
    printf '%s\n' "$response" >"$attempt_dir/response.json"

    # The first text is what the model wrote, and only that is judged. The
    # texts after it hold the code that the server's own search found. How the
    # run went comes from the server's _meta. A failed request leaves all empty.
    answer_file="$attempt_dir/answer.txt"
    jq -r '.result.content[0].text // ""' <<<"${response:-null}" >"$answer_file" 2>/dev/null || : >"$answer_file"
    found_code_file="$attempt_dir/found-code.txt"
    jq -r '[.result.content[1:][]? | select(.type == "text") | .text] | join("\n")' <<<"${response:-null}" >"$found_code_file" 2>/dev/null || : >"$found_code_file"
    run_meta="$(jq -c '.result._meta["local-llm/run"] // {}' <<<"${response:-null}" 2>/dev/null)" || run_meta="{}"
    server_seconds="$(meta_value seconds)"
    steps="$(meta_value steps)"
    tool_calls="$(meta_value toolCalls)"
    failed_tool_calls="$(meta_value failedToolCalls)"
    output_tokens="$(meta_value outputTokens)"
    peak_prompt_tokens="$(meta_value peakPromptTokens)"

    result=FAIL
    reason=""
    if [ "$request_failed" = 1 ]; then
      result=ERROR
      reason="no response from local-llm mcp within $request_timeout_seconds seconds"
    elif [ "$(jq -r '.result.isError // false' <<<"$response")" = true ]; then
      result=ERROR
      reason="$(head -n 1 "$answer_file")"
    elif [ -n "$(jq -r '.error.message // ""' <<<"$response")" ]; then
      result=ERROR
      reason="$(jq -r '.error.message' <<<"$response")"
    else
      reason="$(answer_problem "$question_id" "$answer_file")"
      if [ -z "$reason" ]; then
        result=PASS
        correct=$((correct + 1))
      fi
    fi
    source_named="$(names_source "$question_id" "$answer_file")"
    code_holds="$(code_holds_answer "$question_id" "$found_code_file")"
    # A tab or a line break in the reason would break the row.
    reason="$(tr '\t\n' '  ' <<<"$reason")"

    printf '%-24s %3s %-6s %7ss %6s %6s  %s\n' "$question_id" "$attempt" "$result" "$seconds" "$tool_calls" "$source_named" "$reason"
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
      "$run_id" "$model_label" "$context_tokens" "$question_id" "$result" "$seconds" "$server_seconds" "$steps" \
      "$tool_calls" "$failed_tool_calls" "$output_tokens" "$peak_prompt_tokens" "$source_named" "$reason" \
      "$kv_cache" "$opencode_version" "$harness_commit" "$rules_hash" "$server_kind" "$override" "$sampling" "$overhead_seconds" "$hints_column" "$project_size" "$project_files" "$set_name" "$code_holds" >>"$results_file"
  done
  rounds_asked="$attempt"

  # After each round: is the result clear enough to stop?
  width="$(awk -v passed="$correct" -v total="$answer_count" "$wilson_awk"' BEGIN { print wilson_width(passed, total) }')"
  round_interval="$(awk -v passed="$correct" -v total="$answer_count" "$wilson_awk"' BEGIN { print wilson(passed, total) }')"
  if [ "$repeat_setting" = auto ]; then
    info "Round $attempt: $correct of $answer_count right, 95% interval $round_interval, $width points wide (goal: at most $target_width)"
    if [ "$attempt" -ge "$minimum_rounds" ] && [ "$width" -le "$target_width" ]; then
      info "The result is clear after $attempt rounds"
      break
    fi
    if [ "$attempt" -eq "$maximum_rounds" ]; then
      info "Stopped after the most rounds, $maximum_rounds: the interval is still $width points wide. Raise EVAL_MAX_REPEAT or add questions for a narrower one"
    fi
  fi
done

echo
interval="$(awk -v passed="$correct" -v total="$answer_count" "$wilson_awk"' BEGIN { print wilson(passed, total) }')"
info "$correct of $answer_count answer(s) right from $model_label in $rounds_asked round(s), 95% interval $interval"
info "Fixed cost of each question: $overhead_seconds seconds"
info "Results added to $results_file"
info "Responses and answers of each attempt in $runs_dir"
