<?php

declare(strict_types=1);

namespace App\Entity\Archive;

use Doctrine\ORM\Mapping as ORM;

// Customers of the old shop, imported once in 2023. Read only.
#[ORM\Entity(readOnly: true)]
#[ORM\Table(name: 'archived_customer')]
#[ORM\UniqueConstraint(name: 'uniq_archived_customer_number', columns: ['customer_number'])]
class ArchivedCustomer
{
    #[ORM\Id]
    #[ORM\Column(length: 20)]
    private string $customerNumber = '';

    #[ORM\Column(length: 180)]
    private string $email = '';

    public function getCustomerNumber(): string
    {
        return $this->customerNumber;
    }

    public function getEmail(): string
    {
        return $this->email;
    }
}
