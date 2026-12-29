<?php

// The classes of Laravel and BookStack that Attachment uses, as far as this check needs them.
namespace BookStack\App {
    class Model
    {
        public function __construct(array $attributes = [])
        {
            foreach ($attributes as $name => $value) {
                $this->$name = $value;
            }
        }

        public function __get(string $name): mixed
        {
            return null;
        }
    }
}

namespace BookStack\Users\Models {
    trait HasCreatorAndUpdater
    {
    }

    interface OwnableInterface
    {
    }
}

namespace Illuminate\Database\Eloquent\Factories {
    trait HasFactory
    {
    }
}

namespace {
    error_reporting(E_ALL & ~E_DEPRECATED);

    function url(string $path): string
    {
        return 'https://wiki.example' . $path;
    }

    function e(string $text): string
    {
        return htmlspecialchars($text);
    }

    require 'app/Uploads/Attachment.php';

    function contentFor(string $extension): string
    {
        $attachment = new BookStack\Uploads\Attachment([
            'id' => 5, 'name' => 'holiday', 'extension' => $extension, 'external' => false, 'path' => 'files/a',
        ]);

        return $attachment->editorContent()['text/html'];
    }

    foreach (['mov', 'm4v', 'MOV', 'mp4', 'webm', 'mkv', 'ogg', 'avi'] as $extension) {
        if (!str_contains(contentFor($extension), '<video')) {
            echo "a .$extension file does not become a video\n";
            exit(1);
        }
    }

    foreach (['pdf', 'zip'] as $extension) {
        if (str_contains(contentFor($extension), '<video')) {
            echo "a .$extension file became a video\n";
            exit(1);
        }
    }
}
