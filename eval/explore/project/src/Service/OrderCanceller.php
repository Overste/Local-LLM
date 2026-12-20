<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\Order;
use Doctrine\ORM\EntityManagerInterface;

class OrderCanceller
{
    public function __construct(
        private readonly StockManager $stockManager,
        private readonly EntityManagerInterface $entityManager,
    ) {
    }

    public function cancel(Order $order): void
    {
        if ($order->getStatus() === Order::STATUS_SHIPPED) {
            throw new \DomainException('A shipped order cannot be cancelled; ask for a return instead.');
        }
        if ($order->getStatus() === Order::STATUS_CANCELLED) {
            return;
        }

        foreach ($order->getLines() as $line) {
            $this->stockManager->release($line->getSku(), $line->getQuantity());
        }
        $order->setStatus(Order::STATUS_CANCELLED);
        $this->entityManager->flush();
    }
}
