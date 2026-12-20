<?php

declare(strict_types=1);

namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'shop_api_token')]
class ApiToken
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column]
    private ?int $id = null;

    #[ORM\ManyToOne]
    #[ORM\JoinColumn(nullable: false)]
    private Customer $customer;

    #[ORM\Column(length: 64, unique: true)]
    private string $hash;

    #[ORM\Column]
    private \DateTimeImmutable $createdAt;

    public function __construct(Customer $customer, string $hash)
    {
        $this->customer = $customer;
        $this->hash = $hash;
        $this->createdAt = new \DateTimeImmutable();
    }
}
