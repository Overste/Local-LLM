# Existing projects for the explore eval

Question sets about existing open-source projects, for `bin/eval-explore.sh`:

| Folder | Project | Mostly | Files |
|---|---|---|---|
| `symfony-demo` | [symfony/demo](https://github.com/symfony/demo) | PHP | 246 |
| `linkding` | [sissbruecker/linkding](https://github.com/sissbruecker/linkding) | Python | 442 |
| `umami` | [umami-software/umami](https://github.com/umami-software/umami) | TypeScript | 2,204 |

**These questions are only for measuring.** Do not read their wrong answers to
improve `opencode/config/agents/explore.md` or the prompt, and do not use names
from these projects as examples there. A score only says something about other
projects as long as nothing was adjusted to the questions. To find out what to
improve, use the questions in `eval/explore`.

Each `set.json` names the repository and the commit the answers were checked
against. The eval fetches that commit once to `out/explore-projects/`, so the
code of these projects is not in this repository. To move to a newer commit,
check each answer against the new code first.
