<?php

declare(strict_types=1);

namespace App\Service;

use App\Entity\Customer;
use Symfony\Component\HttpFoundation\File\UploadedFile;

class AvatarUploader
{
    private const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

    public function __construct(
        private readonly int $avatarMaxBytes,
        private readonly string $avatarDir,
    ) {
    }

    public function upload(Customer $customer, UploadedFile $file): string
    {
        if ($file->getSize() > $this->avatarMaxBytes) {
            throw new \InvalidArgumentException('The avatar is too large.');
        }
        if (!in_array($file->getMimeType(), self::ALLOWED_TYPES, true)) {
            throw new \InvalidArgumentException('The avatar must be a PNG, JPEG or WebP image.');
        }

        $fileName = sprintf('%d.%s', $customer->getId(), $file->guessExtension());
        $file->move($this->avatarDir, $fileName);

        return $fileName;
    }
}
