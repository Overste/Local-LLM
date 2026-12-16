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
                'org.name',
                'org.email',
                'c.name AS country_name'
            )
            ->from(self::ORGANISATIONS_TABLE, 'org')
            ->leftJoin('org', CountryRepository::COUNTRY_TABLE, 'c', 'org.country = c.n_code')
            ->where('org.uuid = :uuid')
            ->setParameter('uuid', $uuid);

        $result = $queryBuilder->executeQuery();
        return $result->fetchAssociative() ?: null;
    }
}
