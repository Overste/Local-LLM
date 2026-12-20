<?php

declare(strict_types=1);

namespace App\EventSubscriber;

use App\Event\OrderPaidEvent;
use App\Message\GenerateInvoicePdf;
use App\Message\SendOrderConfirmation;
use App\Service\InvoiceCreator;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\Messenger\MessageBusInterface;

class OrderPaidSubscriber implements EventSubscriberInterface
{
    public function __construct(
        private readonly InvoiceCreator $invoiceCreator,
        private readonly MessageBusInterface $messageBus,
    ) {
    }

    public static function getSubscribedEvents(): array
    {
        return [OrderPaidEvent::class => 'onOrderPaid'];
    }

    public function onOrderPaid(OrderPaidEvent $event): void
    {
        $invoice = $this->invoiceCreator->createFor($event->order);
        $this->messageBus->dispatch(new GenerateInvoicePdf((int) $invoice->getId()));
        $this->messageBus->dispatch(new SendOrderConfirmation((int) $event->order->getId()));
    }
}
