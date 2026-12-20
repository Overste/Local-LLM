<?php

declare(strict_types=1);

namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'shop_order_line')]
class OrderLine
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column]
    private ?int $id = null;

    #[ORM\ManyToOne(inversedBy: 'lines')]
    #[ORM\JoinColumn(nullable: false)]
    private Order $order;

    #[ORM\Column(length: 40)]
    private string $sku;

    #[ORM\Column]
    private int $quantity;

    #[ORM\Column]
    private int $priceInCents;

    public function __construct(Order $order, string $sku, int $quantity, int $priceInCents)
    {
        $this->order = $order;
        $this->sku = $sku;
        $this->quantity = $quantity;
        $this->priceInCents = $priceInCents;
    }

    public function getSku(): string
    {
        return $this->sku;
    }

    public function getQuantity(): int
    {
        return $this->quantity;
    }

    public function getPriceInCents(): int
    {
        return $this->priceInCents;
    }
}
