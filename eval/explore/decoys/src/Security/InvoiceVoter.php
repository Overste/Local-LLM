<?php

declare(strict_types=1);

namespace App\Security;

use App\Entity\Customer;
use App\Entity\Invoice;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authorization\Voter\Voter;

/**
 * @extends Voter<string, Invoice>
 */
class InvoiceVoter extends Voter
{
    public const VIEW = 'INVOICE_VIEW';

    protected function supports(string $attribute, mixed $subject): bool
    {
        return $attribute === self::VIEW && $subject instanceof Invoice;
    }

    protected function voteOnAttribute(string $attribute, mixed $subject, TokenInterface $token): bool
    {
        $customer = $token->getUser();
        if (!$customer instanceof Customer) {
            return false;
        }

        // Only the customer of the order may see its invoice.
        return $subject->getOrder()->getCustomer() === $customer;
    }
}
