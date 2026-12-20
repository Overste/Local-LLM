<?php

declare(strict_types=1);

namespace App\Controller;

use App\Entity\Project;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/projects')]
class ProjectController extends AbstractController
{
    #[Route('/{id}', name: 'project_show', methods: ['GET'])]
    #[IsGranted('PROJECT_VIEW', 'project')]
    public function show(Project $project): Response
    {
        return $this->render('project/show.html.twig', ['project' => $project]);
    }

    #[Route('/{id}/edit', name: 'project_edit', methods: ['POST'])]
    #[IsGranted('PROJECT_EDIT', 'project')]
    public function edit(Project $project, Request $request, EntityManagerInterface $entityManager): Response
    {
        $project->setName($request->getPayload()->getString('name'));
        $entityManager->flush();

        return $this->redirectToRoute('project_show', ['id' => $project->getId()]);
    }
}
