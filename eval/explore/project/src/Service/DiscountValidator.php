<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\DiscountCode;
use App\Entity\Order;

class DiscountValidator
{
    // Returns why the code cannot be used on the order, or null when it can.
    public function problemWith(DiscountCode $code, Order $order, \DateTimeImmutable $now): ?string
    {
        if (!$code->isActive()) {
            return 'This code is no longer active.';
        }
        $expiresAt = $code->getExpiresAt();
        if ($expiresAt !== null && $expiresAt < $now) {
            return 'This code has expired.';
        }
        if ($code->getTimesUsed() >= $code->getMaxUses()) {
            return 'This code has been used up.';
        }
        if ($order->getTotalInCents() < $code->getMinimumOrderTotalInCents()) {
            return 'The order total is too low for this code.';
        }

        return null;
    }
}
