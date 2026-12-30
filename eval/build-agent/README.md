# Does the found code help the build agent?

For the first message of a session, the plugin
`opencode/config/plugins/found-code.ts` gives the `build` agent the code that a
search of the project finds. `bin/eval-build-agent.sh` measures whether that code
helps the agent. `bin/eval-build-agent-tasks.sh` measures the same for changes in
code, see [Changing code](#changing-code). A request can run in three ways:

| Variant | What the agent gets |
|---|---|
| `without_code` | only the request, as you would type it |
| `with_code` | first the code that the search finds, then the same request, in one message that the measurement makes |
| `plugin` | only the request, and the plugin adds the code, as when you work in OpenCode |

In each, the agent has all its own tools, and no prompt differs. The plugin is
off for the first two, whatever the config says. The search looks for the words of
the request, and for the extra words that the local model proposes.

`with_code` is from before the plugin was built. The questions are now asked
without code and with the plugin; `--variants` chooses others. The tasks use
`with_code`.

The measurement adds a sentence to each question, about how to answer and not to
change files. The plugin also searches for the words of that sentence, as it does
for each word that you type, and `with_code` searches for the question alone. On
the questions of `eval/explore-search`, without a model, that sentence costs a
little: the right code for 17 of 36 questions instead of 19.

## The questions

The 36 questions are about [linkding](https://github.com/sissbruecker/linkding)
and [umami](https://github.com/umami-software/umami):

- 24 with the answer in one file, in `questions/<project>/one-file.json`;
- 12 that need at least two files, in `questions/<project>/several-files.json`.

**These projects are only for measuring.** Do not adjust the search or a prompt
to a question that went wrong here.

Each question is asked twice in each way, so there are 144 runs for two ways. An answer is
right when it matches each pattern in `expect` and none in `reject`. No answer,
or none within 5 minutes, counts as wrong.

## The runs

Each run is a new session in a copy of the project in your projects folder. The
copies are removed at the end. When the agent uses a tool that changes files, the
next question gets a new copy. The ways follow each other for each question.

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

Set before the plugin was built: with the plugin, at most 4 of 72 right answers
fewer than `with_code` had. Two measurements of `with_code` gave 38 and 33, so the
plugin is compared with their average, 35.5.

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

A second measurement on the same day, on commit 4d76def, gave the same picture: 18
of 72 right without the code and 33 with it (linkding 9 and 14, umami 9 and 19),
in 46 and 23 seconds. So two measurements of the same thing can differ by 5
answers.

### Results of the plugin

30 December 2026, commit b02e684, the same model and computer, 72 answers:

| | `with_code`, first | `with_code`, second | `plugin` |
|---|---|---|---|
| Right | 38 (53%) | 33 (46%) | 33 (46%) |
| Right, linkding | 14 of 36 | 14 of 36 | 14 of 36 |
| Right, umami | 24 of 36 | 19 of 36 | 19 of 36 |
| Right, answer in one file | 32 of 48 | 28 of 48 | 30 of 48 |
| Right, answer in several files | 6 of 24 | 5 of 24 | 3 of 24 |
| Seconds per question, search included | 30 | 23 | 22 |
| Tool calls per question | 1.0 | 0.6 | 0.4 |

**The condition is met**: 33 right answers, where at least 32 were needed. The
plugin gave code for each of the 72 questions. `without_code` was not measured
again: it had 18 right in both earlier measurements.

Questions that need several files stay hard: the agent mostly answers from the
code it got, and seldom searches on.

### The wrong answers

Of the 34 wrong answers with the code in the first measurement, 12
had each fact in the code that the agent got. In the other 22 the search had
missed something. At most a few wrong answers were judged too strictly, such as
`duplicate-bookmark`, where the agent described what happens but did not name the
function.

## What the numbers do not show

- These are questions. Whether the agent also changes code better is the
  measurement below.
- The answers are judged by patterns. Read the wrong ones before you conclude
  something.
- The search was improved on other projects, but these questions were used before
  to measure `explore_code`, a tool that gave other programs the same search. It
  was removed because it did not help Claude Code.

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

### Results of the tasks

29 December 2026, commit 4d76def, the same model and computer, 30 runs per
variant:

| | `without_code` | `with_code` |
|---|---|---|
| Solved | 8 (27%) | 15 (50%) |
| Right files changed | 11 (37%) | 18 (60%) |
| Seconds per run, search included | 148 | 97 |
| Tool calls per run | 11.2 | 5.9 |

| Task | Solved without | Solved with | Search gave the right files |
|---|---|---|---|
| `avatar-timeout` | 1 of 3 | 2 of 3 | yes |
| `keywords-any-case` | 2 | 3 | no |
| `late-badge-color` | 0 | 2 | yes |
| `library-file-date` | 1 | 3 | yes |
| `link-without-protocol` | 0 | 0 | no |
| `longer-password` | 1 | 0 | yes |
| `matrix-links` | 2 | 2 | yes |
| `short-page-address` | 0 | 0 | no |
| `two-initials` | 1 | 0 | no |
| `video-formats` | 0 | 3 | yes |

**The condition is not met, by one run**: 7 more solved and 7 more with the right
files, where 8 were needed. The code did not make the agent worse and saved a
third of the time, but a difference of 7 can still be partly chance.

The gain is in the tasks where the search gave the right files: 5 of 18 runs
solved without the code and 12 with it. In the other tasks it was 3 of 12 both
times. This split was made after the results, so it is an idea to test and not a
proof.

The code was built into OpenCode all the same, with a setting to turn it off: the
questions met their condition twice, and here the agent did not get worse and was
faster.

The failed runs were read by hand. One in each variant was judged too strictly: a
good change in another place, and an unused import in a second file. Without them
the difference stays 7. Other failures with the code: the agent said what it would
do and stopped, or its edits of a file did not match the text in it.

### What these numbers do not show

- The search was improved on these three projects, with other questions. So the
  result can be a little better than on a project of your own.
- The tasks are small. A larger change also needs the agent to plan and to keep
  more code in mind.
- A check knows one place where the change belongs. A good change in another
  place counts as not solved, so read the failed runs before you conclude
  something.

## Comparing models

`bin/compare-models.sh` measures several models with Ollama, one after the
other, on the same work. The main goal is writing code, so by default each model
does the 10 tasks above, three times, `with_code`. `--questions` asks the 36
questions instead, with the plugin.

```sh
bin/compare-models.sh --try          # one task per model, to see that each works
bin/compare-models.sh --first-round  # 10 runs per model
bin/compare-models.sh gemma4-e4b-thinking <best> <second>  # 30 runs for these
bin/compare-models.sh --questions    # 72 questions per model
bin/eval-build-agent-tasks.sh --report
```

Each model is a file in `eval/models`, and is measured twice: once while it thinks
before it answers, and once `direct`, without that. Thinking can make a run several
times longer, so a good model could otherwise miss the time in the rule below. All
get a context of 65536 tokens. They are chosen for a GPU with 24 GB:

| Files | Download | Why |
|---|---|---|
| `gemma4-e4b-*` | 6.6 GB | The model of the results above, to compare with. `thinking` is its default, as in those results |
| `gemma4-26b-*` | 18 GB | The same family, larger. Fast, because only a part of it works on each token |
| `qwen3.8-27b-*` | 18 GB | Made for coding and agents |
| `qwen4-35b-*` | 37 GB | Made for coding and agents. Fast, because only a part of it works on each token |
| `muse-glimmer-1.5-30b-*` | 19 GB | High published coding scores. It cannot turn its thinking off, so `low` takes the place of `direct`. Needs Ollama 0.40.25 or later; 0.40.26 repairs its tool calls |

`thinking` is the default of each model in Ollama, except for Muse Glimmer: its
default `xhigh` would likely take too long, so it gets `high`. Without thinking,
the two Qwen models get the temperature, `top_p` and `top_k` that their maker
advises for it.

About 13 GB of `qwen4:35b-a3b` is a table that stays in the normal memory or on
disk, and Ollama does not count it as a part on the CPU. The model guesses 4 tokens
ahead by default. With that, 39% of it ran on the CPU of a computer with an RTX
4090 at 32768 tokens of context, 7 times slower
([measurement](https://computingforgeeks.com/run-qwen4-35b-a3b-locally/)). So its
files set `draftTokens` to 0. Nobody published a test with 65536 tokens on a real
RTX 4090; by calculation it takes less than 1 GB more.

The 27B and the 35B need `OLLAMA_FLASH_ATTENTION=1` and
`OLLAMA_KV_CACHE_TYPE=q8_0` to leave some room with this context. A model that does
not fit entirely in the GPU's memory is skipped: partly on the CPU it would run into
the time limit.

**Two rounds.** All 10 files three times would take a whole night. So the first
round does each task once. Then `gemma4-e4b-thinking` and the two or three files
that solved the most, the fastest first when they are equal, do the rest: the runs
of the first round count. A model that solved 3 or more fewer than the best is left
out; one that is 1 or 2 behind can be just as good, because 10 runs say little.

Set before the first results: another model is better than `gemma4-e4b-thinking` when it
solves at least 8 of the 30 runs more, and takes on average at most 150 seconds
per run. Between two models that differ by fewer than 8, the choice is not clear
from the tasks; take the faster one, or measure more.
