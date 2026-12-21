<?php

declare(strict_types=1);

namespace App\EventSubscriber;

use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\Messenger\Event\SendMessageToTransportsEvent;
use Symfony\Component\Messenger\Stamp\TransportMessageIdStamp;

// Gives each message that goes to a transport an id, for the logs of the
// worker. It does not touch HTTP responses.
class CorrelationIdSubscriber implements EventSubscriberInterface
{
    public static function getSubscribedEvents(): array
    {
        return [SendMessageToTransportsEvent::class => 'onSend'];
    }

    public function onSend(SendMessageToTransportsEvent $event): void
    {
        $envelope = $event->getEnvelope();
        if ($envelope->last(TransportMessageIdStamp::class) === null) {
            $event->setEnvelope($envelope->with(new TransportMessageIdStamp(bin2hex(random_bytes(8)))));
        }
    }
}
