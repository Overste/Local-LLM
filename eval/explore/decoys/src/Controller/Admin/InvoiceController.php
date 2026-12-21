<?php

declare(strict_types=1);

namespace App\Controller\Admin;

use App\Entity\Invoice;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

#[Route('/admin/invoice')]
#[IsGranted('ROLE_ADMIN')]
class InvoiceController extends AbstractController
{
    // An HTML page that looks like the PDF, for the back office to print.
    #[Route('/{id}/print', name: 'admin_invoice_print', methods: ['GET'])]
    public function print(Invoice $invoice): Response
    {
        return $this->render('invoice/pdf.html.twig', ['invoice' => $invoice]);
    }
}
