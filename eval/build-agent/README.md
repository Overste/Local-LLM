# Does the found code help the build agent?

`explore_code` searches a project itself and gives the code it finds to the
`explore` agent. The `build` agent, which you work with in OpenCode, does not
get that code: it searches the project itself. `bin/eval-build-agent.sh` measures
whether the found code helps that agent too, before anything is built into
OpenCode. It asks each question in two ways:

| Variant | What the agent gets |
|---|---|
| `without_code` | only the question, as you would type it |
| `with_code` | first the code that the search finds, then the same question |

In both, the agent has all its own tools, and no plugin or prompt differs. The
search is the one of `explore_code`: the words of the question, and the extra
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

- These are questions. Whether the agent also changes code better is a
  measurement of its own.
- The answers are judged by patterns. Read the wrong ones before you conclude
  something.
- The search was improved on other projects, but these questions were used before
  to measure `explore_code`.
