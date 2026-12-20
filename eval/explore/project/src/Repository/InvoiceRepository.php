<?php

declare(strict_types=1);

namespace App\Repository;

use App\Entity\Invoice;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<Invoice>
 */
class InvoiceRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, Invoice::class);
    }

    /**
     * @return list<Invoice>
     */
    public function findOverdue(\DateTimeImmutable $now): array
    {
        return $this->createQueryBuilder('invoice')
            ->andWhere('invoice.dueAt < :now')
            ->andWhere('invoice.paidAt IS NULL')
            ->setParameter('now', $now)
            ->orderBy('invoice.dueAt', 'ASC')
            ->getQuery()
            ->getResult();
    }

    public function countForYear(int $year): int
    {
        return (int) $this->createQueryBuilder('invoice')
            ->select('COUNT(invoice.id)')
            ->andWhere('invoice.number LIKE :prefix')
            ->setParameter('prefix', sprintf('INV-%d-%%', $year))
            ->getQuery()
            ->getSingleScalarResult();
    }
}
