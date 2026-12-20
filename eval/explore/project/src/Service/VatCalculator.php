<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\Customer;

class VatCalculator
{
    // Standard rates in percent, by ISO country code.
    private const RATES = [
        'NL' => 21,
        'BE' => 21,
        'DE' => 19,
        'FR' => 20,
    ];

    // Customers outside these countries pay no VAT: the order is an export.
    private const EXPORT_RATE = 0;

    public function rateFor(Customer $customer): int
    {
        return self::RATES[$customer->getCountryCode()] ?? self::EXPORT_RATE;
    }

    public function vatInCents(int $amountInCents, Customer $customer): int
    {
        return intdiv($amountInCents * $this->rateFor($customer), 100);
    }
}
