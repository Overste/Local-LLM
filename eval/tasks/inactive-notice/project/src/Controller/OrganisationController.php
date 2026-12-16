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

    #[Route('/organisations/{uuid}', name: 'organisation-show')]
    public function show(string $uuid): Response
    {
        $organisation = $this->organisationRepository->getOrganisationById($uuid);
        if ($organisation === null) {
            throw $this->createNotFoundException(sprintf('No organisation with uuid %s', $uuid));
        }

        return $this->render('organisation/show.html.twig', ['organisation' => $organisation]);
    }
}
