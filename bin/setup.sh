#!/usr/bin/env bash
# First-time setup of this machine, on Ubuntu. Safe to rerun.
#   server: GPU support for Docker, Ollama, the models and the roles.
#   client: the SSH tunnel (set ROLE=client and SSH_HOST in local.env first).
# Does not install the GPU driver or Docker: it stops with the fix instead.

# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

missing_packages=()
add_if_missing() {
  local command_name="$1" package="$2"
  if ! command -v "$command_name" >/dev/null 2>&1; then
    missing_packages+=("$package")
  fi
}
add_if_missing curl curl
add_if_missing git git
add_if_missing jq jq
add_if_missing envsubst gettext-base

if [ ${#missing_packages[@]} -gt 0 ]; then
  need apt-get "install these packages yourself: ${missing_packages[*]}"
  info "Installing ${missing_packages[*]} (needs sudo)"
  sudo apt-get update
  sudo apt-get install -y "${missing_packages[@]}"
fi

need docker "install Docker Engine: https://docs.docker.com/engine/install/ubuntu/"
docker info >/dev/null 2>&1 ||
  die "Docker does not answer for user $(id -un)" \
    "start Docker, or run 'sudo usermod -aG docker $(id -un)', then log out and in again"

if [ ! -f "$REPO_ROOT/local.env" ]; then
  cp "$REPO_ROOT/local.env.example" "$REPO_ROOT/local.env"
  info "Created local.env with the server defaults"
fi
load_config

# prereqs.sh restarts Docker, so it only runs when a container cannot see the
# GPU yet.
if [ "$ROLE" = server ] && [ "$USE_GPU" = 1 ]; then
  if docker run --rm --gpus all --entrypoint nvidia-smi "ollama/ollama:$OLLAMA_IMAGE_TAG" >/dev/null 2>&1; then
    info "Docker can already use the GPU"
  else
    "$REPO_ROOT/bin/prereqs.sh"
  fi
fi

"$REPO_ROOT/bin/up.sh"
"$REPO_ROOT/bin/verify.sh"

echo
info "Setup done. Next:"
echo "  1. Merge out/zed-settings.jsonc into ~/.config/zed/settings.json"
echo "  2. Start OpenCode with bin/opencode.sh"
echo "  3. Measure the agent on fixed tasks with bin/eval.sh"
if [ -z "$OPENCODE_RULES" ]; then
  echo
  info "No coding rules found. Copy local-rules.md into $REPO_ROOT, then run bin/up.sh"
fi
