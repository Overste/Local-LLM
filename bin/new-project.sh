#!/usr/bin/env bash
# Creates a new project in PROJECTS_DIR that OpenCode can work in.
#   bin/new-project.sh           asks for the name
#   bin/new-project.sh my-app

# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
load_config
need git "sudo apt-get install git"

project_name="${1:-}"
if [ -z "$project_name" ]; then
  project_name="$(ask "Project name")"
fi
if [[ ! "$project_name" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  die "'$project_name' is not a valid project name" "use letters, digits, dots, dashes and underscores"
fi

project_dir="$PROJECTS_DIR/$project_name"
if [ -e "$project_dir" ]; then
  die "$project_dir already exists" "open it with: bin/opencode.sh opencode $project_name"
fi

# The first commit needs a git identity.
if [ -z "$(git config --global user.name || true)" ]; then
  git_name="$(ask "Your name for git commits")"
  git config --global user.name "$git_name"
fi
if [ -z "$(git config --global user.email || true)" ]; then
  git_email="$(ask "Your email for git commits")"
  git config --global user.email "$git_email"
fi

create_repository() {
  git -C "$project_dir" init -q -b main || return 1
  # The review agent compares changes with HEAD, so a first commit must exist.
  git -C "$project_dir" commit -q --allow-empty -m "Start project" || return 1
}

mkdir -p "$project_dir"
if ! create_repository; then
  # A folder left behind would make a rerun stop at "already exists".
  rm -rf "$project_dir"
  die "git could not make the first commit, so $project_dir was removed" \
    "fix the git error above, then run bin/new-project.sh again"
fi
info "Created $project_dir"
echo "OpenCode has no internet: install dependencies there yourself, outside OpenCode."

if confirm "Start OpenCode in this project now?"; then
  exec "$REPO_ROOT/bin/opencode.sh" opencode "$project_name"
fi
echo "Start it later with: $REPO_ROOT/bin/opencode.sh opencode $project_name"
