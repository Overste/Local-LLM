<?php

declare(strict_types=1);

namespace App\Controller;

use App\Entity\Order;
use App\Service\OrderCanceller;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\RedirectResponse;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/orders')]
class OrderController extends AbstractController
{
    public function __construct(private readonly OrderCanceller $orderCanceller)
    {
    }

    #[Route('/{id}/cancel', name: 'order_cancel', methods: ['POST'])]
    public function cancel(Order $order): RedirectResponse
    {
        if ($order->getCustomer() !== $this->getUser()) {
            throw $this->createAccessDeniedException();
        }
        $this->orderCanceller->cancel($order);
        $this->addFlash('success', 'Your order has been cancelled.');

        return $this->redirectToRoute('order_list');
    }
}
