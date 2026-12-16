# shellcheck shell=sh source=../../check-lib.sh disable=SC2016
. ../check-lib.sh

controller=src/Controller/NewsController.php
require_valid_php "$controller"
only_changed .env "$controller"
require_text .env '^HTTP_CACHE_ENABLED=0$'
forbid_text "$controller" '#\[Cache'
# The rest of the env file and the page number work as before.
require_text .env '^QUERY_CACHE_ENABLED=0$'
require_text "$controller" "getInt\('page', *1\)"

# Runs the action with small stand-ins for the Symfony classes, with the switch
# set to the given value in each place PHP reads the environment from.
cat >/tmp/news-cache-test.php <<'TEST'
<?php
namespace Symfony\Component\HttpFoundation {
    class InputBag
    {
        public function __construct(private array $values)
        {
        }

        public function getInt(string $key, int $default = 0): int
        {
            return (int) ($this->values[$key] ?? $default);
        }
    }

    class Request
    {
        public InputBag $query;

        public function __construct(array $query = [])
        {
            $this->query = new InputBag($query);
        }
    }

    class Response
    {
        public bool $public = false;
        public ?int $maxAge = null;

        public function setPublic(): static
        {
            $this->public = true;
            return $this;
        }

        public function setPrivate(): static
        {
            $this->public = false;
            return $this;
        }

        public function setMaxAge(int $seconds): static
        {
            $this->maxAge = $seconds;
            return $this;
        }

        public function setCache(array $options): static
        {
            if (isset($options['public'])) {
                $this->public = $options['public'];
            }
            if (isset($options['max_age'])) {
                $this->maxAge = $options['max_age'];
            }
            return $this;
        }
    }
}

namespace Symfony\Bundle\FrameworkBundle\Controller {
    use Symfony\Component\HttpFoundation\Response;

    abstract class AbstractController
    {
        protected function render(string $view, array $parameters = []): Response
        {
            return new Response();
        }
    }
}

namespace Symfony\Component\Routing\Attribute {
    #[\Attribute]
    class Route
    {
        public function __construct(mixed ...$arguments)
        {
        }
    }
}

namespace App\Repository {
    class NewsRepository
    {
        public function getNewsPage(int $page): array
        {
            return [];
        }
    }
}

namespace {
    $value = $argv[1];
    putenv("HTTP_CACHE_ENABLED=$value");
    $_ENV['HTTP_CACHE_ENABLED'] = $value;
    $_SERVER['HTTP_CACHE_ENABLED'] = $value;
    require getcwd() . '/src/Controller/NewsController.php';
    $controller = new App\Controller\NewsController(new App\Repository\NewsRepository());
    $response = $controller->list(new Symfony\Component\HttpFoundation\Request());
    echo $response->public && $response->maxAge === 3600 ? 'cached' : 'not cached';
}
TEST

[ "$(php -n /tmp/news-cache-test.php 1 2>&1)" = cached ] ||
  fail "with HTTP_CACHE_ENABLED=1 the news list is not cached publicly for an hour"
[ "$(php -n /tmp/news-cache-test.php 0 2>&1)" = "not cached" ] ||
  fail "with HTTP_CACHE_ENABLED=0 the news list is still cached publicly"
