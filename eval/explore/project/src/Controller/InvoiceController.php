<?php

declare(strict_types=1);

namespace App\Controller;

use App\Entity\Invoice;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Symfony\Component\HttpFoundation\ResponseHeaderBag;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/invoices')]
class InvoiceController extends AbstractController
{
    #[Route('/{id}/pdf', name: 'invoice_pdf', methods: ['GET'])]
    public function download(Invoice $invoice): BinaryFileResponse
    {
        if ($invoice->getOrder()->getCustomer() !== $this->getUser()) {
            throw $this->createAccessDeniedException();
        }
        $pdfPath = $invoice->getPdfPath();
        if ($pdfPath === null) {
            throw new NotFoundHttpException('The PDF of this invoice is not ready yet.');
        }

        $response = new BinaryFileResponse($pdfPath);
        $response->setContentDisposition(ResponseHeaderBag::DISPOSITION_ATTACHMENT, $invoice->getNumber() . '.pdf');

        return $response;
    }
}
