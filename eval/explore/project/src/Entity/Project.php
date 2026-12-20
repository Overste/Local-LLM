<?php

declare(strict_types=1);

namespace App\Entity;

use Doctrine\Common\Collections\ArrayCollection;
use Doctrine\Common\Collections\Collection;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'shop_project')]
class Project
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column]
    private ?int $id = null;

    #[ORM\Column(length: 120)]
    private string $name = '';

    #[ORM\ManyToOne]
    #[ORM\JoinColumn(nullable: false)]
    private Customer $owner;

    /** @var Collection<int, Customer> */
    #[ORM\ManyToMany(targetEntity: Customer::class)]
    private Collection $members;

    public function __construct(Customer $owner)
    {
        $this->owner = $owner;
        $this->members = new ArrayCollection();
    }

    public function getId(): ?int
    {
        return $this->id;
    }

    public function getName(): string
    {
        return $this->name;
    }

    public function setName(string $name): void
    {
        $this->name = $name;
    }

    public function getOwner(): Customer
    {
        return $this->owner;
    }

    public function hasMember(Customer $customer): bool
    {
        return $this->members->contains($customer);
    }
}
