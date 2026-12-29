# Does the found code help the build agent?

`explore_code` searches a project itself and gives the code it finds to the
`explore` agent. The `build` agent, which you work with in OpenCode, does not
get that code: it searches the project itself. `bin/eval-build-agent.sh` measures
whether the found code helps that agent too, before anything is built into
OpenCode. `bin/eval-build-agent-tasks.sh` measures the same for changes in code,
see [Changing code](#changing-code). Both run each request in two ways:

| Variant | What the agent gets |
|---|---|
| `without_code` | only the request, as you would type it |
| `with_code` | first the code that the search finds, then the same request |

In both, the agent has all its own tools, and no plugin or prompt differs. The
search is the one of `explore_code`: the words of the request, and the extra
words that the local model proposes.

## The questions

The 36 questions are about [linkding](https://github.com/sissbruecker/linkding)
and [umami](https://github.com/umami-software/umami):

- 24 from `eval/explore-projects`, with the answer in one file;
- 12 from `eval/claude-code`, which need at least two files.

**These projects are only for measuring.** Do not adjust the search or a prompt
to a question that went wrong here.

Each question is asked twice in both ways, so there are 144 runs. An answer is
right when it matches each pattern in `expect` and none in `reject`. No answer,
or none within 5 minutes, counts as wrong.

## The runs

Each run is a new session in a copy of the project in your projects folder. The
copies are removed at the end. When the agent uses a tool that changes files, the
next question gets a new copy. The two ways follow each other for each question.

The results are in `out/build-agent-results.jsonl`, and the prompt and the events
of each run in `out/build-agent-runs/`. After Ctrl-C, the same command goes on
where it stopped. After a new commit, or with another model or context, it starts
again.

## When it helps enough

Set before the first results, for 72 answers per variant. The found code helps
when both are true:

- `with_code` has at least 11 more right answers than `without_code`, which is 15
  percentage points;
- it takes on average at most 10 seconds more per question, the search included.

If not, the search is not built into OpenCode. A smaller difference can be chance
with this number of questions.

## Results

29 December 2026, commit 7e28f32, gemma4:e4b with a context of 32768 tokens on an
RTX 3050 with 8 GB, 72 answers per variant:

| | `without_code` | `with_code` |
|---|---|---|
| Right | 18 (25%) | 38 (53%) |
| Right, linkding | 10 of 36 | 14 of 36 |
| Right, umami | 8 of 36 | 24 of 36 |
| Right, answer in one file | 16 of 48 | 32 of 48 |
| Right, answer in several files | 2 of 24 | 6 of 24 |
| Seconds per question, search included | 45 | 30 |
| Tool calls per question | 4.9 | 1.0 |
| Largest prompt, in tokens, on average | 9,107 | 11,542 |

Both conditions are met: 20 more right answers, and 15 seconds less per question.
The gain differs much per project, and is small for linkding.

Of the 34 wrong answers with the code, 12 had each fact in the code that the
agent got. In the other 22 the search had missed something. At most a few wrong
answers were judged too strictly, such as `duplicate-bookmark`, where the agent
described what happens but did not name the function.

## What the numbers do not show

- These are questions. Whether the agent also changes code better is the
  measurement below.
- The answers are judged by patterns. Read the wrong ones before you conclude
  something.
- The search was improved on other projects, but these questions were used before
  to measure `explore_code`.

## Changing code

`bin/eval-build-agent-tasks.sh` gives the agent the 10 tasks in
`eval/build-agent/tasks`, in three existing projects:

| Task | Project | What changes |
|---|---|---|
| `avatar-timeout` | BookStack (PHP) | a number |
| `matrix-links` | BookStack | a list |
| `video-formats` | BookStack | a list |
| `short-page-address` | BookStack | a few lines |
| `late-badge-color` | Healthchecks (Python) | a value |
| `keywords-any-case` | Healthchecks | a few lines |
| `longer-password` | Healthchecks | two files |
| `library-file-date` | Excalidraw (TypeScript) | one line |
| `link-without-protocol` | Excalidraw | a few lines |
| `two-initials` | Excalidraw | a few lines |

They are small, so that a small model can do them once it has found the place.
No task names a file. Each is done three times in both ways, so there are 60
runs, with at most 10 minutes for each.

A run is solved when the agent changed the files that the task needs, changed no
other files except tests, and the check of the task passes. The check runs the
changed code in the container, with stand-ins for the libraries that are not
installed. The report also counts how often the agent changed the right files,
whether or not the change is right.

```sh
bin/eval-build-agent-tasks.sh                        # 60 runs, an hour or more
bin/eval-build-agent-tasks.sh --tasks video-formats  # try it with one task, 6 runs
bin/eval-build-agent-tasks.sh --report               # the results so far
bin/eval-build-agent-tasks.sh --check-tasks          # test the tasks, without a model
```

`--check-tasks` tests that each check refuses the untouched project and accepts
`solution.patch`. Run it after you add or change a task.

The results are in `out/build-agent-task-results.jsonl`, and the prompt, the
events and the changes of each run in `out/build-agent-task-runs/`.

### When it helps enough

Set before the first results, for 30 runs per variant. The found code helps when
one of these is true:

- `with_code` solves at least 8 runs more than `without_code`;
- `with_code` changes the right files in at least 8 runs more, and does not solve
  fewer.

If not, the search is not built into OpenCode.

### What these numbers do not show

- The search was improved on these three projects, with other questions. So the
  result can be a little better than on a project of your own.
- The tasks are small. A larger change also needs the agent to plan and to keep
  more code in mind.
- A check knows one place where the change belongs. A good change in another
  place counts as not solved, so read the failed runs before you conclude
  something.
