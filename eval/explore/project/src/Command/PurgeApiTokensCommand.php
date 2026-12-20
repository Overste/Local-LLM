<?php

declare(strict_types=1);

namespace App\Command;

use App\Repository\ApiTokenRepository;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:tokens:purge', description: 'Deletes API tokens that are too old')]
class PurgeApiTokensCommand extends Command
{
    public function __construct(
        private readonly ApiTokenRepository $apiTokenRepository,
        private readonly int $tokenMaxAgeDays,
    ) {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $cutoff = new \DateTimeImmutable(sprintf('-%d days', $this->tokenMaxAgeDays));
        $deleted = $this->apiTokenRepository->deleteCreatedBefore($cutoff);
        $output->writeln(sprintf('Deleted %d API token(s).', $deleted));

        return Command::SUCCESS;
    }
}
