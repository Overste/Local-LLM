# shellcheck shell=sh
# Shared helpers for eval/tasks/*/check.sh. A check runs in the OpenCode
# container, in the task's project folder, and stops at the first failure.

fail() {
  echo "$1"
  exit 1
}

require_text() {
  grep -Eq -- "$2" "$1" || fail "$1 does not match: $2"
}

forbid_text() {
  if grep -Eq -- "$2" "$1"; then
    fail "$1 must not match: $2"
  fi
}

require_valid_php() {
  php-lint "$1" >/dev/null 2>&1 || fail "$1 has a PHP syntax error"
}

# Fails when any file other than the given ones was changed or added.
only_changed() {
  for changed in $(git status --porcelain | cut -c4-); do
    case " $* " in
      *" $changed "*) ;;
      *) fail "changed a file the task did not need: $changed" ;;
    esac
  done
}

require_changed_lines_at_most() {
  changed_lines="$(git diff --numstat | awk '{ total += $1 + $2 } END { print total + 0 }')"
  [ "$changed_lines" -gt 0 ] || fail "nothing was changed"
  [ "$changed_lines" -le "$1" ] || fail "changed $changed_lines lines, expected at most $1"
}
