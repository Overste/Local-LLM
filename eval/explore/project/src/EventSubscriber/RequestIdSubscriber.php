<?php

declare(strict_types=1);

namespace App\EventSubscriber;

use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

class RequestIdSubscriber implements EventSubscriberInterface
{
    private const HEADER = 'X-Request-Id';

    public static function getSubscribedEvents(): array
    {
        return [
            KernelEvents::REQUEST => 'onRequest',
            KernelEvents::RESPONSE => 'onResponse',
        ];
    }

    public function onRequest(RequestEvent $event): void
    {
        $request = $event->getRequest();
        if (!$request->headers->has(self::HEADER)) {
            $request->headers->set(self::HEADER, bin2hex(random_bytes(8)));
        }
    }

    public function onResponse(ResponseEvent $event): void
    {
        $requestId = $event->getRequest()->headers->get(self::HEADER);
        $event->getResponse()->headers->set(self::HEADER, $requestId);
    }
}
