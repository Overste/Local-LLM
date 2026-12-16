<?php

declare(strict_types=1);

namespace App\Controller;

use App\Repository\OrganisationRepository;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;

class OrganisationController extends AbstractController
{
    public function __construct(private OrganisationRepository $organisationRepository)
    {
    }

    #[Route('/organisations', name: 'organisation-list')]
    public function list(): Response
    {
        $organisations = $this->organisationRepository->getActiveOrganisations();

        return $this->render('organisation/list.html.twig', ['organisations' => $organisations]);
    }

    #[Route('/organisations/search', name: 'organisation-search')]
    public function search(): Response
    {
        return $this->render('organisation/search.html.twig');
    }

    #[Route('/organisations/{uuid}/report', name: 'organisation-report')]
    public function report(string $uuid): Response
    {
        $organisation = $this->organisationRepository->getOrganisationById($uuid);
        if ($organisation === null) {
            throw $this->createNotFoundException(sprintf('No organisation with uuid %s', $uuid));
        }

        return $this->render('organisation/report.html.twig', ['organisation' => $organisation]);
    }
}
