<?php

declare(strict_types=1);

namespace App\Service;

use Doctrine\DBAL\Connection;

class StockManager
{
    public function __construct(private readonly Connection $connection)
    {
    }

    public function reserve(string $sku, int $quantity): void
    {
        $this->connection->executeStatement(
            'UPDATE shop_stock SET available = available - :quantity WHERE sku = :sku',
            ['quantity' => $quantity, 'sku' => $sku],
        );
    }

    public function release(string $sku, int $quantity): void
    {
        $this->connection->executeStatement(
            'UPDATE shop_stock SET available = available + :quantity WHERE sku = :sku',
            ['quantity' => $quantity, 'sku' => $sku],
        );
    }
}
