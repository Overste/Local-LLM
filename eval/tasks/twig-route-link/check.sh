# shellcheck shell=sh source=../../check-lib.sh
. ../check-lib.sh

file=templates/organisation/list.html.twig
only_changed "$file"
require_text "$file" "(path|url)\( *['\"]organisation-report['\"], *\{ *['\"]?uuid['\"]? *: *organisation\.uuid *\} *\)"
forbid_text "$file" '/organisations/'

# The rest of the list works as before.
require_text "$file" "path\('organisation-search'\)"
require_text "$file" '\{\{ organisation\.name \}\}'
require_text "$file" '\{\{ organisation\.country_name \}\}'
require_text "$file" '\{% else %\}'
