<?php

declare(strict_types=1);

namespace App\Repository;

use App\Library\ApplicationLibrary;

class OrganisationRepository
{
    public const ORGANISATIONS_TABLE = 'organisations';

    public function __construct(private ApplicationLibrary $lib)
    {
    }

    public function getOrganisationById(string $uuid): ?array
    {
        $queryBuilder = $this->lib->conn->createQueryBuilder();
        $queryBuilder->select(
                'org.uuid',
                'org.name'
            )
            ->from(self::ORGANISATIONS_TABLE, 'org')
            ->where('org.uuid = :uuid')
            ->setParameter('uuid', $uuid);

        $result = $queryBuilder->executeQuery();
        return $result->fetchAssociative() ?: null;
    }
}
