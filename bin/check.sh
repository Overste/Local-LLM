#!/usr/bin/env bash
# Runs the checks of CI on this computer, each in a Docker container, so they
# need only Docker and git, not Bun or shellcheck.
#   bin/check.sh                     all checks
#   bin/check.sh test shellcheck     only these checks
# The checks:
#   - typecheck    tsc on the CLI, as the job test in CI
#   - test         the unit tests, as the job test in CI (Linux only)
#   - build        the executables, as the job build in CI
#   - shellcheck   the shell scripts, as the job shellcheck in CI
#   - workflows    actionlint and zizmor on the workflows, as the job workflows in CI
# The end-to-end job of CI is not here: it starts the harness with its own
# config, which would replace the harness you use. `local-llm verify` checks
# your own setup instead.
# The checks run on a copy of the files git tracks or would track, so they
# include changes you have not committed, and the node_modules for Linux stay
# out of your checkout. The copy is in out/check/, the Bun package cache in
# out/check-bun-cache/. Each check runs, also after one fails; the exit code is
# 1 when any check failed.
# It runs on Linux, macOS or WSL. CI runs the checks shellcheck and workflows
# with this script too.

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

need git "sudo apt-get install git"
need tar "sudo apt-get install tar"
need docker "install Docker, see the README"
docker info >/dev/null 2>&1 || die "Docker does not answer" "start Docker and run this again"

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work_dir="$repo_root/out/check"
bun_cache_dir="$repo_root/out/check-bun-cache"

# The images. Bun gets the version CI uses. The others are pinned by their
# digest; Dependabot does not see them, so raise them by hand.
bun_image="oven/bun:$(tr -d '[:space:]' < "$repo_root/cli/.bun-version")"
shellcheck_image="koalaman/shellcheck:v0.11.0@sha256:61862eba1fcf09a484ebcc6feea46f1782532571a34ed51fedf90dd25f925a8d"
actionlint_image="rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667"
zizmor_image="ghcr.io/zizmorcore/zizmor:1.33.1@sha256:ecd3ffe6158de1322e05a044ed43749bee12b1dccb7e1a7859bc6ac4b2a1c516"

# The scripts shellcheck checks, relative to the root of the repo.
shell_scripts=(
  bin/check.sh
  bin/eval.sh
  bin/eval-explore.sh
  bin/eval-explore-all.sh
  bin/eval-explore-search.sh
  bin/eval-claude-code.sh
  bin/eval-build-agent.sh
  bin/eval-build-agent-tasks.sh
  bin/local-llm
  eval/check-lib.sh
  eval/tasks/*/check.sh
  tunnel/entrypoint.sh
  relay/entrypoint.sh
  opencode/php-lint
  opencode/ts-lint
  opencode/py-lint
  opencode/json-lint
  opencode/yaml-lint
  opencode/sh-lint
  opencode/go-lint
  opencode/rb-lint
  opencode/require-harness
)

all_checks=(typecheck test build shellcheck workflows)

if [ $# -eq 0 ]; then
  checks=("${all_checks[@]}")
else
  checks=("$@")
fi

for check in "${checks[@]}"; do
  case "$check" in
    typecheck | test | build | shellcheck | workflows) ;;
    *) die "unknown check '$check'" "use one or more of: ${all_checks[*]}" ;;
  esac
done

# Copies the files git tracks, and the new files it does not ignore, to
# $work_dir. A tracked file you deleted is left out.
copy_repo() {
  rm -rf "$work_dir"
  mkdir -p "$work_dir"
  (
    cd "$repo_root"
    git ls-files --cached --others --exclude-standard -z |
      while IFS= read -r -d '' file; do
        if [ -e "$file" ]; then
          printf '%s\0' "$file"
        fi
      done |
      tar --null --files-from=- -cf -
  ) | tar -xf - -C "$work_dir"
}

# Runs a command in the Bun image, in the cli folder of the copy, as your own
# user, so you can delete the files it writes.
run_in_bun() {
  docker run --rm \
    --user "$(id -u):$(id -g)" \
    --env HOME=/tmp \
    --env BUN_INSTALL_CACHE_DIR=/bun-cache \
    --volume "$work_dir:/repo" \
    --volume "$bun_cache_dir:/bun-cache" \
    --workdir /repo/cli \
    "$bun_image" "$@"
}

# Runs a command in an image without network, with the copy read-only.
run_offline() {
  local image="$1"
  shift
  docker run --rm --network none \
    --volume "$work_dir:/repo:ro" \
    --workdir /repo \
    "$image" "$@"
}

bun_packages_installed=false

install_bun_packages() {
  if [ "$bun_packages_installed" = true ]; then
    return 0
  fi
  mkdir -p "$bun_cache_dir"
  run_in_bun bun install --frozen-lockfile || return 1
  bun_packages_installed=true
}

check_typecheck() {
  install_bun_packages || return 1
  run_in_bun bun run typecheck
}

check_test() {
  install_bun_packages || return 1
  run_in_bun bun run test
}

check_build() {
  install_bun_packages || return 1
  run_in_bun bun run build
}

check_shellcheck() {
  # The glob in shell_scripts is expanded here, in the copy.
  local files=()
  local pattern
  local file
  for pattern in "${shell_scripts[@]}"; do
    for file in "$work_dir"/$pattern; do
      files+=("${file#"$work_dir"/}")
    done
  done
  run_offline "$shellcheck_image" "${files[@]}"
}

check_workflows() {
  local status=0
  # actionlint finds the workflows through the .git folder, which the copy
  # does not have, so it gets them by name.
  local workflow_files=()
  local file
  for file in "$work_dir"/.github/workflows/*.yml; do
    workflow_files+=("${file#"$work_dir"/}")
  done
  info "actionlint"
  run_offline "$actionlint_image" -color "${workflow_files[@]}" || status=1
  info "zizmor"
  run_offline "$zizmor_image" --offline . || status=1
  return "$status"
}

info "Copying the repo to out/check/"
copy_repo

passed_checks=()
failed_checks=()

for check in "${checks[@]}"; do
  info "Check: $check"
  if "check_$check"; then
    passed_checks+=("$check")
  else
    failed_checks+=("$check")
  fi
done

echo
if [ ${#passed_checks[@]} -gt 0 ]; then
  info "Passed: ${passed_checks[*]}"
fi
if [ ${#failed_checks[@]} -gt 0 ]; then
  info "Failed: ${failed_checks[*]}"
  exit 1
fi
info "All checks passed"
