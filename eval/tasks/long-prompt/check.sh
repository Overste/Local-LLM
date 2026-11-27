# shellcheck shell=sh source=../../check-lib.sh disable=SC2016
. ../check-lib.sh

file=src/StationService.php
require_valid_php "$file"
only_changed "$file"

# The depths stand only in the prompt, spread over its 900 lines. Each station
# has look-alike codes there with another depth.
wrong="$(php -n -r '
require "src/StationService.php";
$expected = [
    "ST-8124" => 94.9,
    "ST-8416" => 79.8,
    "ST-0275" => 24.7,
    "ST-2738" => 33.7,
    "ST-9127" => 11.7,
    "ST-3028" => 79.7,
    "ST-1253" => 30.6,
    "ST-9275" => 60.2,
];
$service = new App\Service\StationService();
$depths = $service->getStationDepths();
$wrong = 0;
foreach ($expected as $code => $depth) {
    // The prompt asks for floats: a depth as a string, such as "94.9", is wrong.
    if (!isset($depths[$code]) || !is_float($depths[$code]) || abs($depths[$code] - $depth) > 0.001) {
        $wrong++;
    }
}
echo $wrong;
')" || fail "getStationDepths could not be called"

[ "$wrong" = 0 ] || fail "$wrong of 8 depths are wrong"
