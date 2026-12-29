# Does explore_code help Claude Code?

`bin/eval-claude-code.sh` asks Claude Code the same questions in three ways:

| Variant | What Claude Code can use |
|---|---|
| `none` | its own tools Read, Grep and Glob |
| `explore_code` | the same, and `explore_code` as `local-llm mcp` serves it: the answer of the local model and the found code |
| `search` | the same, and `explore_code` as `local-llm mcp --search-only` serves it: only the found code |

It then compares how many answers are right and what they cost.

## The questions

There are 12 questions about [linkding](https://github.com/sissbruecker/linkding)
and 12 about [umami](https://github.com/umami-software/umami), at the commits in
`eval/explore-projects/<project>/set.json`:

- 6 of each project come from `eval/explore-projects`: every second one, so not
  chosen by how hard they are. The answer is in one file.
- 6 of each project are in this folder. The answer needs at least two files,
  the ones in `sources`.

**These projects are only for measuring.** Do not adjust the search or a prompt
to a question that went wrong here.

An answer is right when it matches each pattern in `expect` and none in
`reject`, without regard to case. `cli/test/claude-code-questions.test.ts` checks
that each reference answer passes and a wrong one does not.

## The sessions

Each question is a new session of `claude --print` in a copy of the project. It
can only read that copy. It starts without your own settings, memory, plugins and MCP servers,
so that the three variants differ only in `explore_code`. In the two variants
with the tool, one extra line tells Claude Code to call it first.

The model is `sonnet`. Choose another one with `--model`, such as the one you
work with.

An answered session is saved in `out/claude-code-results.jsonl`, and all
messages of it in `out/claude-code-runs/`. When a run stops, such as at a usage
limit, the same command goes on with the sessions that have no answer yet. After
a new commit it starts again.

## When it helps enough

Set before the results of the whole run, for 24 questions per variant. A variant
with the tool helps when one of these is true:

- it costs at least 25% less than `none` (the column `dollars`), and has at most
  1 right answer less;
- it has at least 3 more right answers than `none`.

If neither variant does, building further on `explore_code` for Claude Code is
not worth it. If `search` does as well as `explore_code`, the local model is not
needed for this.

The first version of this rule counted tokens instead of dollars. A trial with one
question showed why that is wrong: with the tool, Claude Code took 22 to 28%
fewer tokens but cost twice as much. Without the tool most tokens are text that
it reads again from the cache, which is cheap. The code that the tool returns is
new text.

## Results

2026-12-29, commit 6bf94fd, claude-sonnet-5-5 in Claude Code 2.1.301, local model
gemma4:e4b, 24 questions per variant, per question on average:

| Variant | Right | Dollars | Tokens | Seconds | Requests to Claude |
|---|---|---|---|---|---|
| `none` | 23/24 | 0.029 | 26,193 | 7 | 3.4 |
| `explore_code` | 23/24 | 0.049 (+71%) | 31,610 | 36 | 2.6 |
| `search` | 24/24 | 0.044 (+52%) | 27,894 | 6 | 2.5 |

Neither variant helps by the rule above. Each was cheaper than `none` for only 2
of the 24 questions. The tool saves about one request, but its result is about
19,000 to 23,000 characters of new text, against 7,000 for what Claude Code
searches and reads itself. `none` was already right almost every time, so there
was little to win. The two wrong answers, both to `default-snapshots`, were
checked by hand and are wrong.

## What the numbers do not show

- 24 questions are few. A difference of 1 or 2 right answers is chance.
- The column `tokens` counts every turn in full, also the part that comes from the
  cache. The column `dollars` weighs that part at its lower price. It depends a
  little on the order of the sessions, because a session can use the cache of the
  one before it.
- Your own sessions start with more tools and with your own instructions, so
  each turn costs more there. Saving a turn is then worth more than here.
- The largest project has about 2,200 files. A much larger one is not measured,
  and neither is another Claude model.
- These are questions with a short answer. Whether the tool helps to change code
  is not measured.
