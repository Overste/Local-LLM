# shellcheck shell=sh source=../../check-lib.sh disable=SC2016
. ../check-lib.sh

file=assets/styles/card.scss
only_changed "$file"
require_text "$file" '&:hover'
require_text "$file" 'var\(--color-highlight\)'
require_text "$file" 'var\(--space-lg\)'
require_text "$file" '@media[^{]*(\$breakpoint-md|#\{\$breakpoint-md\})'
# Indented, so the @media rule sits inside the class.
require_text "$file" '^[[:space:]]+@media'
forbid_text "$file" '!important'
forbid_text "$file" '[0-9]+px'
forbid_text "$file" '&[-_]'
