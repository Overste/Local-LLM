#!/usr/bin/env bash
# Compares local models as the build agent of OpenCode: gives each model the 10
# changes in code of bin/eval-build-agent-tasks.sh, each three times, with the
# code that the search finds, as in daily use. See "Comparing models" in
# eval/build-agent/README.md.
#   bin/compare-models.sh --first-round                all models in eval/models,
#                                                      each change once
#   bin/compare-models.sh qwen4-35b-direct gemma4-e4b-thinking
#                                                      only these models, each
#                                                      change three times
#   bin/compare-models.sh                              all models, three times
#   bin/compare-models.sh --try                        one task per model, to see
#                                                      that each of them works
#   bin/compare-models.sh --questions                  the 36 questions of
#                                                      bin/eval-build-agent.sh
#                                                      instead of the tasks
#   bin/eval-build-agent-tasks.sh --report             the results so far
# A model is a file in eval/models with the settings that differ from your
# config, such as how long it thinks. Ollama must have the model already. What
# the first round measured counts for the three times too.
# A model that does not fit in the GPU's memory is skipped. After Ctrl-C, the
# same command goes on where it stopped. At the end, the agent model is built
# from your own config again. It runs on Linux, macOS or WSL.

set -euo pipefail

info() { printf '==> %s\n' "$*"; }

# die <what failed> <command or action that fixes it>
die() {
  printf 'error: %s\n  fix: %s\n' "$1" "$2" >&2
  exit 1
}

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
local_llm="$repo_root/bin/local-llm"
models_dir="$repo_root/eval/models"
# The exit status of the measurement after Ctrl-C.
stopped_status=130

measurement="$repo_root/bin/eval-build-agent-tasks.sh"
measurement_options=(--variants with_code --require-gpu)
try_options=(--tasks video-formats --repeat 1)
only_try=false
only_first_round=false
model_names=()
for argument in "$@"; do
  case "$argument" in
    --try) only_try=true ;;
    --first-round) only_first_round=true ;;
    --questions)
      measurement="$repo_root/bin/eval-build-agent.sh"
      measurement_options=(--variants plugin --require-gpu)
      try_options=(--questions page-sizes --repeat 1)
      ;;
    -*) die "unknown option $argument" "bin/compare-models.sh [--try] [--first-round] [--questions] [<model> ...]" ;;
    *) model_names+=("$argument") ;;
  esac
done
if [ "$only_try" = true ]; then
  measurement_options+=("${try_options[@]}")
elif [ "$only_first_round" = true ]; then
  measurement_options+=(--repeat 1)
fi
if [ "${#model_names[@]}" -eq 0 ]; then
  for settings_file in "$models_dir"/*.json; do
    model_names+=("$(basename "$settings_file" .json)")
  done
fi
for model_name in "${model_names[@]}"; do
  [ -f "$models_dir/$model_name.json" ] || die "no file $models_dir/$model_name.json" "use the name of a file in eval/models, without .json"
done

restore_own_model() {
  info "Building the agent model from your own config again"
  "$local_llm" up || printf "error: that failed\n  fix: run: local-llm up\n" >&2
}
trap restore_own_model EXIT

# A missing model shows here, and not after an hour of measuring.
for model_name in "${model_names[@]}"; do
  info "Checking that $model_name is there"
  LOCAL_LLM_CONFIG_OVERRIDE="$models_dir/$model_name.json" "$local_llm" up
done

skipped_models=()
for model_name in "${model_names[@]}"; do
  export LOCAL_LLM_CONFIG_OVERRIDE="$models_dir/$model_name.json"
  info "Measuring $model_name"
  "$local_llm" up
  status=0
  "$measurement" "${measurement_options[@]}" || status=$?
  unset LOCAL_LLM_CONFIG_OVERRIDE
  if [ "$status" -eq "$stopped_status" ]; then
    exit "$stopped_status"
  fi
  if [ "$status" -ne 0 ]; then
    skipped_models+=("$model_name")
  fi
done

"$measurement" --report
if [ "${#skipped_models[@]}" -gt 0 ]; then
  die "not measured, or not completely: ${skipped_models[*]}" "see the error of each above, then run this again: it goes on where it stopped"
fi
