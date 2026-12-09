#!/usr/bin/env bash
# Sets up this machine on Ubuntu, step by step. It asks what it needs and is
# safe to rerun: the answers stay in local.env.
#   server: NVIDIA driver, Docker, GPU support, Ollama, the models and roles.
#   client: Docker and the SSH tunnel to the server.

# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

restart_needed=0

is_wsl() {
  grep -qi microsoft /proc/version 2>/dev/null
}

has_nvidia_gpu() {
  if command -v nvidia-smi >/dev/null 2>&1; then
    return 0
  fi
  command -v lspci >/dev/null 2>&1 && lspci | grep -qi nvidia
}

# A typed ~ stays plain text, so it is expanded here.
expand_home() {
  # shellcheck disable=SC2088
  case "$1" in
    "~") printf '%s' "$HOME" ;;
    "~/"*) printf '%s/%s' "$HOME" "${1#"~/"}" ;;
    *) printf '%s' "$1" ;;
  esac
}

set_local_setting() {
  local key="$1" value="$2" file="$REPO_ROOT/local.env" quoted
  # local.env is sourced by the shell, so the value must be quoted for it.
  quoted="$(printf '%q' "$value")"
  KEY="$key" VALUE="$quoted" awk '
    index($0, ENVIRON["KEY"] "=") == 1 { print ENVIRON["KEY"] "=" ENVIRON["VALUE"]; next }
    { print }
  ' "$file" >"$file.new"
  mv "$file.new" "$file"
}

# Runs in a separate shell: load_config needs Docker, which may not be there yet.
read_local_setting() {
  # shellcheck disable=SC2016
  bash -c '. "$1" && printf "%s" "${!2:-}"' read-setting "$REPO_ROOT/local.env" "$1"
}

ask_settings() {
  local default_role=client role ssh_host="" projects_dir use_gpu=0
  if has_nvidia_gpu; then default_role=server; fi

  echo "A server runs the models on its GPU. A client reaches a server over SSH."
  while true; do
    role="$(ask "Role of this machine (server/client)" "$default_role")"
    if [ "$role" = server ] || [ "$role" = client ]; then break; fi
    echo "Type server or client."
  done

  # A server uses the NVIDIA GPU. Without one, setup would offer to install
  # its driver on every run.
  if [ "$role" = server ]; then
    use_gpu=1
    if ! has_nvidia_gpu && confirm "No NVIDIA GPU found. Run the models on the processor instead, which is slow?"; then
      use_gpu=0
    fi
  fi

  if [ "$role" = client ]; then
    while true; do
      ssh_host="$(ask "SSH address of the server, for example user@host")"
      if [[ "$ssh_host" =~ ^[A-Za-z0-9_][A-Za-z0-9._@-]*$ ]]; then break; fi
      echo "Use the form user@host, or a Host alias from ~/.ssh/config."
    done
  fi

  while true; do
    projects_dir="$(expand_home "$(ask "Folder for your projects" "$HOME/Projects")")"
    projects_dir="${projects_dir%/}"
    case "$projects_dir" in
      /*) ;;
      *)
        echo "Give a full path, for example $HOME/Projects."
        continue
        ;;
    esac
    # OpenCode can read and write this whole folder, so it must not contain
    # the home folder with ~/.ssh.
    if is_inside "$HOME" "$projects_dir"; then
      echo "Choose a folder inside your home folder, not the home folder itself."
      continue
    fi
    if holds_windows_user_folder "$projects_dir"; then
      echo "Choose a folder deeper down, such as /mnt/e/projects. A drive, its Users folder or a Windows user folder can hold .ssh and the Zed settings."
      continue
    fi
    # It must not contain this repo either: an agent could then change its own
    # permission rules and the scripts in bin/.
    if is_inside "$REPO_ROOT" "$projects_dir"; then
      echo "Choose a folder that does not contain this repo ($REPO_ROOT)."
      continue
    fi
    break
  done

  cp "$REPO_ROOT/local.env.example" "$REPO_ROOT/local.env"
  set_local_setting ROLE "$role"
  set_local_setting PROJECTS_DIR "$projects_dir"
  set_local_setting USE_GPU "$use_gpu"
  if [ "$role" = client ]; then
    set_local_setting SSH_HOST "$ssh_host"
  fi
  info "Saved your answers in local.env"
}

install_tools() {
  local role="$1" missing_packages=()
  if ! command -v curl >/dev/null 2>&1; then missing_packages+=(curl); fi
  if ! command -v git >/dev/null 2>&1; then missing_packages+=(git); fi
  if ! command -v jq >/dev/null 2>&1; then missing_packages+=(jq); fi
  if ! command -v envsubst >/dev/null 2>&1; then missing_packages+=(gettext-base); fi
  if [ "$role" = client ] && ! command -v ssh >/dev/null 2>&1; then
    missing_packages+=(openssh-client)
  fi

  if [ ${#missing_packages[@]} -eq 0 ]; then
    return 0
  fi
  confirm "Install ${missing_packages[*]} (needs sudo)?" ||
    die "these packages are needed: ${missing_packages[*]}" "sudo apt-get install ${missing_packages[*]}"
  sudo apt-get update
  sudo apt-get install -y "${missing_packages[@]}"
}

install_nvidia_driver() {
  if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi >/dev/null 2>&1; then
    return 0
  fi
  if is_wsl; then
    die "WSL cannot see the GPU" "update the NVIDIA driver on Windows"
  fi
  confirm "No working NVIDIA driver found. Install it now (needs sudo)?" ||
    die "the server needs an NVIDIA driver" "sudo ubuntu-drivers install, then restart"
  sudo apt-get update
  sudo apt-get install -y ubuntu-drivers-common
  sudo ubuntu-drivers install
  restart_needed=1
}

install_docker() {
  local user_name compose_package
  user_name="$(id -un)"

  if ! command -v docker >/dev/null 2>&1; then
    if is_wsl; then
      die "Docker is not available in WSL" "start Docker Desktop and enable its WSL integration"
    fi
    confirm "Docker is not installed. Install it now (needs sudo)?" ||
      die "Docker is needed" "see https://docs.docker.com/engine/install/ubuntu/"
    sudo apt-get update
    sudo apt-get install -y docker.io docker-compose-v2
    sudo systemctl enable --now docker
  fi

  if ! docker compose version >/dev/null 2>&1; then
    if is_wsl; then
      die "Docker Compose is not available in WSL" "update Docker Desktop and enable its WSL integration"
    fi
    # Docker from Docker's own repository (docker-ce) names the package
    # differently than Docker from Ubuntu (docker.io).
    compose_package=docker-compose-v2
    if dpkg -s docker-ce >/dev/null 2>&1; then
      compose_package=docker-compose-plugin
    fi
    confirm "The Docker Compose plugin is missing. Install $compose_package now (needs sudo)?" ||
      die "the Docker Compose plugin is needed" "sudo apt-get install $compose_package"
    sudo apt-get update
    sudo apt-get install -y "$compose_package"
  fi

  if docker info >/dev/null 2>&1; then
    return 0
  fi
  if is_wsl; then
    die "Docker does not answer" "start Docker Desktop"
  fi
  if id -nG | grep -qw docker; then
    die "Docker does not answer" "sudo systemctl start docker"
  fi
  confirm "Give $user_name access to Docker (needs sudo)?" ||
    die "Docker does not answer for $user_name" "sudo usermod -aG docker $user_name, then log out and in"
  sudo usermod -aG docker "$user_name"
  restart_needed=1
}

ask_for_rules() {
  local rules_path
  echo "Your coding rules are not in git. Give the path to your local-rules.md."
  while true; do
    rules_path="$(expand_home "$(ask "Path to local-rules.md, or skip" skip)")"
    if [ "$rules_path" = skip ]; then
      return 0
    fi
    if [ -f "$rules_path" ]; then
      cp "$rules_path" "$REPO_ROOT/local-rules.md"
      info "Copied your coding rules to local-rules.md"
      return 0
    fi
    echo "No file at $rules_path."
  done
}

# The tunnel gets a key of its own, without a passphrase. The line for the
# server lets that key open a connection to Ollama and nothing else: no shell
# and no commands. So a copy of the key in the container gives no shell on the
# server.
create_tunnel_key() {
  local public_key
  confirm "Create $TUNNEL_SSH_KEY, a key only for the tunnel?" ||
    die "the SSH key $TUNNEL_SSH_KEY does not exist" \
      "set TUNNEL_SSH_KEY in local.env to the key that logs in to $SSH_HOST"
  ssh-keygen -q -t ed25519 -N "" -C "local-llm-tunnel@$HOSTNAME" -f "$TUNNEL_SSH_KEY"
  public_key="$(cat "$TUNNEL_SSH_KEY.pub")"

  echo
  echo "Add this line to ~/.ssh/authorized_keys on $SSH_HOST:"
  echo
  echo "restrict,port-forwarding,permitopen=\"127.0.0.1:$OLLAMA_PORT\",command=\"/bin/false\" $public_key"
  echo
  read -r -p "Press Enter once the line is there. " ||
    die "the tunnel key is not on $SSH_HOST yet" \
      "add the line above to ~/.ssh/authorized_keys on $SSH_HOST, then run bin/up.sh"
}

if [ -f "$REPO_ROOT/local.env" ]; then
  info "Using the settings in local.env"
else
  ask_settings
fi
role="$(read_local_setting ROLE)"
use_gpu="$(read_local_setting USE_GPU)"

# An override file is only used for testing, so that never changes the system.
if [ -z "${CONFIG_OVERRIDE:-}" ]; then
  install_tools "$role"
  if [ "$role" = server ] && [ "$use_gpu" = 1 ]; then
    install_nvidia_driver
  fi
  install_docker
fi

if [ "$restart_needed" = 1 ]; then
  echo
  info "Restart this machine once, then run bin/setup.sh again. Your answers are saved."
  echo "    sudo reboot"
  exit 0
fi

load_config

if [ -z "$OPENCODE_RULES" ]; then
  ask_for_rules
fi

if [ "$ROLE" = client ]; then
  need ssh "sudo apt-get install openssh-client"
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$SSH_HOST" true ||
    die "cannot log in to $SSH_HOST without a prompt" \
      "ssh-keygen -t ed25519 if you have no key, then ssh-copy-id $SSH_HOST"
  if [ ! -f "$TUNNEL_SSH_KEY" ]; then
    create_tunnel_key
  fi
fi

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
info "Setup done."
echo "  New project:      bin/new-project.sh"
echo "  Existing project: bin/opencode.sh opencode <folder in $PROJECTS_DIR>"
echo "  Zed:              merge out/zed-settings.jsonc into ~/.config/zed/settings.json"
echo
if confirm "Create a new project now?"; then
  "$REPO_ROOT/bin/new-project.sh"
fi
