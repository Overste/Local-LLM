<?php

declare(strict_types=1);

namespace App\Service;

class PriceCalculator
{
    /**
     * @param array<int, array{price: float, quantity: int}> $lines
     */
    public function getTotal(array $lines): float
    {
        $total = 0.0;
        for ($index = 1; $index < count($lines); $index++) {
            $total += $lines[$index]['price'] * $lines[$index]['quantity'];
        }

        return $total;
    }

    public function getVat(float $amount): float
    {
        return $amount * 0.21;
    }
}
