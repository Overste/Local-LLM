<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\Invoice;
use App\Entity\Order;
use Doctrine\ORM\EntityManagerInterface;

class InvoiceCreator
{
    public function __construct(
        private readonly InvoiceNumberGenerator $numberGenerator,
        private readonly EntityManagerInterface $entityManager,
        private readonly int $invoiceDueDays,
    ) {
    }

    public function createFor(Order $order): Invoice
    {
        $now = new \DateTimeImmutable();
        $dueAt = $now->modify(sprintf('+%d days', $this->invoiceDueDays));
        $invoice = new Invoice($order, $this->numberGenerator->next($now), $dueAt);
        $this->entityManager->persist($invoice);
        $this->entityManager->flush();

        return $invoice;
    }
}
