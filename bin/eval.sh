#!/usr/bin/env bash
# Runs the build agent on a fixed set of tasks and reports what it solved, so
# that models, prompts and settings can be compared on the same work.
#   bin/eval.sh                  all tasks in eval/tasks
#   bin/eval.sh php-bug large-file   only these tasks
#   EVAL_REPEAT=3 bin/eval.sh    each task three times
#   LOCAL_LLM_CONFIG_OVERRIDE=eval/qwen3.8.json bin/eval.sh   another model
# Settings, all optional:
#   LOCAL_LLM_BIN      the CLI, default local-llm. It may hold a command with
#                      arguments, for example "bun cli/src/main.ts". It is split
#                      on spaces, so a path with spaces is not supported.
#   EVAL_REPEAT        how often each task runs, default 1
#   EVAL_TIMEOUT       seconds before the agent is stopped, default 900
#   EVAL_KV_CACHE      the KV cache type of the model server, for the kv_cache
#                      column. Set it to match Ollama's own setting, default n/a.
#   EVAL_OLLAMA_LOG    an Ollama log file. The run counts the lines about
#                      truncated prompts in it, default n/a.
#   EVAL_RESULTS       the results file, default out/eval-results.tsv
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
read -r -a local_llm <<<"${LOCAL_LLM_BIN:-local-llm}"
need "${local_llm[0]}" "set LOCAL_LLM_BIN to the local-llm executable"

tasks_dir="$repo_root/eval/tasks"
task_timeout="${EVAL_TIMEOUT:-900}"
# A local model does not answer the same way twice, so one run of a task says
# little about how often the model solves it.
repeat_count="${EVAL_REPEAT:-1}"
[[ "$repeat_count" =~ ^[1-9][0-9]*$ ]] ||
  die "EVAL_REPEAT must be a whole number of 1 or more, got '$repeat_count'" "for example: EVAL_REPEAT=3 bin/eval.sh"
results_file="${EVAL_RESULTS:-$repo_root/out/eval-results.tsv}"
kv_cache="${EVAL_KV_CACHE:-n/a}"
ollama_log="${EVAL_OLLAMA_LOG:-}"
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
server_kind="$(jq -r '.model.serverKind' <<<"$config_json")"
rules_file="$(jq -r '.rulesFile // ""' <<<"$config_json")"
override="${LOCAL_LLM_CONFIG_OVERRIDE:-none}"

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

endpoint_url="http://127.0.0.1:$model_port"
curl -fsS --max-time 5 "$endpoint_url/v1/models" >/dev/null 2>&1 ||
  die "nothing answers at $endpoint_url" "start your model server, then run: ${local_llm[*]} up"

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

results_header="$(printf 'run\tmodel\tcontext\ttask\tresult\tseconds\tsteps\tpeak_tokens\ttruncations\treason\tkv_cache\topencode_version\tharness_commit\trules_hash\tserver_kind\toverride\ttimeout_seconds\toutput_tokens\ttool_calls\tfailed_tool_calls')"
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
    # only with its rules and plugins, as opencode and acp do.
    agent_stopped=0
    "${local_llm[@]}" exec --workdir "$project_dir" \
      require-harness timeout "$task_timeout" opencode run --agent build --format json "$prompt" \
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

    # The check is copied only now, so the agent cannot read it during the task.
    cp "$tasks_dir/$task/check.sh" "$repo_root/eval/check-lib.sh" "$task_dir/"
    result=FAIL
    reason=""
    if check_output="$("${local_llm[@]}" exec --workdir "$project_dir" sh ../check.sh </dev/null 2>/dev/null)"; then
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
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
      "$run_id" "$model_label" "$context_tokens" "$task" "$result" "$seconds" "$steps" "$peak_tokens" "$truncations" "$reason" \
      "$kv_cache" "$opencode_version" "$harness_commit" "$rules_hash" "$server_kind" "$override" "$task_timeout" \
      "$output_tokens" "$tool_calls" "$failed_tool_calls" >>"$results_file"
  done
done

echo
if [ "$repeat_count" -gt 1 ]; then
  info "Solved per task:"
  for task in "${task_names[@]}"; do
    printf '    %-22s %s of %s\n' "$task" "${passed_by_task[$task]}" "$repeat_count"
  done
fi
info "$passed of $((${#task_names[@]} * repeat_count)) run(s) solved by $model_label"
info "Results added to $results_file"
info "Events, changes and check output of each attempt in $runs_dir"
