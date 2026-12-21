<?php

declare(strict_types=1);

namespace App\Legacy;

// The rates of the second half of 2020, when Germany lowered its VAT for six
// months. Nothing calls this class any more; it stays so old invoices can be
// checked by hand.
class VatCalculator
{
    private const RATES = [
        'NL' => 21,
        'BE' => 21,
        'DE' => 16,
        'FR' => 20,
    ];

    public function rateFor(string $countryCode): int
    {
        return self::RATES[$countryCode] ?? 0;
    }
}
