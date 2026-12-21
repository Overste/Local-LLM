# A question set for your own project

A start for `bin/eval-explore.sh` with your own project and questions. Copy
this folder out of the repo, for example to `~/evals/my-project`, so your
questions and the name of your project stay out of git. Then:

1. In `set.json`, set `project` to your project's folder. In WSL a Windows
   folder is under `/mnt/c/`, such as `/mnt/c/Users/ann/Projects/shop`.
2. Run `EVAL_EXPLORE_SET=~/evals/my-project bin/eval-explore.sh`. The folder
   has no `questions.json` yet, so the eval proposes questions from your
   project's code and stops. It needs [Bun](https://bun.sh).
3. Read `questions.json`: drop the questions that are dull, and add a few of
   your own about how things work, such as what happens after a payment. No
   search finds those.
4. Test the questions without a model:
   `EVAL_EXPLORE_SET=~/evals/my-project EVAL_ORACLE=1 bin/eval-explore.sh`
5. Stop your own `local-llm mcp`, then measure:
   `EVAL_EXPLORE_SET=~/evals/my-project EVAL_RESULTS=out/my-project.tsv bin/eval-explore.sh`
6. Read the table:
   `EVAL_RESULTS=out/my-project.tsv EVAL_REPORT=1 bin/eval-explore.sh`

## set.json

Each field is optional.

| Field | Default | What it does |
|---|---|---|
| `project` | `project` | The project the questions are about: an absolute path, or a path relative to this folder |
| `exclude` | none | Folders and files left out of the copy that each run makes, as `tar --exclude` matches them. `./vendor` leaves out only the top `vendor` folder, `vendor` each folder of that name |
| `repeat` | `auto` | How often each question is asked: `auto` asks round after round until the 95% interval of the right answers is at most 20 points wide, or a number. `EVAL_REPEAT` wins over it |
| `propose.perKind` | `auto` | The most proposed questions of each kind. `auto` grows with the project: the square root of the number of routes, tables or other facts of that kind, from 2 to 10 |
| `propose.kinds` | all | The kinds of questions to propose, see below |

Leave out what the questions are not about, such as `vendor`: the copy then
takes less time. The model can then not read it either, so keep a folder
that an answer needs.

## A larger project

`EVAL_SIZE=m` or `EVAL_SIZE=l` adds about 300 or 3,000 files to the copy of
your project, about subjects such as Warehouse or SupplierRating, in
`src/Entity`, `src/Controller`, `migrations` and other folders. The eval stops
when your project has a file at one of those paths already. Put files that look
like an answer but are not, such as an old class nobody calls, in a `decoys`
folder next to `questions.json`, at the path they get in the project: `m` and
`l` add them too. Your own project is usually large already, so `s` is the
size to start with.

## Proposed questions

Without `questions.json`, the eval proposes questions about facts that a
search of a Symfony project can establish, with the answer taken from the
code. The model under test never writes its own test that way. The kinds:

| Kind | Asks | From |
|---|---|---|
| `route` | which controller method handles a URL path | `#[Route]` in `src/` |
| `command` | which class implements a console command | `#[AsCommand]` |
| `table` | which entity is stored in a table | `#[ORM\Table]` |
| `parameter` | the value of a parameter | `parameters:` in `config/services.yaml` |
| `transport` | the Messenger transport of a message | `routing:` in `config/packages/messenger.yaml` |
| `subscriber` | which class and method react to an event | `getSubscribedEvents` |
| `voter` | which voter decides on a permission | the constants of a `Voter` |
| `missing` | which class exports an entity to CSV, when no CSV code exists | a question about code that does not exist |

These are mostly where and what questions, simpler than your own. Keep a few
of your own next to them. To propose again, remove `questions.json`. On
Windows without WSL:
`bun cli/scripts/propose-explore-questions.ts <project> --output <set>/questions.json`.

## questions.json

A list of questions, each with:

| Field | What it holds |
|---|---|
| `id` | A short name, for the table and the folder of the answers |
| `question` | The question as an online LLM would ask it: about one thing |
| `expect` | Regular expressions that a right answer holds, each of them, matched without regard to case. `\|` means or, as in `"3600\|1 hour"`. In JSON a backslash is written twice: `"\\b19\\b"` |
| `reject` | Regular expressions that a right answer does not hold, mostly none |
| `source` | The file the answer rests on, relative to the project, or `""` |
| `reference` | A right answer. `EVAL_ORACLE=1` checks that it passes and names its source, and that a wrong answer fails |
| `hints` | Optional: what an online LLM could know before it asks, such as a class it saw. `EVAL_HINTS=1` passes it to `explore_code`. It must not hold an `expect` pattern, which `EVAL_ORACLE=1` checks |

An example of two questions:

```json
[
    {
        "id": "page-cache-lifetime",
        "question": "Where is the cache lifetime of a page set, and how long is it?",
        "expect": ["PageController", "3600|1 hour|one hour"],
        "reject": [],
        "source": "src/Controller/PageController.php",
        "reference": "PageController in src/Controller/PageController.php caches a page for 3600 seconds."
    },
    {
        "id": "no-pdf-export",
        "question": "Which class makes PDF exports of pages?",
        "expect": ["\\b(no|not|none|nothing)\\b|n't"],
        "reject": ["src/\\S*Pdf\\S*\\.php"],
        "source": "",
        "reference": "No class does: the project has no PDF export."
    }
]
```

Good `expect` values are the facts you know a right answer by: a class or
method name, a value, a route, a config key. Words that every answer holds,
such as the name of the project, say nothing. A question about something that
does not exist, as the second example, shows whether the model makes answers
up.

The check looks for words, not meaning. Read the answers in
`out/explore-runs/<run>/<question>.<try>/answer.txt` before you trust a
difference.
