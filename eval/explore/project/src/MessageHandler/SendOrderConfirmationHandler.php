<?php

declare(strict_types=1);

namespace App\MessageHandler;

use App\Entity\Order;
use App\Message\SendOrderConfirmation;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bridge\Twig\Mime\TemplatedEmail;
use Symfony\Component\Mailer\MailerInterface;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;

#[AsMessageHandler]
class SendOrderConfirmationHandler
{
    public function __construct(
        private readonly EntityManagerInterface $entityManager,
        private readonly MailerInterface $mailer,
    ) {
    }

    public function __invoke(SendOrderConfirmation $message): void
    {
        $order = $this->entityManager->find(Order::class, $message->orderId);
        if ($order === null) {
            return;
        }

        $email = (new TemplatedEmail())
            ->to($order->getCustomer()->getEmail())
            ->subject('Thank you for your order')
            ->htmlTemplate('emails/order_confirmation.html.twig')
            ->context(['order' => $order]);
        $this->mailer->send($email);
    }
}
