# shellcheck shell=sh source=../../check-lib.sh disable=SC2016
. ../check-lib.sh

file=src/ReportBuilder.php
require_valid_php "$file"
only_changed "$file"
require_changed_lines_at_most 2

php -n -r '
require "src/ReportBuilder.php";
$builder = new App\Service\ReportBuilder();
exit($builder->getRate317() === 2219 ? 0 : 1);
' || fail "getRate317 does not return 2219"
