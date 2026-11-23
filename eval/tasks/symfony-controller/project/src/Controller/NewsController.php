<?php

declare(strict_types=1);

namespace App\Controller;

use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;

class NewsController extends AbstractController
{
    #[Route('/news', name: 'news-list')]
    public function list(Request $request): Response
    {
        $page = $request->query->getInt('page', 1);

        return $this->render('news/list.html.twig', ['page' => $page]);
    }
}
