// Makes the Symfony project of bin/eval-explore.sh larger, so the eval can show how the answers of
// explore_code change with the size of a project. The questions and their answers stay the same:
// only files that have nothing to do with them are added. Each size always gets the same files,
// so two runs of one size can be compared.
//
// The added files are modules: an entity with its repository, service, controller, form,
// templates, tests and migrations, about a subject such as Warehouse or SupplierRating. Their
// names leave out each word of the questions, such as order, invoice or refund, so no module can
// hold an answer.

export type ProjectSize = "s" | "m" | "l";

export const PROJECT_SIZES: readonly ProjectSize[] = ["s", "m", "l"];

export interface GeneratedFile {
    // Relative to the project folder, with forward slashes.
    path: string;
    content: string;
}

// The subjects of the modules. Size m takes the first ones, size l all of them, each also
// combined with each of MODULE_SUFFIXES.
const MODULE_SUBJECTS = [
    "Warehouse", "Supplier", "Product", "Article", "Comment", "Newsletter", "Ticket", "Review",
    "Campaign", "Employee", "Department", "Vehicle", "Booking", "Course", "Lesson", "Recipe",
    "Playlist", "Survey", "Badge", "Banner", "Faq", "Page", "Menu", "Tag", "Region",
    "Store", "Brand", "Carrier", "Coupon", "Wishlist", "Gallery", "Album", "Meeting", "Room",
    "Shift", "Team", "Skill", "Contract", "Partner", "Affiliate", "Feedback", "Poll", "Quiz",
    "Forum", "Reminder", "Holiday", "Budget", "Venue", "Sponsor", "Workshop",
];

const MODULE_SUFFIXES = ["Note", "Rating", "Schedule", "Setting"];

// Words of the questions in eval/explore/questions.json and of the classes they ask about. A
// module name that holds one could give a wrong answer that passes, or make the question about
// refunds, which has no answer in the code, answerable.
export const FORBIDDEN_NAME_WORDS = [
    "order", "invoice", "customer", "project", "token", "discount", "avatar", "vat", "stock",
    "refund", "pay", "export", "csv", "pdf", "request", "confirmation", "overdue", "purge",
    "event", "message", "asset", "session",
];

// How many modules each size adds, and how many migrations each module gets. Size s adds
// nothing: it is the project as it is. With the 34 files of eval/explore/project, m comes to
// about 350 files and l to about 3,000.
const MODULE_COUNTS: Record<ProjectSize, number> = { s: 0, m: 25, l: 250 };
const MIGRATIONS_PER_MODULE = 3;

// The names of the modules of a size, in a fixed order.
export function moduleNames(size: ProjectSize): string[] {
    const allNames: string[] = [...MODULE_SUBJECTS];
    for (const subject of MODULE_SUBJECTS) {
        for (const suffix of MODULE_SUFFIXES) {
            allNames.push(`${subject}${suffix}`);
        }
    }
    const count = MODULE_COUNTS[size];
    if (count > allNames.length) {
        throw new Error(`size ${size} needs ${count} modules, but there are only ${allNames.length} names`);
    }
    return allNames.slice(0, count);
}

// WarehouseNote -> warehouse_note
function snakeCase(name: string): string {
    return name.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
}

// WarehouseNote -> warehouse-note
function kebabCase(name: string): string {
    return snakeCase(name).replace(/_/g, "-");
}

// WarehouseNote -> warehouse note
function words(name: string): string {
    return snakeCase(name).replace(/_/g, " ");
}

// WarehouseNote -> Warehouse note
function label(name: string): string {
    const text = words(name);
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function entityFile(name: string): GeneratedFile {
    return {
        path: `src/Entity/${name}.php`,
        content: `<?php

declare(strict_types=1);

namespace App\\Entity;

use App\\Repository\\${name}Repository;
use Doctrine\\ORM\\Mapping as ORM;

#[ORM\\Entity(repositoryClass: ${name}Repository::class)]
#[ORM\\Table(name: '${snakeCase(name)}')]
class ${name}
{
    #[ORM\\Id]
    #[ORM\\GeneratedValue]
    #[ORM\\Column]
    private ?int $id = null;

    #[ORM\\Column(length: 120)]
    private string $title = '';

    #[ORM\\Column]
    private bool $archived = false;

    #[ORM\\Column]
    private \\DateTimeImmutable $createdAt;

    public function __construct()
    {
        $this->createdAt = new \\DateTimeImmutable();
    }

    public function getId(): ?int
    {
        return $this->id;
    }

    public function getTitle(): string
    {
        return $this->title;
    }

    public function setTitle(string $title): void
    {
        $this->title = $title;
    }

    public function isArchived(): bool
    {
        return $this->archived;
    }

    public function archive(): void
    {
        $this->archived = true;
    }

    public function getCreatedAt(): \\DateTimeImmutable
    {
        return $this->createdAt;
    }
}
`,
    };
}

function repositoryFile(name: string): GeneratedFile {
    return {
        path: `src/Repository/${name}Repository.php`,
        content: `<?php

declare(strict_types=1);

namespace App\\Repository;

use App\\Entity\\${name};
use Doctrine\\Bundle\\DoctrineBundle\\Repository\\ServiceEntityRepository;
use Doctrine\\Persistence\\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<${name}>
 */
class ${name}Repository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, ${name}::class);
    }

    /**
     * @return list<${name}>
     */
    public function findActiveCreatedBefore(\\DateTimeImmutable $date): array
    {
        return $this->createQueryBuilder('item')
            ->andWhere('item.archived = false')
            ->andWhere('item.createdAt < :date')
            ->setParameter('date', $date)
            ->getQuery()
            ->getResult();
    }
}
`,
    };
}

// moduleIndex gives each manager its own number of days, as real code differs.
function managerFile(name: string, moduleIndex: number): GeneratedFile {
    const keepDays = 60 + (moduleIndex % 12) * 15;
    return {
        path: `src/Service/${name}Manager.php`,
        content: `<?php

declare(strict_types=1);

namespace App\\Service;

use App\\Repository\\${name}Repository;
use Doctrine\\ORM\\EntityManagerInterface;

class ${name}Manager
{
    // A ${words(name)} that nobody changed for this long is archived.
    private const KEEP_DAYS = ${keepDays};

    public function __construct(
        private readonly ${name}Repository $repository,
        private readonly EntityManagerInterface $entityManager,
    ) {
    }

    public function archiveStale(\\DateTimeImmutable $now): int
    {
        $cutoff = $now->modify(sprintf('-%d days', self::KEEP_DAYS));
        $archived = 0;
        foreach ($this->repository->findActiveCreatedBefore($cutoff) as $item) {
            $item->archive();
            $archived++;
        }
        $this->entityManager->flush();

        return $archived;
    }
}
`,
    };
}

function controllerFile(name: string): GeneratedFile {
    const variable = name.charAt(0).toLowerCase() + name.slice(1);
    const routeName = snakeCase(name);
    const templateFolder = snakeCase(name);
    return {
        path: `src/Controller/${name}Controller.php`,
        content: `<?php

declare(strict_types=1);

namespace App\\Controller;

use App\\Entity\\${name};
use App\\Form\\${name}Type;
use App\\Repository\\${name}Repository;
use Doctrine\\ORM\\EntityManagerInterface;
use Symfony\\Bundle\\FrameworkBundle\\Controller\\AbstractController;
use Symfony\\Component\\HttpFoundation\\Request;
use Symfony\\Component\\HttpFoundation\\Response;
use Symfony\\Component\\Routing\\Attribute\\Route;
use Symfony\\Component\\Security\\Http\\Attribute\\IsGranted;

#[Route('/${kebabCase(name)}')]
#[IsGranted('ROLE_USER')]
class ${name}Controller extends AbstractController
{
    #[Route('', name: '${routeName}_index', methods: ['GET'])]
    public function index(${name}Repository $repository): Response
    {
        return $this->render('${templateFolder}/index.html.twig', ['items' => $repository->findBy(['archived' => false])]);
    }

    #[Route('/{id}', name: '${routeName}_show', methods: ['GET'])]
    public function show(${name} $${variable}): Response
    {
        return $this->render('${templateFolder}/show.html.twig', ['item' => $${variable}]);
    }

    #[Route('/{id}/edit', name: '${routeName}_edit', methods: ['GET', 'POST'])]
    public function edit(${name} $${variable}, Request $request, EntityManagerInterface $entityManager): Response
    {
        $form = $this->createForm(${name}Type::class, $${variable});
        $form->handleRequest($request);
        if ($form->isSubmitted() && $form->isValid()) {
            $entityManager->flush();

            return $this->redirectToRoute('${routeName}_show', ['id' => $${variable}->getId()]);
        }

        return $this->render('${templateFolder}/show.html.twig', ['item' => $${variable}, 'form' => $form]);
    }
}
`,
    };
}

function formFile(name: string): GeneratedFile {
    return {
        path: `src/Form/${name}Type.php`,
        content: `<?php

declare(strict_types=1);

namespace App\\Form;

use App\\Entity\\${name};
use Symfony\\Component\\Form\\AbstractType;
use Symfony\\Component\\Form\\Extension\\Core\\Type\\TextType;
use Symfony\\Component\\Form\\FormBuilderInterface;
use Symfony\\Component\\OptionsResolver\\OptionsResolver;

class ${name}Type extends AbstractType
{
    public function buildForm(FormBuilderInterface $builder, array $options): void
    {
        $builder->add('title', TextType::class, ['label' => '${snakeCase(name)}.title']);
    }

    public function configureOptions(OptionsResolver $resolver): void
    {
        $resolver->setDefaults(['data_class' => ${name}::class]);
    }
}
`,
    };
}

function templateFiles(name: string): GeneratedFile[] {
    const folder = snakeCase(name);
    return [
        {
            path: `templates/${folder}/index.html.twig`,
            content: `{% extends 'base.html.twig' %}

{% block body %}
    <h1>{{ '${folder}.title'|trans }}</h1>
    <ul>
        {% for item in items %}
            <li><a href="{{ path('${folder}_show', {id: item.id}) }}">{{ item.title }}</a></li>
        {% endfor %}
    </ul>
{% endblock %}
`,
        },
        {
            path: `templates/${folder}/show.html.twig`,
            content: `{% extends 'base.html.twig' %}

{% block body %}
    <h1>{{ item.title }}</h1>
    <p>{{ item.createdAt|date('Y-m-d') }}</p>
    {% if form is defined %}
        {{ form(form) }}
    {% endif %}
{% endblock %}
`,
        },
    ];
}

function testFiles(name: string): GeneratedFile[] {
    return [
        {
            path: `tests/Controller/${name}ControllerTest.php`,
            content: `<?php

declare(strict_types=1);

namespace App\\Tests\\Controller;

use Symfony\\Bundle\\FrameworkBundle\\Test\\WebTestCase;

class ${name}ControllerTest extends WebTestCase
{
    public function testIndexNeedsLogin(): void
    {
        $client = static::createClient();
        $client->request('GET', '/${kebabCase(name)}');

        self::assertResponseRedirects('/login');
    }
}
`,
        },
        {
            path: `tests/Service/${name}ManagerTest.php`,
            content: `<?php

declare(strict_types=1);

namespace App\\Tests\\Service;

use App\\Entity\\${name};
use PHPUnit\\Framework\\TestCase;

class ${name}ManagerTest extends TestCase
{
    public function testArchive(): void
    {
        $item = new ${name}();
        $item->archive();

        self::assertTrue($item->isArchived());
    }
}
`,
        },
    ];
}

// A Doctrine migration version: a fixed start date plus one hour per migration, so each size
// always gets the same names.
function migrationVersion(migrationIndex: number): string {
    const start = Date.UTC(2023, 0, 2, 9, 0, 0);
    const date = new Date(start + migrationIndex * 60 * 60 * 1000);
    const parts = [
        date.getUTCFullYear(),
        date.getUTCMonth() + 1,
        date.getUTCDate(),
        date.getUTCHours(),
        date.getUTCMinutes(),
        date.getUTCSeconds(),
    ];
    return parts.map((part, index) => String(part).padStart(index === 0 ? 4 : 2, "0")).join("");
}

function migrationFile(migrationIndex: number, description: string, upSql: string, downSql: string): GeneratedFile {
    const version = migrationVersion(migrationIndex);
    return {
        path: `migrations/Version${version}.php`,
        content: `<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\\DBAL\\Schema\\Schema;
use Doctrine\\Migrations\\AbstractMigration;

final class Version${version} extends AbstractMigration
{
    public function getDescription(): string
    {
        return '${description}';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('${upSql}');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('${downSql}');
    }
}
`,
    };
}

// The migrations of one module: one that makes its table, then ones that add a column each.
function migrationFiles(name: string, firstMigrationIndex: number): GeneratedFile[] {
    const table = snakeCase(name);
    const files: GeneratedFile[] = [
        migrationFile(
            firstMigrationIndex,
            `Create ${table}`,
            `CREATE TABLE ${table} (id INT AUTO_INCREMENT NOT NULL, title VARCHAR(120) NOT NULL, PRIMARY KEY(id))`,
            `DROP TABLE ${table}`,
        ),
    ];
    const addedColumns = ["archived TINYINT(1) DEFAULT 0 NOT NULL", "created_at DATETIME NOT NULL"];
    for (let index = 1; index < MIGRATIONS_PER_MODULE; index++) {
        const column = addedColumns[(index - 1) % addedColumns.length] ?? "";
        const columnName = column.split(" ")[0];
        files.push(
            migrationFile(
                firstMigrationIndex + index,
                `Add ${columnName} to ${table}`,
                `ALTER TABLE ${table} ADD ${column}`,
                `ALTER TABLE ${table} DROP ${columnName}`,
            ),
        );
    }
    return files;
}

function translationFiles(names: string[]): GeneratedFile[] {
    const lines: string[] = [];
    for (const name of names) {
        lines.push(`${snakeCase(name)}:`);
        lines.push(`    title: '${label(name)}'`);
    }
    return [{ path: "translations/messages.en.yaml", content: `${lines.join("\n")}\n` }];
}

// The files a size adds to the project, in a fixed order. Size s adds none.
export function growProject(size: ProjectSize): GeneratedFile[] {
    const names = moduleNames(size);
    const files: GeneratedFile[] = [];
    let migrationIndex = 0;
    names.forEach((name, moduleIndex) => {
        files.push(entityFile(name));
        files.push(repositoryFile(name));
        files.push(managerFile(name, moduleIndex));
        files.push(controllerFile(name));
        files.push(formFile(name));
        files.push(...templateFiles(name));
        files.push(...testFiles(name));
        files.push(...migrationFiles(name, migrationIndex));
        migrationIndex += MIGRATIONS_PER_MODULE;
    });
    if (names.length > 0) {
        files.push(...translationFiles(names));
    }
    return files;
}
