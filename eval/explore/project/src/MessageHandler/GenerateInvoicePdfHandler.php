<?php

declare(strict_types=1);

namespace App\MessageHandler;

use App\Entity\Invoice;
use App\Message\GenerateInvoicePdf;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Twig\Environment;

#[AsMessageHandler]
class GenerateInvoicePdfHandler
{
    public function __construct(
        private readonly EntityManagerInterface $entityManager,
        private readonly Environment $twig,
        private readonly string $projectDir,
    ) {
    }

    public function __invoke(GenerateInvoicePdf $message): void
    {
        $invoice = $this->entityManager->find(Invoice::class, $message->invoiceId);
        if ($invoice === null) {
            return;
        }

        $html = $this->twig->render('invoice/pdf.html.twig', ['invoice' => $invoice]);
        $pdfPath = sprintf('%s/var/invoices/%s.pdf', $this->projectDir, $invoice->getNumber());
        file_put_contents($pdfPath, $this->renderPdf($html));
        $invoice->setPdfPath($pdfPath);
        $this->entityManager->flush();
    }

    private function renderPdf(string $html): string
    {
        // A stand-in for the PDF library.
        return $html;
    }
}
