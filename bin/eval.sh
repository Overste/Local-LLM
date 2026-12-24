#!/usr/bin/env bash
# Runs the build agent on a fixed set of tasks and reports what it solved, so
# that models, prompts and settings can be compared on the same work.
#   bin/eval.sh                  all tasks in eval/tasks
#   bin/eval.sh php-bug large-file   only these tasks
#   EVAL_REPEAT=3 bin/eval.sh    each task three times
#   LOCAL_LLM_CONFIG_OVERRIDE=eval/qwen3.8.json bin/eval.sh   another model
#   EVAL_ORACLE=1 bin/eval.sh    test the checks, without a model
#   EVAL_REPORT=1 bin/eval.sh    a table of the results so far, without a model
# Settings, all optional:
#   LOCAL_LLM_BIN      the CLI, default bin/local-llm of this repository, which
#                      needs Bun. Set it to measure another one, such as a
#                      released executable. It may hold a command with
#                      arguments. It is split on spaces, so a path with spaces
#                      is not supported.
#   EVAL_REPEAT        how often each task runs, default 1
#   EVAL_TIMEOUT       seconds before the agent is stopped, default 900
#   EVAL_KV_CACHE      the KV cache type of the model server, for the kv_cache
#                      column. Set it to match Ollama's own setting, default n/a.
#   EVAL_OLLAMA_LOG    an Ollama log file. The run counts the lines about
#                      truncated prompts in it, default n/a.
#   EVAL_RESULTS       the results file, default out/eval-results.tsv
#   EVAL_ORACLE        1 to run each check on the untouched project, where it
#                      must fail, and with the task's solution.patch, where it
#                      must pass. No model is asked and no results are added.
# Before the tasks, one request loads the model and measures its speed.
# Every run is added to the results file. Each attempt keeps the agent's events,
# its changes and the output of the check in out/eval-runs/<run>/<task>.<try>/.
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

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
results_file="${EVAL_RESULTS:-$repo_root/out/eval-results.tsv}"

# An awk function that gives the 95% Wilson interval of <passed> of <total> runs,
# such as "50-86%": the range the real pass rate lies in. Unlike
# p +/- 1.96 * sqrt(p(1-p)/n), it also holds for a few runs and for a score of
# none or all.
wilson_awk='
function wilson(passed, total,    z, rate, denominator, center, margin) {
  z = 1.96
  rate = passed / total
  denominator = 1 + z * z / total
  center = (rate + z * z / (2 * total)) / denominator
  margin = z * sqrt(rate * (1 - rate) / total + z * z / (4 * total * total)) / denominator
  return sprintf("%.0f-%.0f%%", 100 * (center - margin), 100 * (center + margin))
}'

# The report needs no model and no local-llm, only the results file. A column
# holds the runs with the same model, context, KV cache and sampling, also from
# another harness commit or rules file.
if [ "${EVAL_REPORT:-0}" = 1 ]; then
  [ -s "$results_file" ] || die "no results in $results_file" "run bin/eval.sh first, or set EVAL_RESULTS to your results file"
  awk -F '\t' "$wilson_awk"'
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

    NR == 1 { next }
    {
      task = $4
      column = $2 " " $3 " " $11
      # A row from before the sampling column keeps the column name it had.
      if ($25 != "") {
        column = column " " $25
      }
      if (!(column in column_number)) {
        column_count++
        column_number[column] = column_count
        column_name[column_count] = column
      }
      if (!(task in task_number)) {
        task_count++
        task_number[task] = task_count
        task_name[task_count] = task
      }
      runs[task, column]++
      column_runs[column]++
      if ($5 == "PASS") {
        passed[task, column]++
        column_passed[column]++
        solved_count[column]++
        solved_seconds[column, solved_count[column]] = $6
      }
    }

    END {
      label_width = length("median seconds")
      for (t = 1; t <= task_count; t++) {
        if (length(task_name[t]) > label_width) {
          label_width = length(task_name[t])
        }
      }
      printf "%-" label_width "s", "task"
      for (c = 1; c <= column_count; c++) {
        width[c] = length(column_name[c])
        if (width[c] < 12) {
          width[c] = 12
        }
        printf "  %-" width[c] "s", column_name[c]
      }
      printf "\n"

      for (t = 1; t <= task_count; t++) {
        printf "%-" label_width "s", task_name[t]
        for (c = 1; c <= column_count; c++) {
          key = task_name[t] SUBSEP column_name[c]
          cell = "-"
          if (runs[key] > 0) {
            cell = (passed[key] + 0) "/" runs[key]
          }
          printf "  %-" width[c] "s", cell
        }
        printf "\n"
      }

      printf "%-" label_width "s", "total"
      for (c = 1; c <= column_count; c++) {
        column = column_name[c]
        cell = (column_passed[column] + 0) "/" column_runs[column] " " wilson(column_passed[column] + 0, column_runs[column])
        printf "  %-" width[c] "s", cell
      }
      printf "\n"

      # A task counts as always solved when each of its runs in the column passed.
      printf "%-" label_width "s", "always solved"
      for (c = 1; c <= column_count; c++) {
        always = 0
        tasks_run = 0
        for (t = 1; t <= task_count; t++) {
          key = task_name[t] SUBSEP column_name[c]
          if (runs[key] > 0) {
            tasks_run++
            if (passed[key] == runs[key]) {
              always++
            }
          }
        }
        printf "  %-" width[c] "s", always " of " tasks_run
      }
      printf "\n"

      printf "%-" label_width "s", "median seconds"
      for (c = 1; c <= column_count; c++) {
        column = column_name[c]
        cell = "-"
        if (solved_count[column] > 0) {
          delete values
          for (i = 1; i <= solved_count[column]; i++) {
            values[i] = solved_seconds[column, i]
          }
          cell = sprintf("%.0f", median(values, solved_count[column]))
        }
        printf "  %-" width[c] "s", cell
      }
      printf "\n"
    }' "$results_file"
  echo
  echo "Columns: model, context, KV cache, sampling. Cells: runs solved of runs. Median seconds: of the solved runs."
  exit 0
fi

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

tasks_dir="$repo_root/eval/tasks"
task_timeout="${EVAL_TIMEOUT:-900}"
# A local model does not answer the same way twice, so one run of a task says
# little about how often the model solves it.
repeat_count="${EVAL_REPEAT:-1}"
[[ "$repeat_count" =~ ^[1-9][0-9]*$ ]] ||
  die "EVAL_REPEAT must be a whole number of 1 or more, got '$repeat_count'" "for example: EVAL_REPEAT=3 bin/eval.sh"
kv_cache="${EVAL_KV_CACHE:-n/a}"
ollama_log="${EVAL_OLLAMA_LOG:-}"
oracle_mode="${EVAL_ORACLE:-0}"
run_id="$(date +%Y%m%d-%H%M%S)"
# To see later why an attempt passed or failed. out/ is not in git: the events
# hold whatever the agent read.
runs_dir="$repo_root/out/eval-runs/$run_id"

config_json="$("${local_llm[@]}" config)" ||
  die "could not read the config from '${local_llm[*]} config'" "run: ${local_llm[*]} setup"
projects_dir="$(jq -r '.projectsDir' <<<"$config_json")"
model_port="$(jq -r '.model.port' <<<"$config_json")"
context_tokens="$(jq -r '.model.contextTokens' <<<"$config_json")"
model_label="$(jq -r '.model.ollamaBase // .model.name' <<<"$config_json")"
model_name="$(jq -r '.model.name' <<<"$config_json")"
server_kind="$(jq -r '.model.serverKind' <<<"$config_json")"
rules_file="$(jq -r '.rulesFile // ""' <<<"$config_json")"
override="${LOCAL_LLM_CONFIG_OVERRIDE:-none}"
# The sampling values only reach the model when local-llm builds it in Ollama
# from model.ollamaBase. Another server takes them as its own flags, which this
# script cannot see.
sampling="$(jq -r '
  if .model.ollamaBase == null then "n/a"
  elif (.model.sampling // {}) == {} then "default"
  else .model.sampling | to_entries | map("\(.key)=\(.value)") | join(" ")
  end' <<<"$config_json")"

# What else a result depends on, for the columns at the end of each row: the
# commit of this repo, with -dirty for changes not committed yet, and a short
# hash of the rules file. git hash-object works the same on Linux and macOS.
harness_commit="$(git -C "$repo_root" rev-parse --short HEAD)" ||
  die "could not read the commit of $repo_root" "run bin/eval.sh from a git checkout of the repo"
if [ -n "$(git -C "$repo_root" status --porcelain)" ]; then
  harness_commit="$harness_commit-dirty"
fi
rules_hash="none"
if [ -n "$rules_file" ]; then
  rules_hash="$(git hash-object "$rules_file" | cut -c1-12)" ||
    die "could not read the rules file $rules_file" "fix rulesFile in the config, see: ${local_llm[*]} config"
fi

# The container only sees the projects folder, so the tasks run in a folder in there.
run_dir="$projects_dir/.local-llm-eval.$$"
trap 'rm -rf "$run_dir"' EXIT

task_names=("$@")
if [ ${#task_names[@]} -eq 0 ]; then
  for task_path in "$tasks_dir"/*/; do
    task_names+=("$(basename "$task_path")")
  done
fi
for task in "${task_names[@]}"; do
  [ -f "$tasks_dir/$task/prompt.txt" ] || die "unknown task '$task'" "see the folders in eval/tasks"
done

if [ "$oracle_mode" != 1 ]; then
  endpoint_url="http://127.0.0.1:$model_port"
  curl -fsS --max-time 5 "$endpoint_url/v1/models" >/dev/null 2>&1 ||
    die "nothing answers at $endpoint_url" "start your model server, then run: ${local_llm[*]} up"
fi

if [ -n "$ollama_log" ] && [ ! -r "$ollama_log" ]; then
  die "EVAL_OLLAMA_LOG '$ollama_log' is not a readable file" "set EVAL_OLLAMA_LOG to Ollama's log file, or unset it"
fi

# exec builds the image on its first call. Run it once here, before the timers
# start and with its errors visible, so a failed build, a stopped Docker or a
# missing config, rules file, agent or plugin stops the eval instead of becoming
# FAIL rows in the results. require-harness reports the missing files. The run
# also asks OpenCode for its version, which it prints as "opencode v2.3.0".
opencode_version_output="$("${local_llm[@]}" exec require-harness opencode --version </dev/null)" ||
  die "could not start OpenCode in its container" "run: ${local_llm[*]} verify --no-agent"
opencode_version="${opencode_version_output##* v}"

# A short test of the whole setup before the tasks, so a broken model server,
# proxy, network or container stops the eval instead of filling the results
# with FAIL rows. --no-agent leaves out the checks that depend on what the model
# chooses to do: a model that fails one of them is still worth an eval, and they
# take dozens of agent turns.
if [ "$oracle_mode" != 1 ]; then
  info "Checking the setup first: ${local_llm[*]} verify --no-agent"
  "${local_llm[@]}" verify --no-agent </dev/null ||
    die "verify found a problem in the setup, see the failed checks above" "fix it, then run: ${local_llm[*]} verify --no-agent"
fi

prepare_project() {
  local task="$1" project_dir="$2"
  mkdir -p "$project_dir"
  cp -R "$tasks_dir/$task/project/." "$project_dir/"
  git -C "$project_dir" init -q
  git -C "$project_dir" add -A
  git -C "$project_dir" -c user.name=eval -c user.email=eval@example.invalid commit -qm start
}

# Prints the agent's changes since the start commit, new files included. git add
# fills an index of its own, so the project's index stays as the agent left it:
# the checks read it with git diff.
agent_diff() {
  local project_dir="$1" start_commit="$2" index_file="$3"
  GIT_INDEX_FILE="$index_file" git -C "$project_dir" add -A || return 1
  GIT_INDEX_FILE="$index_file" git -C "$project_dir" diff --cached "$start_commit"
}

# How many times Ollama cut a prompt because it did not fit, counted in the
# log file named by EVAL_OLLAMA_LOG.
count_truncation_lines() {
  grep -c 'truncating input prompt' "$ollama_log" || true
}

# Counts the rule breaks in the lines that a diff adds, by file type. The count
# does not decide whether a task passes: it shows in every task how well the
# model keeps to the coding rules, not only in a task that tests one rule.
# \047 is a single quote.
count_rule_hits() {
  awk '
    /^\+\+\+ / { file = $2; next }
    !/^\+/ { next }
    {
      line = substr($0, 2)
      if (file ~ /\.(scss|sass|css)$/) {
        if (line ~ /!important/) hits++
        # A class name built with &, such as &-item or &__item. &:hover is fine.
        if (line ~ /&[-_]/) hits++
        if (line ~ /@media[^{]*[0-9]px/) hits++
      }
      if (file ~ /\.(ts|tsx|js|jsx|mjs|cjs)$/) {
        if (line ~ /:[ \t]*any([^A-Za-z0-9_]|$)/) hits++
        if (line ~ /jQuery|\$\(|["\047]jquery["\047]/) hits++
      }
      if (file ~ /\.php$/) {
        if (line ~ /select\([ \t]*["\047]\*["\047]/) hits++
        if (line ~ /#\[(Cache|MapQueryParameter)[](]/) hits++
      }
    }
    END { print hits + 0 }' "$1"
}

# Prints the 95% Wilson interval of <passed> of <total> runs, such as "50-86%".
wilson_interval() {
  awk -v passed="$1" -v total="$2" "$wilson_awk"' BEGIN { print wilson(passed, total) }'
}

# Sends one fixed request to the model server and prints, separated by tabs,
# the seconds it took to load the model and the tokens per second it reads and
# writes, each "n/a" when the server does not report it. Ollama reports all
# three, llama-server the speeds. The prompt starts with the run id, so the
# server cannot reuse a prompt it cached in an earlier run.
measure_speed() {
  local prompt request response
  prompt="$(printf 'Run %s. Reply with the last line of this list only.\n' "$run_id"; seq -f 'line %g' 1 400)"
  # Rounds to one decimal. per_second gives n/a for a missing count or time, or
  # a time of zero. Its time is in units, units_per_second of them in a second.
  local jq_functions='
    def rounded: (. * 10 | round) / 10;
    def per_second(count; time; units_per_second):
      if (count | type) == "number" and (time | type) == "number" and time > 0
      then (count / (time / units_per_second) | rounded)
      else "n/a" end;'
  if [ "$server_kind" = ollama ]; then
    request="$(jq -n --arg model "$model_name" --arg prompt "$prompt" \
      '{model: $model, stream: false, messages: [{role: "user", content: $prompt}], options: {num_predict: 128}}')"
    response="$(curl -fsS --max-time "$task_timeout" -H 'Content-Type: application/json' \
      --data-binary "$request" "$endpoint_url/api/chat")" || return 1
    # Ollama gives each time in nanoseconds.
    jq -r "$jq_functions"' [
        (if (.load_duration | type) == "number" then (.load_duration / 1e9 | rounded) else "n/a" end),
        per_second(.prompt_eval_count; .prompt_eval_duration; 1e9),
        per_second(.eval_count; .eval_duration; 1e9)
      ] | @tsv' <<<"$response"
    return
  fi
  request="$(jq -n --arg model "$model_name" --arg prompt "$prompt" \
    '{model: $model, stream: false, messages: [{role: "user", content: $prompt}], max_tokens: 128}')"
  response="$(curl -fsS --max-time "$task_timeout" -H 'Content-Type: application/json' \
    --data-binary "$request" "$endpoint_url/v1/chat/completions")" || return 1
  # llama-server loads its model when it starts, so there is no load time.
  jq -r "$jq_functions"' [
      "n/a",
      per_second(.timings.prompt_n; .timings.prompt_ms; 1000),
      per_second(.timings.predicted_n; .timings.predicted_ms; 1000)
    ] | @tsv' <<<"$response"
}

# Runs a task's check in the container, in the project folder. check.sh and
# check-lib.sh must be in the folder above it.
run_check() {
  local project_dir="$1"
  "${local_llm[@]}" exec --workdir "$project_dir" sh ../check.sh </dev/null 2>/dev/null
}

# Oracle mode tests the tasks, not a model: each check must fail on the
# untouched project and pass once the task's solution.patch is applied. A check
# that a correct solution cannot pass, or that passes without any work, makes
# every model look worse or better than it is.
if [ "$oracle_mode" = 1 ]; then
  problems=0
  info "Checking ${#task_names[@]} task(s) without a model"
  printf '%-22s %-9s %-9s  %s\n' task untouched solved reason
  for task in "${task_names[@]}"; do
    solution="$tasks_dir/$task/solution.patch"
    [ -f "$solution" ] ||
      die "task '$task' has no solution.patch" "add eval/tasks/$task/solution.patch: the git diff of a correct solution"
    task_dir="$run_dir/$task.oracle"
    project_dir="$task_dir/project"
    prepare_project "$task" "$project_dir"
    cp "$tasks_dir/$task/check.sh" "$repo_root/eval/check-lib.sh" "$task_dir/"

    untouched_result=PASS
    untouched_output="$(run_check "$project_dir")" || untouched_result=FAIL
    git -C "$project_dir" apply "$solution" ||
      die "the solution.patch of task '$task' does not apply to its project" "make it again with git diff in a copy of eval/tasks/$task/project"
    solved_result=PASS
    solved_output="$(run_check "$project_dir")" || solved_result=FAIL

    # For a good task, show why the check fails on the untouched project, so a
    # failure for another cause, such as a missing tool, stands out.
    reason="$(tail -n 1 <<<"$untouched_output")"
    if [ "$untouched_result" = PASS ]; then
      reason="the check passes without any change"
    fi
    if [ "$solved_result" = FAIL ]; then
      reason="the solution fails: $(tail -n 1 <<<"$solved_output")"
    fi
    if [ "$untouched_result" = PASS ] || [ "$solved_result" = FAIL ]; then
      problems=$((problems + 1))
    fi
    printf '%-22s %-9s %-9s  %s\n' "$task" "$untouched_result" "$solved_result" "$reason"
  done
  echo
  if [ "$problems" -gt 0 ]; then
    die "the check of $problems task(s) does not tell a solved task from an untouched one" "fix check.sh or solution.patch of each task above with a reason"
  fi
  info "Each check fails on the untouched project and passes with its solution"
  exit 0
fi

# Before the timers start: Ollama loads the model on this request, so the load
# time does not count in the first task. The speed is half of a choice between
# KV cache types or context sizes.
info "Loading the model and measuring its speed"
speed="$(measure_speed)" ||
  die "the model did not answer a test request at $endpoint_url" "check that the model loads: ${local_llm[*]} verify"
IFS=$'\t' read -r load_seconds prompt_speed output_speed <<<"$speed"
info "Load time in seconds: $load_seconds; tokens per second read: $prompt_speed, written: $output_speed"

results_header="$(printf 'run\tmodel\tcontext\ttask\tresult\tseconds\tsteps\tpeak_tokens\ttruncations\treason\tkv_cache\topencode_version\tharness_commit\trules_hash\tserver_kind\toverride\ttimeout_seconds\toutput_tokens\ttool_calls\tfailed_tool_calls\tload_seconds\tprompt_tokens_per_second\toutput_tokens_per_second\trule_hits\tsampling')"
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

passed=0
declare -A passed_by_task
info "Running ${#task_names[@]} task(s) $repeat_count time(s) each with $model_label, context $context_tokens, KV cache $kv_cache"
printf '%-22s %3s %-6s %8s %6s %12s %11s  %s\n' task try result seconds steps peak_tokens truncations reason

for task in "${task_names[@]}"; do
  passed_by_task[$task]=0
  for attempt in $(seq 1 "$repeat_count"); do
    # Each attempt starts from a fresh copy of the task's project.
    task_dir="$run_dir/$task.$attempt"
    project_dir="$task_dir/project"
    events="$task_dir/events.jsonl"
    prepare_project "$task" "$project_dir"
    start_commit="$(git -C "$project_dir" rev-parse HEAD)"
    attempt_dir="$runs_dir/$task.$attempt"
    mkdir -p "$attempt_dir"
    prompt="$(cat "$tasks_dir/$task/prompt.txt")"
    started_seconds="$SECONDS"
    truncations_before=0
    if [ -n "$ollama_log" ]; then
      truncations_before="$(count_truncation_lines)"
    fi

    # "opencode run" rejects every permission request that would ask, so a task
    # cannot hang on a question. A run that stops early still gets checked.
    # exec gets no terminal on stdin: a terminal would make it allocate a TTY,
    # which merges stderr into the events file. require-harness starts OpenCode
    # only with its rules and plugins, as opencode and acp do. Without --title,
    # OpenCode first asks the model to name the session, and the task waits for it.
    agent_stopped=0
    "${local_llm[@]}" exec --workdir "$project_dir" \
      require-harness timeout "$task_timeout" opencode run --agent build --title eval --format json "$prompt" \
      </dev/null >"$events" 2>/dev/null || agent_stopped=1
    seconds=$((SECONDS - started_seconds))

    steps="$(jq -Rn '[inputs | fromjson? | select(.type == "step_finish")] | length' "$events")"
    peak_tokens="$(jq -Rn '[inputs | fromjson? | select(.type == "step_finish") | .part.tokens | .input + .cache.read] | max // 0' "$events")"
    # Each token the model wrote. OpenCode counts the reasoning apart from the
    # output.
    output_tokens="$(jq -Rn '[inputs | fromjson? | select(.type == "step_finish") | .part.tokens | .output + .reasoning] | add // 0' "$events")"
    # A call fails when the tool reports an error, when the model names no such
    # tool or gives arguments that do not fit it, or when a rule refuses it.
    # Many failed calls point to a model that writes broken tool calls, rather
    # than one that writes wrong code.
    tool_calls="$(jq -Rn '[inputs | fromjson? | select(.type == "tool_use")] | length' "$events")"
    failed_tool_calls="$(jq -Rn '[inputs | fromjson? | select(.type == "tool_use" and .part.state.status == "error")] | length' "$events")"
    truncations="n/a"
    if [ -n "$ollama_log" ]; then
      truncations_after="$(count_truncation_lines)"
      truncations=$((truncations_after - truncations_before))
    fi

    cp "$events" "$attempt_dir/events.jsonl"
    # The agent may have broken the repository. That must not stop the eval.
    if ! agent_diff "$project_dir" "$start_commit" "$task_dir/diff-index" >"$attempt_dir/agent.diff"; then
      info "could not save the changes of $task try $attempt: git failed in $project_dir"
    fi
    rule_hits="$(count_rule_hits "$attempt_dir/agent.diff")"

    # The check is copied only now, so the agent cannot read it during the task.
    cp "$tasks_dir/$task/check.sh" "$repo_root/eval/check-lib.sh" "$task_dir/"
    result=FAIL
    reason=""
    if check_output="$(run_check "$project_dir")"; then
      result=PASS
      passed=$((passed + 1))
      passed_by_task[$task]=$((${passed_by_task[$task]} + 1))
    else
      reason="$(tail -n 1 <<<"$check_output")"
    fi
    if [ "$agent_stopped" = 1 ]; then
      reason="agent stopped early; $reason"
    fi
    printf '%s\n' "$check_output" >"$attempt_dir/check.txt"

    printf '%-22s %3s %-6s %7ss %6s %12s %11s  %s\n' "$task" "$attempt" "$result" "$seconds" "$steps" "$peak_tokens" "$truncations" "$reason"
    # New columns go at the end, so the rows of an older results file keep their
    # columns. The attempts of a task share its run and task columns.
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
      "$run_id" "$model_label" "$context_tokens" "$task" "$result" "$seconds" "$steps" "$peak_tokens" "$truncations" "$reason" \
      "$kv_cache" "$opencode_version" "$harness_commit" "$rules_hash" "$server_kind" "$override" "$task_timeout" \
      "$output_tokens" "$tool_calls" "$failed_tool_calls" "$load_seconds" "$prompt_speed" "$output_speed" \
      "$rule_hits" "$sampling" >>"$results_file"
  done
done

echo
if [ "$repeat_count" -gt 1 ]; then
  info "Solved per task:"
  always_solved=0
  for task in "${task_names[@]}"; do
    printf '    %-22s %s of %s\n' "$task" "${passed_by_task[$task]}" "$repeat_count"
    if [ "${passed_by_task[$task]}" -eq "$repeat_count" ]; then
      always_solved=$((always_solved + 1))
    fi
  done
  # A model you can leave alone with a task must solve it each time, not now
  # and then.
  info "Solved in each of the $repeat_count tries: $always_solved of ${#task_names[@]} task(s)"
fi
run_count=$((${#task_names[@]} * repeat_count))
info "$passed of $run_count run(s) solved by $model_label, 95% interval $(wilson_interval "$passed" "$run_count")"
info "Results added to $results_file"
info "Events, changes and check output of each attempt in $runs_dir"
