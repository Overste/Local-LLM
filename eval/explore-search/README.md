# Projects to improve the search with

`explore_code` searches the project for the words of the question before the
local model starts (`cli/src/explore-search.ts`). `bin/eval-explore-search.sh`
measures that search on the projects in this folder, without a model:

| Folder | Project | Mostly | Files |
|---|---|---|---|
| `bookstack` | [BookStackApp/BookStack](https://github.com/BookStackApp/BookStack) | PHP | 2,642 |
| `healthchecks` | [healthchecks/healthchecks](https://github.com/healthchecks/healthchecks) | Python | 1,285 |
| `excalidraw` | [excalidraw/excalidraw](https://github.com/excalidraw/excalidraw) | TypeScript | 1,482 |

**These projects are for improving the search.** Change the search, measure
here, and keep what helps. The projects in `eval/explore-projects` stay apart:
they are only for measuring, so a score there still says something about a
project the search was never adjusted to.

## Where the questions come from

Nobody wrote questions for these projects. The eval takes them from the
history: the subject of a commit, such as "Fix the parsing of email addresses
with multiple @ symbols", says in a person's words what changed, and the files
that commit changed are where to look. It asks the last 100 such subjects of
each project, and counts how often one of those files is the first hit, among
the first three, and among all hits (at most 8).

The column `right code` goes further: it counts how often the code that the
search shows holds a line that the commit changed, in the file where it
changed it. A question whose changed lines are all gone again is left out of
that column.

Left out are merges, commits about dependencies, releases and reverts,
subjects of fewer than four words, commits that changed more than ten files,
and changed files that are tests or documentation or that the project no
longer has. See `cli/src/explore-search-questions.ts`.

Two things make these questions easier than real ones. The files are searched
as they are at the pinned commit, so they already hold the change that the
subject describes. And a subject often names a class or a setting. The report
therefore counts the questions with a code name apart from the ones in plain
words: the second number is closer to what someone asks who has not seen the
code.

## Running it

```sh
bin/eval-explore-search.sh                # all projects
bin/eval-explore-search.sh healthchecks   # only this one
EVAL_VERBOSE=1 bin/eval-explore-search.sh # the place of the file for each question
```

It needs Bun, git and jq, and no model, Docker or `local-llm`. The first run
fetches each project with its last 600 commits to `out/explore-search-projects/`,
about 200 MB together, so their code is not in this repository. A run takes
about a minute.

Each `set.json` names the repository and the commit. To add a project, add a
folder with such a `set.json`. To measure a question set of
`bin/eval-explore.sh` instead, which also shows how many facts of
the answers are in the code the search shows:

```sh
bun cli/scripts/measure-explore-search.ts eval/explore/project --questions eval/explore/questions.json --verbose
```
