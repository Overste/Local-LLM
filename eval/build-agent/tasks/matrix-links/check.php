<?php

require 'app/Util/UrlFilter.php';

use BookStack\Util\UrlFilter;

$expected = [
    'matrix:r/room:example.org' => 'matrix:r/room:example.org',
    'mailto:a@example.org' => 'mailto:a@example.org',
    'https://example.org/a?b=c' => 'https://example.org/a?b=c',
    'javascript:alert(1)' => '#badlink',
    'unknown:thing' => '#badlink',
];

foreach ($expected as $link => $cleaned) {
    $result = (new UrlFilter($link))->clean();
    if ($result !== $cleaned) {
        echo "$link becomes $result, expected $cleaned\n";
        exit(1);
    }
}

// HtmlPurifier gets its list of links to allow from here.
if (!in_array('matrix', UrlFilter::getAllowedSchemes())) {
    echo "getAllowedSchemes does not hold matrix\n";
    exit(1);
}
