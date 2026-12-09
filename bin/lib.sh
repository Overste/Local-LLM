#!/usr/bin/env bash
# Shared helpers. Sourced by the other scripts in bin/.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export REPO_ROOT

# Variables the templates may use. Anything else containing "$" is left alone.
# shellcheck disable=SC2016
TEMPLATE_VARS='$OLLAMA_PORT $AGENT_BASE $AGENT_CTX $OPENCODE_CTX $AGENT_THINKING $AUTOCOMPLETE_BASE $AUTOCOMPLETE_CTX $REPO_ROOT'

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

# ask <question> [<default>]: prints the answer. Enter takes the default.
ask() {
  local question="$1" default="${2:-}" answer="" prompt="$1: "
  if [ -n "$default" ]; then prompt="$question [$default]: "; fi
  if ! read -r -p "$prompt" answer; then
    [ -n "$default" ] || die "no answer to: $question"
  fi
  printf '%s' "${answer:-$default}"
}

# confirm <question>: true on Enter or yes. Closed input counts as no, so a run
# without a terminal never installs anything.
confirm() {
  local answer=""
  if ! read -r -p "$1 [Y/n]: " answer; then
    return 1
  fi
  case "$answer" in
    "" | y | Y | yes | Yes | j | J | ja | Ja) return 0 ;;
    *) return 1 ;;
  esac
}

# is_inside <path> <folder>: true when path is the folder itself or lies in it.
# Both are resolved first, so a symlink or ".." cannot hide it. Neither has to
# exist.
is_inside() {
  local path folder
  path="$(realpath -m -- "$1")"
  folder="$(realpath -m -- "$2")"
  # A Windows drive under WSL, such as /mnt/e, ignores case: /mnt/e/Projects
  # is the same folder as /mnt/e/projects, but realpath keeps the case given.
  if [[ "$path" =~ ^/mnt/[a-zA-Z](/|$) ]]; then
    path="${path,,}"
    folder="${folder,,}"
  fi
  case "$path/" in
    "${folder%/}/"*) return 0 ;;
  esac
  return 1
}

# holds_windows_user_folder <path>: true when path is a Windows drive under
# WSL, such as /mnt/c, its Users folder, or one user's folder in there, such as
# /mnt/c/Users/thomas. A user's folder holds .ssh, and AppData with the Zed
# settings. Windows ignores case, so /mnt/c/users is the same folder.
holds_windows_user_folder() {
  local path
  path="$(realpath -m -- "$1")"
  path="${path,,}"
  [[ "$path" =~ ^/mnt/[a-z](/users(/[^/]+)?)?$ ]]
}

# Loads config.env, then local.env, then $CONFIG_OVERRIDE, and exports the lot
# so that docker compose can interpolate it.
load_config() {
  local override="${CONFIG_OVERRIDE:-}"
  if [ -n "$override" ] && [ "${override#/}" = "$override" ]; then
    if [ -f "$override" ]; then override="$PWD/$override"; else override="$REPO_ROOT/$override"; fi
  fi

  set -a
  # shellcheck source=../config.env
  . "$REPO_ROOT/config.env"
  if [ -f "$REPO_ROOT/local.env" ]; then
    # shellcheck source=../local.env.example
    . "$REPO_ROOT/local.env"
  elif [ -z "$override" ]; then
    die "local.env is missing" "cp local.env.example local.env, then edit it"
  fi
  if [ -n "$override" ]; then
    [ -f "$override" ] || die "CONFIG_OVERRIDE file not found: $override"
    # shellcheck source=../config.test.env
    . "$override"
  fi

  : "${COMPOSE_PROJECT_NAME:=local-llm}"
  : "${USE_GPU:=0}"
  : "${TUNNEL_USE_AGENT:=0}"
  : "${TUNNEL_SSH_KEY:=$HOME/.ssh/id_ed25519}"
  : "${AGENT_THINKING:=false}"
  : "${SSH_HOST:=}"
  : "${PROJECTS_DIR:=$HOME/Projects}"
  # The coding rules are not in git. Without this default, a machine that has
  # the file but no setting would run without them, and nothing would say so.
  if [ -z "${OPENCODE_RULES:-}" ] && [ -f "$REPO_ROOT/local-rules.md" ]; then
    OPENCODE_RULES="$REPO_ROOT/local-rules.md"
  fi
  : "${OPENCODE_RULES:=}"
  : "${OUT_DIR:=$REPO_ROOT/out}"
  : "${TZ:=UTC}"
  # OpenCode estimates tokens from characters, up to 25% too low for code. Past
  # its context, Ollama silently drops the start of the prompt: the system
  # prompt and the coding rules. So OpenCode gets a limit below the real one.
  # shellcheck disable=SC2034 # Exported by "set -a", read by the templates.
  OPENCODE_CTX=$((AGENT_CTX * 3 / 4))
  set +a

  case "${ROLE:-}" in
    server | client) ;;
    *) die "ROLE must be 'server' or 'client', got '${ROLE:-}'" "set ROLE in local.env" ;;
  esac

  # OpenCode can write everything in PROJECTS_DIR. With this repo in there, an
  # agent could change its own permission rules and the scripts in bin/, which
  # run on the host.
  if is_inside "$REPO_ROOT" "$PROJECTS_DIR"; then
    die "this repo ($REPO_ROOT) is inside PROJECTS_DIR ($PROJECTS_DIR)" \
      "move the repo out of that folder, or set PROJECTS_DIR in local.env to a folder without it"
  fi
  # bin/setup.sh asks again for such a folder, but local.env may also be
  # written by hand.
  if is_inside "$HOME" "$PROJECTS_DIR"; then
    die "PROJECTS_DIR ($PROJECTS_DIR) holds your home folder ($HOME), with ~/.ssh" \
      "set PROJECTS_DIR in local.env to a folder inside your home folder, such as $HOME/Projects"
  fi
  if holds_windows_user_folder "$PROJECTS_DIR"; then
    die "PROJECTS_DIR ($PROJECTS_DIR) is a Windows drive, its Users folder or a Windows user folder, which can hold .ssh and the Zed settings" \
      "set PROJECTS_DIR in local.env to a folder deeper down, such as /mnt/e/projects"
  fi

  need docker "install Docker Engine: https://docs.docker.com/engine/install/ubuntu/"
  docker compose version >/dev/null 2>&1 ||
    die "the Docker Compose plugin is missing" "run bin/setup.sh, which installs it on Ubuntu"

  # Rootless Docker maps container root to the host user. Rootful Docker does
  # not, so there the OpenCode container runs under the host user's ids.
  if is_rootless; then CONTAINER_USER="0:0"; else CONTAINER_USER="$(id -u):$(id -g)"; fi
  export CONTAINER_USER
}

is_rootless() {
  docker info --format '{{.SecurityOptions}}' 2>/dev/null | grep -q rootless
}

# docker compose for this project, with the profile and overlays for this
# machine's role.
compose() {
  local files=(-f "$REPO_ROOT/compose.yaml")
  if [ "$ROLE" = server ] && [ "$USE_GPU" = 1 ]; then
    files+=(-f "$REPO_ROOT/compose.gpu.yaml")
  fi
  if [ "$ROLE" = client ] && [ "$TUNNEL_USE_AGENT" = 1 ]; then
    [ -S "${SSH_AUTH_SOCK:-}" ] ||
      die "TUNNEL_USE_AGENT=1 but no SSH agent is running" "start an agent, or set TUNNEL_USE_AGENT=0"
    files+=(-f "$REPO_ROOT/compose.agent.yaml")
  fi
  if [ "$ROLE" = client ] && [ -f "$HOME/.ssh/config" ]; then
    files+=(-f "$REPO_ROOT/compose.ssh-config.yaml")
  fi
  docker compose --project-directory "$REPO_ROOT" "${files[@]}" --profile "$ROLE" "$@"
}

# The service that answers as "ollama" on this machine.
endpoint_service() {
  if [ "$ROLE" = server ]; then echo ollama; else echo tunnel; fi
}

endpoint_url() { echo "http://127.0.0.1:${OLLAMA_PORT}"; }

port_in_use() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

render_template() {
  envsubst "$TEMPLATE_VARS" <"$1"
}
