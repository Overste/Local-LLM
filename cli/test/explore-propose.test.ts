import { expect, test } from "bun:test";
import { proposeQuestions, questionCountFor } from "../src/explore-propose.ts";
import type { ProjectFile, ProposedQuestion } from "../src/explore-propose.ts";

const controller: ProjectFile = {
    path: "src/Controller/InvoiceController.php",
    content: [
        "<?php",
        "#[Route('/invoices')]",
        "class InvoiceController extends AbstractController",
        "{",
        "    #[Route('/{id}/pdf', name: 'invoice_pdf', methods: ['GET'])]",
        "    #[IsGranted('ROLE_USER')]",
        "    public function download(Invoice $invoice): Response",
        "    {",
        "    }",
        "}",
    ].join("\n"),
};

const entity: ProjectFile = {
    path: "src/Entity/Customer.php",
    content: [
        "<?php",
        "#[ORM\\Entity]",
        "#[ORM\\Table(name: 'shop_customer')]",
        "#[ORM\\UniqueConstraint(name: 'uniq_email', columns: ['email'])]",
        "class Customer",
        "{",
        "}",
    ].join("\n"),
};

const command: ProjectFile = {
    path: "src/Command/PurgeCommand.php",
    content: "<?php\n#[AsCommand(name: 'app:purge', description: 'Purges')]\nclass PurgeCommand extends Command\n{\n}\n",
};

const services: ProjectFile = {
    path: "config/services.yaml",
    content: [
        "parameters:",
        "    app.max_bytes: 2097152",
        "    app.upload_dir: '%kernel.project_dir%/var/uploads'",
        "    app.mode: 'strict'",
        "",
        "services:",
        "    _defaults:",
        "        autowire: true",
    ].join("\n"),
};

const messenger: ProjectFile = {
    path: "config/packages/messenger.yaml",
    content: "framework:\n    messenger:\n        routing:\n            App\\Message\\SendMail: async\n        transports:\n            async: 'x'\n",
};

const subscriber: ProjectFile = {
    path: "src/EventSubscriber/PaidSubscriber.php",
    content: "<?php\nclass PaidSubscriber implements EventSubscriberInterface\n{\n    public static function getSubscribedEvents(): array\n    {\n        return [OrderPaidEvent::class => 'onPaid', KernelEvents::REQUEST => 'onRequest'];\n    }\n}\n",
};

const voter: ProjectFile = {
    path: "src/Security/ProjectVoter.php",
    content: "<?php\nclass ProjectVoter extends Voter\n{\n    public const EDIT = 'PROJECT_EDIT';\n}\n",
};

const allFiles = [controller, entity, command, services, messenger, subscriber, voter];

function byId(questions: ProposedQuestion[], id: string): ProposedQuestion | undefined {
    return questions.find((question) => question.id === id);
}

test("a route joins the class prefix and the method path, past other attributes", () => {
    const question = byId(proposeQuestions(allFiles), "route-invoices-id-pdf");
    expect(question?.question).toBe("Which controller method handles the URL path /invoices/{id}/pdf?");
    expect(question?.expect).toEqual(["\\bInvoiceController\\b", "\\bdownload\\b"]);
    expect(question?.source).toBe("src/Controller/InvoiceController.php");
});

test("a table is found past other attributes of the entity", () => {
    expect(byId(proposeQuestions(allFiles), "table-shop-customer")?.expect).toEqual(["\\bCustomer\\b"]);
});

test("a console command names its class", () => {
    expect(byId(proposeQuestions(allFiles), "command-app-purge")?.expect).toEqual(["\\bPurgeCommand\\b"]);
});

test("parameters skip a value built from another parameter and drop the quotes", () => {
    const questions = proposeQuestions(allFiles);
    expect(byId(questions, "parameter-app-max-bytes")?.expect).toEqual(["\\b2097152\\b"]);
    expect(byId(questions, "parameter-app-mode")?.expect).toEqual(["\\bstrict\\b"]);
    expect(byId(questions, "parameter-app-upload-dir")).toBeUndefined();
});

test("messenger routing names the transport of a message by its short class name", () => {
    const question = byId(proposeQuestions(allFiles), "transport-sendmail");
    expect(question?.question).toContain("SendMail");
    expect(question?.expect).toEqual(["\\basync\\b"]);
});

test("a subscriber counts only events named by their class", () => {
    const questions = proposeQuestions(allFiles);
    expect(byId(questions, "subscriber-orderpaidevent")?.expect).toEqual(["\\bPaidSubscriber\\b", "\\bonPaid\\b"]);
    expect(questions.filter((question) => question.id.startsWith("subscriber-"))).toHaveLength(1);
});

test("a voter is asked about each of its permissions", () => {
    expect(byId(proposeQuestions(allFiles), "voter-project-edit")?.expect).toEqual(["\\bProjectVoter\\b"]);
});

test("the question about missing code asks about a CSV export of an entity", () => {
    const question = byId(proposeQuestions(allFiles), "missing-csv-export");
    expect(question?.question).toBe("Which class exports Customer records to a CSV file?");
    expect(question?.source).toBe("");
});

test("no question about a CSV export when the project has CSV code", () => {
    const csvFile: ProjectFile = { path: "src/Service/CsvWriter.php", content: "<?php\nclass CsvWriter\n{\n}\n" };
    expect(byId(proposeQuestions([...allFiles, csvFile]), "missing-csv-export")).toBeUndefined();
});

test("per kind and the kinds limit the list", () => {
    const secondEntity: ProjectFile = { path: "src/Entity/Order.php", content: "<?php\n#[ORM\\Table(name: 'shop_order')]\nclass Order\n{\n}\n" };
    const questions = proposeQuestions([...allFiles, secondEntity], { perKind: 1, kinds: ["table"] });
    expect(questions.map((question) => question.id)).toEqual(["table-shop-customer"]);
});

test("two questions with the same id get a number", () => {
    const otherVoter: ProjectFile = { path: "src/Security/OtherVoter.php", content: "<?php\nclass OtherVoter extends Voter\n{\n    const EDIT = 'PROJECT_EDIT';\n}\n" };
    const ids = proposeQuestions([voter, otherVoter], { perKind: 5, kinds: ["voter"] }).map((question) => question.id);
    expect(ids).toEqual(["voter-project-edit", "voter-project-edit-2"]);
});

test("a project without any of the facts gets no questions", () => {
    expect(proposeQuestions([{ path: "README.md", content: "hello" }])).toEqual([]);
});

test("questionCountFor gives more questions for more facts, from 2 to 10, with perKind auto", () => {
    expect(questionCountFor(0, "auto")).toBe(0);
    expect(questionCountFor(1, "auto")).toBe(1);
    expect(questionCountFor(4, "auto")).toBe(2);
    expect(questionCountFor(30, "auto")).toBe(6);
    expect(questionCountFor(400, "auto")).toBe(10);
    expect(questionCountFor(30, 3)).toBe(3);
    expect(questionCountFor(2, 3)).toBe(2);
});
