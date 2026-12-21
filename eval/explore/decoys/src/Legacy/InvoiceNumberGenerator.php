<?php

declare(strict_types=1);

namespace App\Legacy;

// The number format before 2024. Nothing calls this class any more.
class InvoiceNumberGenerator
{
    public function format(int $year, int $sequence): string
    {
        return sprintf('F%d/%04d', $year, $sequence);
    }
}
