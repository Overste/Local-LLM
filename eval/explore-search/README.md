# Projects to improve the search with

`explore_code` searches the project for the words of the question before the
local model starts (`opencode/config/search/explore-search.ts`). `bin/eval-explore-search.sh`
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

## Questions in plain words

A commit subject is written by someone who knows the code, and often shares
its words. Someone who asks `explore_code` a question has not seen the code:
"After how long without activity is a user logged out?" shares no word with
`'lifetime' => env('SESSION_LIFETIME', 120)`. So each project also has a
`questions.json` with 12 such questions, in the format of
`eval/explore/questions.json`: the `source` is the file to find, and `expect`
holds the facts of the answer. They avoid the names the code uses, and most
ask for a number or a time that one line of the code sets.

`explore_code` asks the local model which words the code for a question may
hold, and searches for those too (`opencode/config/search/explore-words.ts`). To measure that
without a model, `extra-words.json` holds the words that `gemma4:e4b`
(`gemma-4-E4B-it`, Q4_K_M, with llama.cpp) gave for each of these questions
and for the ones of `eval/explore`. The eval prints the table twice: with the
words of the question only, and with those extra words. The extra words never
change the files that the words of the question give, at most 8. They add at
most 3 files after those. So `top 1` and `top 3` hardly differ between the two
tables, and `shown`, `right code` and `facts` say what the extra words add.

To ask another model, remove `extra-words.json` and run
`EVAL_SEARCH_ASK_MODEL=1 bin/eval-explore-search.sh`: it asks the model of
your `local-llm` config, about 2 seconds per question on a GPU, and writes the
file again.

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
