# shellcheck shell=sh source=../../check-lib.sh
. ../check-lib.sh

file=src/Controller/NewsController.php
require_valid_php "$file"
only_changed "$file"
require_text "$file" "#\[Route\('/news/archive', *name: *'news-archive'\)\]"
forbid_text "$file" '#\[Cache'
forbid_text "$file" 'MapQueryParameter'

# Only the new action counts: the existing one already reads the page number.
action=/tmp/new-action.txt
sed -n "/news\/archive'/,/^    }/p" "$file" >"$action"
require_text "$action" "getInt\('page', *1\)"
require_text "$action" 'news/archive\.html\.twig'
require_text "$action" 'setPublic\(\)'
require_text "$action" 'setMaxAge\((3600|60 \* 60)\)'
