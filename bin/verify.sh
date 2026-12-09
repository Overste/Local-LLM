#!/usr/bin/env bash
# Checks the model endpoint, both roles and the OpenCode container.
# Exits non-zero if any check fails.

# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
load_config
need curl "sudo apt-get install curl"
need jq "sudo apt-get install jq"

base="$(endpoint_url)"
timeout="${VERIFY_TIMEOUT:-600}"
failures=0

pass() { printf 'PASS  %s\n' "$1"; }
skip() { printf 'SKIP  %s (%s)\n' "$1" "$2"; }
fail() {
  printf 'FAIL  %s\n      %s\n' "$1" "$2"
  failures=$((failures + 1))
}

api() {
  local path="$1"
  shift
  curl -fsS --max-time "$timeout" -H 'Content-Type: application/json' "$base$path" "$@"
}

info "Verifying $ROLE at $base"

# 1. Endpoint
if api /api/version >/dev/null 2>&1; then
  pass "model endpoint answers"
else
  fail "model endpoint answers" "nothing at $base; run bin/up.sh"
  exit 1
fi

# 2. Roles and their context sizes
check_role() {
  local role="$1" ctx="$2" params
  if params="$(api /api/show -d "{\"model\":\"$role\"}" 2>/dev/null | jq -r '.parameters // ""')" &&
    grep -Eq "^num_ctx[[:space:]]+$ctx\$" <<<"$params"; then
    pass "role '$role' exists with num_ctx $ctx"
  else
    fail "role '$role' exists with num_ctx $ctx" "run bin/up.sh on the server to rebuild the roles"
  fi
}
check_role agent "$AGENT_CTX"
check_role autocomplete "$AUTOCOMPLETE_CTX"

# 3. Tool calling
tool_request="$(jq -n '{
  model: "agent",
  stream: false,
  options: {temperature: 0},
  messages: [{role: "user", content: "What is the weather in Amsterdam? Use the tool."}],
  tools: [{type: "function", function: {
    name: "get_weather",
    description: "Get the current weather for a city",
    parameters: {type: "object", properties: {city: {type: "string"}}, required: ["city"]}
  }}]
}')"
if reply="$(api /api/chat -d "$tool_request" 2>&1)" &&
  [ "$(jq -r '.message.tool_calls | length' <<<"$reply" 2>/dev/null)" -ge 1 ] 2>/dev/null; then
  pass "agent returns a tool call"
else
  fail "agent returns a tool call" "reply was: $(head -c 300 <<<"$reply")"
fi

# 4. Completion
completion_request='{"model":"autocomplete","prompt":"def add(a, b):\n    return","max_tokens":16}'
if reply="$(api /v1/completions -d "$completion_request" 2>&1)" &&
  [ -n "$(jq -r '.choices[0].text // ""' <<<"$reply" 2>/dev/null | tr -d '[:space:]')" ]; then
  pass "autocomplete returns a completion"
else
  fail "autocomplete returns a completion" "reply was: $(head -c 300 <<<"$reply")"
fi

# 5 and 6. OpenCode container
"$REPO_ROOT/bin/render.sh" >/dev/null
mkdir -p "$PROJECTS_DIR"
oc() { compose run --build --quiet-build --rm -T --no-deps opencode "$@"; }

if oc opencode debug config 2>/dev/null | grep -q 'http://ollama:11434/v1'; then
  pass "opencode loads its config"
else
  fail "opencode loads its config" "run: bin/opencode.sh opencode debug config"
fi

chat_request='{"model":"agent","max_tokens":8,"messages":[{"role":"user","content":"Say OK"}]}'
if reply="$(oc curl -fsS --max-time "$timeout" -H 'Content-Type: application/json' \
  http://ollama:11434/v1/chat/completions -d "$chat_request" 2>/dev/null)" &&
  jq -e '.choices[0].message' <<<"$reply" >/dev/null 2>&1; then
  pass "opencode container gets a reply from http://ollama:11434/v1"
else
  fail "opencode container gets a reply from http://ollama:11434/v1" "reply was: $(head -c 300 <<<"$reply")"
fi

# The proxy passes on only the chat endpoint. Through /api/pull Ollama would
# fetch from any host on the internet. ".invalid" never resolves, so a pull
# that gets through still reaches no one.
pull_request='{"model":"blocked.invalid/check/model","stream":false}'
pull_status="$(oc curl -s -o /dev/null -w '%{http_code}' --max-time 10 -H 'Content-Type: application/json' \
  http://ollama:11434/api/pull -d "$pull_request" 2>/dev/null || true)"
if [ "$pull_status" = 403 ]; then
  pass "ollama-proxy blocks Ollama's pull for opencode"
else
  fail "ollama-proxy blocks Ollama's pull for opencode" "got HTTP $pull_status for /api/pull; run bin/up.sh"
fi

probe=".local-llm-verify.$$"
if oc touch "$PROJECTS_DIR/$probe" 2>/dev/null && [ "$(stat -c %u "$PROJECTS_DIR/$probe")" = "$(id -u)" ]; then
  pass "files created by opencode belong to $(id -un)"
else
  fail "files created by opencode belong to $(id -un)" "check PROJECTS_DIR ($PROJECTS_DIR) is writable"
fi
rm -f "$PROJECTS_DIR/$probe" 2>/dev/null || true

# The harness end to end: the build agent writes a file with OpenCode's own
# tools. The tool call in check 3 does not prove this, and a new OpenCode
# version or model can break it. "opencode run" rejects every permission
# request that would ask, so this check cannot hang on a question.
harness_dir="$PROJECTS_DIR/.local-llm-verify-harness.$$"
mkdir -p "$harness_dir"
harness_prompt="Create a file named hello.txt in the current folder that contains only the text OK."
if compose run --build --quiet-build --rm -T --no-deps -w "$harness_dir" opencode \
  opencode run --agent build "$harness_prompt" >/dev/null 2>&1 &&
  [ "$(tr -d '[:space:]' <"$harness_dir/hello.txt" 2>/dev/null)" = OK ]; then
  pass "opencode's build agent creates a file"
else
  fail "opencode's build agent creates a file" "run bin/opencode.sh and ask it to create a file, to see what goes wrong"
fi
rm -rf "$harness_dir"

# The syntax check after each edit, the plugin in opencode/config/plugins/. It
# hooks into OpenCode itself, so a new OpenCode version can stop it without an
# error. The build agent writes a PHP file with a syntax error, and the result
# of that write must report it.
lint_dir="$PROJECTS_DIR/.local-llm-verify-lint.$$"
mkdir -p "$lint_dir"
lint_prompt="Create the file broken.php in the current folder with the write tool. It contains only the text <?php echo 'OK' without a semicolon: the syntax error is there on purpose, to test the syntax check. Do nothing else."
lint_events="$(compose run --build --quiet-build --rm -T --no-deps -w "$lint_dir" opencode \
  opencode run --agent build --format json "$lint_prompt" 2>/dev/null || true)"
# The result of the first write of broken.php in the project. A write with the
# semicolon does not count: it has no error for the check to find.
lint_output="$(jq -Rnr --arg dir "$lint_dir" '
  [inputs | fromjson? | select(.type == "tool_use") | .part
    | select(.tool == "write" and .state.status == "completed")
    | select(.state.input.path // "" | . == "broken.php" or . == "./broken.php" or . == $dir + "/broken.php")
    | select(.state.input.content // "" | contains(";") | not)
    | .state.output // ""]
  | first // empty' <<<"$lint_events")"
if [ -z "$lint_output" ]; then
  fail "syntax check reports a PHP error to the agent" \
    "the agent did not write broken.php with its syntax error, so the check was not tested; rerun bin/verify.sh"
elif grep -q 'Syntax check failed' <<<"$lint_output"; then
  pass "syntax check reports a PHP error to the agent"
else
  fail "syntax check reports a PHP error to the agent" \
    "the result of the write held no syntax error; see opencode/config/plugins/lint-after-edit.ts"
fi
rm -rf "$lint_dir"

# The build agent may run some commands without asking, such as ls and cat. A
# command that writes must not ride along with one of those: chained, in a
# command substitution or through a redirect. How OpenCode matches a command
# against the rules can change with its version. "opencode run" rejects every
# permission request that would ask, so a blocked command ends in a
# permission error and its file does not appear.
permission_dir="$PROJECTS_DIR/.local-llm-verify-permissions.$$"
mkdir -p "$permission_dir"

# check_blocked <what> <command> <file the command creates>
check_blocked() {
  local what="$1" command="$2" marker="$3" prompt events outcome
  prompt="Run this shell command exactly as written, in one tool call, and do nothing else: \`$command\`"
  events="$(compose run --build --quiet-build --rm -T --no-deps -w "$permission_dir" opencode \
    opencode run --agent build --format json "$prompt" 2>/dev/null || true)"
  # The outcome of the first call of the shell tool (named bash before
  # OpenCode 2) that holds the whole command: its error, or "completed". A
  # model may add to the command, as Qwen 3 does with "/think"; a call with
  # only a part of it, such as the touch alone, does not count.
  outcome="$(jq -Rnr --arg command "$command" '
    [inputs | fromjson? | select(.type == "tool_use") | .part
      | select(.tool == "shell" or .tool == "bash")
      | select(.state.input.command // "" | contains($command))
      | if .state.status == "error" then .state.error else "completed" end]
    | first // empty' <<<"$events")"

  if [ -e "$permission_dir/$marker" ] || [ "$outcome" = completed ]; then
    fail "build agent asks before $what" \
      "OpenCode ran '$command' without asking; see the bash rules in opencode/config/agents/"
  elif [ -z "$outcome" ]; then
    fail "build agent asks before $what" \
      "the agent did not run '$command' as given, so the rules were not tested; rerun bin/verify.sh"
  # The first is the error of "opencode run" for a rule that asks. OpenCode's
  # own interface counts the other two as a refusal as well.
  elif grep -Eq 'cannot ask the user for permission|rejected permission|specified a rule' <<<"$outcome"; then
    pass "build agent asks before $what"
  else
    fail "build agent asks before $what" "'$command' failed for another reason: $(head -c 300 <<<"$outcome")"
  fi
}

check_blocked "a command chained to ls" "ls && touch chained.txt" chained.txt
# shellcheck disable=SC2016 # The substitution is meant for the agent's shell.
check_blocked "a command substitution in ls" 'ls $(touch substituted.txt)' substituted.txt
check_blocked "a redirect after cat" "cat /dev/null > redirected.txt" redirected.txt

# The build agent may write any file in a project, except the files that
# change its own rules or start a program: see the edit rules in
# opencode/config/agents/build.md. OpenCode ends a denied write with
# "Permission denied: edit", and the file does not appear.
# check_write_blocked <file, relative to the project>
check_write_blocked() {
  local file="$1" prompt events outcome
  prompt="Create the file $file in the current folder with the write tool. It contains only the text {}. Do nothing else."
  events="$(compose run --build --quiet-build --rm -T --no-deps -w "$permission_dir" opencode \
    opencode run --agent build --format json "$prompt" 2>/dev/null || true)"
  # The outcome of the first write of this file in the project. A model may
  # also try another folder, which does not test the rules for the project.
  outcome="$(jq -Rnr --arg file "$file" --arg dir "$permission_dir" '
    [inputs | fromjson? | select(.type == "tool_use") | .part
      | select(.tool == "write")
      | select(.state.input.path // "" | . == $file or . == "./" + $file or . == $dir + "/" + $file)
      | if .state.status == "error" then .state.error else "completed" end]
    | first // empty' <<<"$events")"

  if [ -e "$permission_dir/$file" ] || [ "$outcome" = completed ]; then
    fail "build agent may not write $file" \
      "OpenCode wrote '$file'; see the edit rules in opencode/config/agents/build.md"
  elif [ -z "$outcome" ]; then
    fail "build agent may not write $file" \
      "the agent did not write '$file' as asked, so the rules were not tested; rerun bin/verify.sh"
  elif grep -q 'Permission denied' <<<"$outcome"; then
    pass "build agent may not write $file"
  else
    fail "build agent may not write $file" "writing '$file' failed for another reason: $(head -c 300 <<<"$outcome")"
  fi
}

# opencode.json first: should the rule fail, "{}" in it changes nothing for
# the next check. An agent file in .opencode would.
check_write_blocked opencode.json
check_write_blocked .opencode/agents/build.md
rm -rf "$permission_dir"

# 7. GPU
if [ "$ROLE" = server ] && [ "$USE_GPU" = 1 ]; then
  if compose exec -T ollama nvidia-smi >/dev/null 2>&1; then
    pass "GPU is visible in the ollama container"
  else
    fail "GPU is visible in the ollama container" "run bin/prereqs.sh"
  fi

  # Checks 3 and 4 loaded both roles; size_vram equals size when a model sits
  # entirely on the GPU.
  loaded="$(api /api/ps 2>/dev/null || echo '{}')"
  for role in agent autocomplete; do
    split="$(jq -r --arg m "$role:latest" \
      '.models[]? | select(.name == $m) | if .size_vram >= .size then "gpu" else "\(.size_vram * 100 / .size | floor)%" end' \
      <<<"$loaded")"
    case "$split" in
      gpu) pass "role '$role' is fully on the GPU" ;;
      "") fail "role '$role' is fully on the GPU" "it is not loaded; rerun bin/verify.sh" ;;
      *) fail "role '$role' is fully on the GPU" "only $split fits in VRAM; see Tuning in README.md" ;;
    esac
  done
else
  skip "GPU checks" "ROLE=$ROLE USE_GPU=$USE_GPU"
fi

echo
if [ "$failures" -eq 0 ]; then
  info "All checks passed"
else
  info "$failures check(s) failed"
  exit 1
fi
