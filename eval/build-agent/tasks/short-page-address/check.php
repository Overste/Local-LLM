<?php

// The classes of Laravel and BookStack that SlugGenerator uses, as far as this check needs them.
namespace BookStack\App {
    class Model
    {
    }

    interface SluggableInterface
    {
    }
}

namespace BookStack\Entities\Models {
    class Entity extends \BookStack\App\Model
    {
    }

    class BookChild extends Entity
    {
    }
}

namespace BookStack\Users\Models {
    class User extends \BookStack\App\Model
    {
    }
}

namespace Illuminate\Support {
    class Str
    {
        public static function slug(string $title): string
        {
            return trim(preg_replace('/[^a-z0-9]+/', '-', strtolower($title)), '-');
        }

        public static function random(int $length): string
        {
            return substr(str_repeat('xyz', $length), 0, $length);
        }

        public static function limit(string $value, int $limit = 100, string $end = '...'): string
        {
            if (strlen($value) <= $limit) {
                return $value;
            }

            return rtrim(substr($value, 0, $limit)) . $end;
        }

        public static function substr(string $string, int $start, ?int $length = null): string
        {
            return substr($string, $start, $length);
        }

        public static function length(string $value): int
        {
            return strlen($value);
        }
    }
}

namespace {
    // The PHP of the container has no mbstring. The slugs here are plain ASCII.
    if (!function_exists('mb_substr')) {
        function mb_substr(string $string, int $start, ?int $length = null): string
        {
            return substr($string, $start, $length);
        }

        function mb_strlen(string $string): int
        {
            return strlen($string);
        }
    }

    require 'app/Entities/Tools/SlugGenerator.php';

    // Says that no slug is in use yet.
    class PageStub extends BookStack\Entities\Models\Entity implements BookStack\App\SluggableInterface
    {
        public ?int $id = null;

        public function newQuery(): object
        {
            return new class {
                public function where(mixed ...$conditions): self
                {
                    return $this;
                }

                public function count(): int
                {
                    return 0;
                }
            };
        }
    }

    function slugFor(string $name): string
    {
        return (new BookStack\Entities\Tools\SlugGenerator())->generate(new PageStub(), $name);
    }

    if (slugFor('How to Bake Bread') !== 'how-to-bake-bread') {
        echo "a short name gives another URL than before\n";
        exit(1);
    }

    $longName = str_repeat('abcdefghij', 12);
    if (slugFor($longName) !== substr($longName, 0, 80)) {
        echo 'a name of 120 letters gives ' . strlen(slugFor($longName)) . " characters, expected its first 80\n";
        exit(1);
    }

    // The 80th character of this slug is a dash.
    $slug = slugFor(str_repeat('a', 79) . ' ' . str_repeat('b', 30));
    if (str_ends_with($slug, '-') || strlen($slug) > 80 || strlen($slug) < 70) {
        echo "the cut part of the URL ends wrong: $slug\n";
        exit(1);
    }
}
