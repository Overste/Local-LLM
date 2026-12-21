<?php

declare(strict_types=1);

namespace App\Command;

use Doctrine\DBAL\Connection;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:sessions:purge', description: 'Deletes login sessions that are too old')]
class PurgeSessionsCommand extends Command
{
    private const MAX_AGE_DAYS = 7;

    public function __construct(private readonly Connection $connection)
    {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $cutoff = new \DateTimeImmutable(sprintf('-%d days', self::MAX_AGE_DAYS));
        $deleted = $this->connection->executeStatement(
            'DELETE FROM sessions WHERE sess_time < :cutoff',
            ['cutoff' => $cutoff->getTimestamp()],
        );
        $output->writeln(sprintf('Deleted %d session(s).', $deleted));

        return Command::SUCCESS;
    }
}
