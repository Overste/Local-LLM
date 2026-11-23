# shellcheck shell=sh source=../../check-lib.sh
. ../check-lib.sh

file=src/duration.ts
only_changed "$file"
require_text "$file" 'export function formatDuration\([a-zA-Z]+: number\): string'
forbid_text "$file" ':[[:space:]]*any\b|as any\b'

cat >/tmp/duration-test.mjs <<TEST
import { formatDuration } from '$PWD/src/duration.ts';

for (const [seconds, expected] of [[125, '2:05'], [5, '0:05'], [60, '1:00']]) {
    const actual = formatDuration(seconds);
    if (actual !== expected) {
        throw new Error(seconds + ' gives ' + actual);
    }
}

let message = '';
try {
    formatDuration(-1);
} catch (error) {
    message = error.message;
}
if (!message.includes('-1')) {
    throw new Error('no error with the value for -1');
}
TEST
node --experimental-strip-types --no-warnings /tmp/duration-test.mjs >/dev/null 2>&1 ||
  fail "formatDuration gives a wrong result"
