<?php

declare(strict_types=1);

namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'shop_discount_code')]
class DiscountCode
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column]
    private ?int $id = null;

    #[ORM\Column(length: 32, unique: true)]
    private string $code;

    #[ORM\Column]
    private bool $active = true;

    #[ORM\Column(nullable: true)]
    private ?\DateTimeImmutable $expiresAt = null;

    #[ORM\Column]
    private int $maxUses = 1;

    #[ORM\Column]
    private int $timesUsed = 0;

    #[ORM\Column]
    private int $minimumOrderTotalInCents = 0;

    public function __construct(string $code)
    {
        $this->code = $code;
    }

    public function getCode(): string
    {
        return $this->code;
    }

    public function isActive(): bool
    {
        return $this->active;
    }

    public function getExpiresAt(): ?\DateTimeImmutable
    {
        return $this->expiresAt;
    }

    public function getMaxUses(): int
    {
        return $this->maxUses;
    }

    public function getTimesUsed(): int
    {
        return $this->timesUsed;
    }

    public function getMinimumOrderTotalInCents(): int
    {
        return $this->minimumOrderTotalInCents;
    }
}
