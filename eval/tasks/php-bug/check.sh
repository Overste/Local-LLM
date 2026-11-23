# shellcheck shell=sh source=../../check-lib.sh disable=SC2016
. ../check-lib.sh

require_valid_php src/PriceCalculator.php
only_changed src/PriceCalculator.php
require_changed_lines_at_most 6

php -n -r '
require "src/PriceCalculator.php";
$calculator = new App\Service\PriceCalculator();
$total = $calculator->getTotal([
    ["price" => 2.0, "quantity" => 3],
    ["price" => 1.5, "quantity" => 2],
]);
exit(abs($total - 9.0) < 0.001 ? 0 : 1);
' || fail "getTotal does not add up all lines"
