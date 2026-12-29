<?php

// The classes that fetching a picture uses, as far as this check needs them.
namespace BookStack\Http {
    class HttpRequestService
    {
        public array $timeouts = [];

        public function buildClient(int $timeout, array $options = []): object
        {
            $this->timeouts[] = $timeout;

            return new class {
                public function sendRequest(object $request): object
                {
                    return new class {
                        public function getStatusCode(): int
                        {
                            return 200;
                        }

                        public function getHeader(string $name): array
                        {
                            return [];
                        }

                        public function getBody(): string
                        {
                            return 'picture';
                        }
                    };
                }
            };
        }
    }
}

namespace BookStack\Uploads {
    class ImageService
    {
    }
}

namespace GuzzleHttp\Psr7 {
    class Request
    {
        public function __construct(public string $method, public string $url)
        {
        }
    }
}

namespace {
    // An agent may move the number to the config, with 15 as the default.
    function config(string $name, mixed $default = null): mixed
    {
        return $default;
    }

    require 'app/Uploads/UserAvatars.php';

    $http = new BookStack\Http\HttpRequestService();
    $avatars = new BookStack\Uploads\UserAvatars(new BookStack\Uploads\ImageService(), $http);
    $fetch = new ReflectionMethod($avatars, 'getAvatarImageData');
    $picture = $fetch->invoke($avatars, 'https://pictures.example/1.png');

    if ($picture !== 'picture') {
        echo "the picture is not fetched\n";
        exit(1);
    }
    if ($http->timeouts !== [15]) {
        echo 'the time limit is ' . implode(', ', $http->timeouts) . " seconds, expected 15\n";
        exit(1);
    }
}
