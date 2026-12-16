<?php

declare(strict_types=1);

namespace App\Repository;

use App\Library\ApplicationLibrary;

class NewsRepository
{
    public const NEWS_TABLE = 'news';

    public function __construct(private ApplicationLibrary $lib)
    {
    }

    public function getNewsPage(int $page): array
    {
        $queryBuilder = $this->lib->conn->createQueryBuilder();
        $queryBuilder->select(
                'n.id',
                'n.title',
                'n.published_at'
            )
            ->from(self::NEWS_TABLE, 'n')
            ->orderBy('n.published_at', 'DESC')
            ->setFirstResult(($page - 1) * 10)
            ->setMaxResults(10);

        return $queryBuilder->executeQuery()->fetchAllAssociative();
    }
}
