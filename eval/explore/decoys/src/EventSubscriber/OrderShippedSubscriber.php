<?php

declare(strict_types=1);

namespace App\EventSubscriber;

use App\Event\OrderShippedEvent;
use Symfony\Bridge\Twig\Mime\TemplatedEmail;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\Mailer\MailerInterface;

class OrderShippedSubscriber implements EventSubscriberInterface
{
    public function __construct(private readonly MailerInterface $mailer)
    {
    }

    public static function getSubscribedEvents(): array
    {
        return [OrderShippedEvent::class => 'onOrderShipped'];
    }

    public function onOrderShipped(OrderShippedEvent $event): void
    {
        $email = (new TemplatedEmail())
            ->to($event->order->getCustomer()->getEmail())
            ->subject('Your order is on its way')
            ->htmlTemplate('emails/order_shipped.html.twig')
            ->context(['order' => $event->order]);
        $this->mailer->send($email);
    }
}
