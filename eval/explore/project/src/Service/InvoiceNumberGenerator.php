<?php

declare(strict_types=1);

namespace App\Service;

use App\Repository\InvoiceRepository;

class InvoiceNumberGenerator
{
    public function __construct(private readonly InvoiceRepository $invoiceRepository)
    {
    }

    // The numbers start again at 1 each year, as the tax office allows.
    public function next(\DateTimeImmutable $date): string
    {
        $year = (int) $date->format('Y');
        $sequence = $this->invoiceRepository->countForYear($year) + 1;

        return sprintf('INV-%d-%05d', $year, $sequence);
    }
}
