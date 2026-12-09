#!/usr/bin/env bash
# Runs the build agent on a fixed set of tasks and reports what it solved, so
# that models, prompts and settings can be compared on the same work.
#   bin/eval.sh                  all tasks in eval/tasks
#   bin/eval.sh php-bug large-file   only these tasks
#   EVAL_REPEAT=3 bin/eval.sh    each task three times
# Every run is added to out/eval-results.tsv.

# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
load_config
need curl "sudo apt-get install curl"
need git "sudo apt-get install git"
need jq "sudo apt-get install jq"

tasks_dir="$REPO_ROOT/eval/tasks"
task_timeout="${EVAL_TIMEOUT:-900}"
# A local model does not answer the same way twice, so one run of a task says
# little about how often the model solves it.
repeat_count="${EVAL_REPEAT:-1}"
[[ "$repeat_count" =~ ^[1-9][0-9]*$ ]] ||
  die "EVAL_REPEAT must be a whole number of 1 or more, got '$repeat_count'" "for example: EVAL_REPEAT=3 bin/eval.sh"
results_file="$OUT_DIR/eval-results.tsv"
run_id="$(date +%Y%m%d-%H%M%S)"

# The container only sees PROJECTS_DIR, so the tasks run in a folder in there.
run_dir="$PROJECTS_DIR/.local-llm-eval.$$"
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

curl -fsS --max-time 5 "$(endpoint_url)/api/version" >/dev/null 2>&1 ||
  die "nothing answers at $(endpoint_url)" "run bin/up.sh"
"$REPO_ROOT/bin/render.sh" >/dev/null
compose build --quiet opencode || die "could not build the OpenCode image"

prepare_project() {
  local task="$1" project_dir="$2"
  mkdir -p "$project_dir"
  cp -R "$tasks_dir/$task/project/." "$project_dir/"
  git -C "$project_dir" init -q
  git -C "$project_dir" add -A
  git -C "$project_dir" -c user.name=eval -c user.email=eval@example.invalid commit -qm start
}

# How often Ollama cut a prompt because it did not fit. Only the server has
# Ollama's logs.
count_truncations() {
  local since="$1"
  if [ "$ROLE" != server ]; then
    echo "n/a"
    return
  fi
  compose logs --no-log-prefix --since "$since" ollama 2>/dev/null |
    grep -c 'truncating input prompt' || true
}

if [ ! -f "$results_file" ]; then
  printf 'run\tmodel\tcontext\ttask\tresult\tseconds\tsteps\tpeak_tokens\ttruncations\treason\tkv_cache\n' >"$results_file"
fi

passed=0
declare -A passed_by_task
info "Running ${#task_names[@]} task(s) $repeat_count time(s) each with $AGENT_BASE, context $AGENT_CTX, KV cache $OLLAMA_KV_CACHE_TYPE"
printf '%-22s %3s %-6s %8s %6s %12s %11s  %s\n' task try result seconds steps peak_tokens truncations reason

for task in "${task_names[@]}"; do
  passed_by_task[$task]=0
  for attempt in $(seq 1 "$repeat_count"); do
    # Each attempt starts from a fresh copy of the task's project.
    task_dir="$run_dir/$task.$attempt"
    project_dir="$task_dir/project"
    events="$task_dir/events.jsonl"
    prepare_project "$task" "$project_dir"
    prompt="$(cat "$tasks_dir/$task/prompt.txt")"
    started_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    started_seconds="$SECONDS"

    # "opencode run" rejects every permission request that would ask, so a task
    # cannot hang on a question. A run that stops early still gets checked.
    agent_stopped=0
    compose run --rm -T --no-deps -w "$project_dir" opencode \
      timeout "$task_timeout" opencode run --agent build --format json "$prompt" \
      >"$events" 2>/dev/null || agent_stopped=1
    seconds=$((SECONDS - started_seconds))

    steps="$(jq -Rn '[inputs | fromjson? | select(.type == "step_finish")] | length' "$events")"
    peak_tokens="$(jq -Rn '[inputs | fromjson? | select(.type == "step_finish") | .part.tokens | .input + .cache.read] | max // 0' "$events")"
    truncations="$(count_truncations "$started_at")"

    # The check is copied only now, so the agent cannot read it during the task.
    cp "$tasks_dir/$task/check.sh" "$REPO_ROOT/eval/check-lib.sh" "$task_dir/"
    result=FAIL
    reason=""
    if check_output="$(compose run --rm -T --no-deps -w "$project_dir" opencode sh ../check.sh 2>/dev/null)"; then
      result=PASS
      passed=$((passed + 1))
      passed_by_task[$task]=$((${passed_by_task[$task]} + 1))
    else
      reason="$(tail -n 1 <<<"$check_output")"
    fi
    if [ "$agent_stopped" = 1 ]; then
      reason="agent stopped early; $reason"
    fi

    printf '%-22s %3s %-6s %7ss %6s %12s %11s  %s\n' "$task" "$attempt" "$result" "$seconds" "$steps" "$peak_tokens" "$truncations" "$reason"
    # kv_cache is the last column, so the rows of an older results file keep
    # their columns. The attempts of a task share its run and task columns.
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
      "$run_id" "$AGENT_BASE" "$AGENT_CTX" "$task" "$result" "$seconds" "$steps" "$peak_tokens" "$truncations" "$reason" \
      "$OLLAMA_KV_CACHE_TYPE" >>"$results_file"
  done
done

echo
if [ "$repeat_count" -gt 1 ]; then
  info "Solved per task:"
  for task in "${task_names[@]}"; do
    printf '    %-22s %s of %s\n' "$task" "${passed_by_task[$task]}" "$repeat_count"
  done
fi
info "$passed of $((${#task_names[@]} * repeat_count)) run(s) solved by $AGENT_BASE"
info "Results added to $results_file"
