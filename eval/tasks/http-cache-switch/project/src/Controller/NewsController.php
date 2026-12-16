<?php

declare(strict_types=1);

namespace App\Controller;

use App\Repository\NewsRepository;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;

class NewsController extends AbstractController
{
    public function __construct(private NewsRepository $newsRepository)
    {
    }

    #[Route('/news', name: 'news-list')]
    public function list(Request $request): Response
    {
        $page = $request->query->getInt('page', 1);
        $news = $this->newsRepository->getNewsPage($page);

        $response = $this->render('news/list.html.twig', ['news' => $news, 'page' => $page]);
        $response->setPublic();
        $response->setMaxAge(3600);

        return $response;
    }
}
