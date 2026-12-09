# local-llm

A self-hosted coding assistant for the [Zed](https://zed.dev) editor and
[OpenCode](https://opencode.ai), running on your own GPU. Nothing leaves your
machines.

This repo is the whole setup as config: clone it on a machine, run one
script, and that machine is either the model server or a client of it.

## What you get

- **An agent in Zed.** Chat, file edits and tool use in Zed's agent panel.
- **Autocomplete in Zed.** Edit predictions as you type, from a second,
  smaller model.
- **OpenCode.** A coding agent in the terminal or in Zed's agent panel,
  sandboxed in a container that can only see one projects folder.
- **Use from anywhere.** A laptop reaches the GPU machine through an SSH
  tunnel. The model port is never exposed to the network.
- **Swappable models.** Clients know two role names, `agent` and
  `autocomplete`. Which model sits behind each is one line of config on the
  server.

## How it works

```
client (computer)                         server (GPU machine)
┌───────────────────────────────┐         ┌───────────────────────────────┐
│ Zed ── localhost:11434        │         │ Zed ── localhost:11434        │
│          │                    │         │          │                    │
│ ┌────────▼─────────┐          │   SSH   │ ┌────────▼─────────┐          │
│ │ tunnel           ├──────────┼────────►│ │ ollama ── GPU    │          │
│ └────────▲─────────┘          │         │ └────────▲─────────┘          │
│ ┌────────┴─────────┐          │         │ ┌────────┴─────────┐          │
│ │ ollama-proxy     │          │         │ │ ollama-proxy     │          │
│ │ (named "ollama") │          │         │ │ (named "ollama") │          │
│ └────────▲─────────┘          │         │ └────────▲─────────┘          │
│ ┌────────┴─────────┐          │         │ ┌────────┴─────────┐          │
│ │ opencode         │          │         │ │ opencode         │          │
│ └──────────────────┘          │         │ └──────────────────┘          │
└───────────────────────────────┘         └───────────────────────────────┘
```

Everything runs in Docker Compose. A machine has one of two roles:

- **Server**: runs [Ollama](https://ollama.com) with the models on the GPU.
- **Client**: runs a small SSH tunnel container that stands in for Ollama.

Because the tunnel takes Ollama's place on a client, the addresses never
change. Zed always uses `http://localhost:11434`, and the OpenCode container
always uses `http://ollama:11434/v1`. The Zed and OpenCode config is the
same on every machine.

For OpenCode, the name `ollama` belongs to `ollama-proxy`, an nginx container
in front of Ollama or the tunnel. It passes on only the chat endpoint: see
[Security](#security).

### Roles instead of model names

On the server, `bin/up.sh` builds two Ollama models from the templates in
`modelfiles/`:

| Role | Used for | Default model | Context |
|---|---|---|---|
| `agent` | Zed agent panel, OpenCode | `qwen3.6:27b` | 65,536 tokens |
| `autocomplete` | Zed edit predictions | `qwen2.5-coder:1.5b-base` | 4,096 tokens |

A role is a thin layer over its base model: the same weights, plus a context
size and optional sampling settings or system prompt. Swapping the model
behind a role is a server-side change, and no client needs to know.

## Requirements

**Server**

- Ubuntu with an NVIDIA GPU. The defaults are sized for 24 GB of VRAM.
- About 25 GB of free disk for the default models.
- An SSH server, if other machines will connect.

**Client**

- Linux.
- An SSH key that logs in to the server without a password prompt.

**Both**

- Docker Engine with the Compose plugin, `curl`, `git`, `jq` and `envsubst`,
  and on a server a working NVIDIA driver. On Ubuntu, `bin/setup.sh` offers
  to install whatever is missing, which needs `sudo`. On another Linux,
  install them yourself first.
- Zed, if you want the editor integration.

## Server setup

```sh
git clone <this repo> && cd local-llm
bin/setup.sh
```

`bin/setup.sh` asks for what it needs and does the rest, step by step. It is
safe to rerun.

1. **Questions.** On a first run it asks for the role of the machine, and
   proposes `server` when it finds an NVIDIA GPU. For a server without one,
   it asks whether the models may run on the processor. It also asks for the
   folder that holds your projects, as a full path. OpenCode can read and
   write all of it, so it may not be your home folder or a folder above it,
   which would hold `~/.ssh`. Under WSL, it may not be a Windows drive, its
   `Users` folder or a Windows user folder either. It may not contain this
   repo: an agent could then change its own rules. The answers go into `local.env`, so a
   rerun skips the questions. To change an answer later, edit `local.env`.
2. **Installs.** It offers to install what is missing: `curl`, `git`, `jq`
   and `gettext-base`, the NVIDIA driver, and Docker with its Compose plugin
   and access for your user. It asks first. If you say no, it stops and shows the command to run
   yourself. After a driver install or new Docker access, it asks you to
   restart and run `bin/setup.sh` again.
3. **Coding rules.** If the repo has no `local-rules.md` yet and
   `OPENCODE_RULES` is empty, it asks for the path to your copy, for example
   one you fetched with `scp other-machine:local-llm/local-rules.md ~/`.
   Press Enter to go on without. See [the harness](#the-harness).
4. **GPU, models and checks.** When Docker cannot see the GPU yet, it runs
   `bin/prereqs.sh`, which installs the NVIDIA container toolkit and restarts
   Docker. Then it runs `bin/up.sh`, which downloads about 20 GB the first
   time, and `bin/verify.sh`.
5. **First project.** At the end it offers to create a project with
   `bin/new-project.sh`.

To set `local.env` by hand instead, copy `local.env.example` to `local.env`
and edit it before you run `bin/setup.sh`. Setup then uses it and asks no
questions about it.

In WSL, setup installs neither the NVIDIA driver nor Docker. Both come from
Windows: the NVIDIA driver, and Docker Desktop with its WSL integration on.

Then:

1. Merge `out/zed-settings.jsonc` into your Zed settings, as described under
   [Zed](#zed).
2. Start OpenCode in a project:
   - `bin/new-project.sh` creates a new project in `PROJECTS_DIR`, with git
     and an empty first commit, which the `review` agent needs. It offers to
     start OpenCode in it.
   - `bin/opencode.sh opencode <folder>` starts OpenCode in an existing
     project, given its folder name in `PROJECTS_DIR`.
   - In Zed's agent panel, start an **OpenCode** thread.
3. If `bin/verify.sh` reports that a role is not fully on the GPU, tune
   `AGENT_CTX` as described under [Tuning](#tuning-for-24-gb-of-vram).

## Client setup

```sh
git clone <this repo> && cd local-llm
cp local.env.example local.env   # set ROLE=client and SSH_HOST=user@server
ssh user@server true             # once, to record the server's host key
bin/setup.sh                     # creates the tunnel key, starts the tunnel and checks it
```

- **Port 11434 must be free.** If a local Ollama holds it, stop that first.
- **The tunnel gets a key of its own.** `bin/setup.sh` creates
  `~/.ssh/local-llm-tunnel`, without a passphrase, and shows a line to add to
  `~/.ssh/authorized_keys` on the server:

  ```
  restrict,port-forwarding,permitopen="127.0.0.1:11434",command="/bin/false" ssh-ed25519 AAAA... local-llm-tunnel@laptop
  ```

  `authorized_keys` lists the keys that may log in, each with its own limits.
  These limits let the key open a connection to Ollama's port and nothing
  else: no shell and no commands. So a copy of the key in the container gives
  no shell on the server. The key itself is in `~/.ssh/local-llm-tunnel.pub`.
  When you change `OLLAMA_PORT`, change the port in this line too.
- **Only that key goes into the container**: the one `TUNNEL_SSH_KEY` in
  `local.env` names, plus `~/.ssh/known_hosts` and `~/.ssh/config`. Your other
  keys stay out of it.
- **To move a client to its own key**, set
  `TUNNEL_SSH_KEY=$HOME/.ssh/local-llm-tunnel` in `local.env` and run
  `bin/setup.sh`.
- **Keys with a passphrase**, such as your own key, need `TUNNEL_USE_AGENT=1`
  in `local.env` and a running SSH agent. The tunnel may then log in with any
  key in the agent, without the limits above.
- **The tunnel restarts with Docker**, so it comes back after a reboot.

## Zed

`bin/up.sh` writes `out/zed-settings.jsonc`. Open your Zed settings
(`~/.config/zed/settings.json`) and merge in its keys:

- `agent`, `language_models` and `edit_predictions`: replace any existing
  keys of the same name.
- `agent_servers`: add its `OpenCode` entry next to the agents you already
  have. See [OpenCode in Zed](#opencode-in-zed).

The snippet is not applied automatically, since your settings file holds your
own preferences and comments.

Zed's model picker offers only the `agent` role, and every Zed task uses it:
the agent panel, the inline assistant, commit messages, thread titles,
subagents and summaries. So no second model takes VRAM next to it. To offer a
model from `EXTRA_MODELS` as well, add it to `available_models` in your Zed
settings.

Zed's own agent does not read your coding rules from this repo; only OpenCode
does. To give them to Zed's agent as well, add the text of `local-rules.md`
to `~/.config/zed/AGENTS.md`, on Windows `%APPDATA%\Zed\AGENTS.md`. Zed then
follows them in every project. A project's own instruction file, such as
`.rules` or `AGENTS.md`, wins where the two conflict.

## OpenCode

```sh
bin/opencode.sh                      # interactive, in your projects folder
bin/opencode.sh opencode my-app      # interactive, in one project
bin/opencode.sh opencode run "..."   # a one-off prompt
```

The container sees only the folder named by `PROJECTS_DIR` in `local.env`,
mounted at the same path as on the host. Files it creates there belong to
your user.

OpenCode offers only the models on your Ollama server. Its own free cloud
models are turned off with `enabled_providers` in
`opencode/opencode.json.tmpl`, so no code can leave your machines through a
wrong pick in the model menu.

### OpenCode in Zed

With the `agent_servers` entry from `out/zed-settings.jsonc`, Zed starts
OpenCode in its container over ACP, the protocol Zed uses for external
agents. Start a thread with the `+` button in the agent panel, then
**OpenCode**. The agents from [the harness](#the-harness) and your coding
rules work there as in the terminal. Custom slash commands do not, in
OpenCode 2.3.0: Zed offers them and OpenCode runs them, but the reply never
reaches Zed. The turn ends at once, without an answer.

- **Only projects under `PROJECTS_DIR`.** Zed passes the project's path to
  OpenCode, and the container has no other folders.
- **Build the image first.** `bin/verify.sh` does that, or run
  `bin/opencode.sh` once in a terminal. The first build takes minutes, and Zed
  shows no progress meanwhile.
- **On Windows, use the entry below instead.** Zed on Windows passes Windows
  paths, which do not exist in the container.

### OpenCode in Zed on Windows

Zed on Windows starts the container through WSL. Between Zed and OpenCode,
`opencode/acp-path-bridge.ts` rewrites each path under `PROJECTS_DIR` in the
ACP messages: `E:\projects\app` for Zed, `/mnt/e/projects/app` for the
container. `bin/opencode.sh` finds the Windows name of `PROJECTS_DIR` itself
with `wslpath`.

Requirements: the repo is cloned on a Windows drive, outside `PROJECTS_DIR`,
and used from WSL. `PROJECTS_DIR` in `local.env` is a folder on a Windows
drive such as `/mnt/e/projects`, and Docker Desktop runs with its WSL
integration on.

Add this entry to `agent_servers` in Zed's settings
(`%APPDATA%\Zed\settings.json`), with your WSL distribution and the WSL path
of this repo:

```jsonc
"OpenCode (container)": {
  "type": "custom",
  "command": "wsl.exe",
  "args": ["-d", "Ubuntu", "--", "/mnt/e/local-llm/bin/opencode.sh",
           "acp-path-bridge.ts", "opencode", "acp"]
}
```

- **Only projects under `PROJECTS_DIR`**, as on Linux.
- **Paths in replies and tool titles show the container path**, such as
  `/mnt/e/projects/app/src/Foo.php`. Only whole paths in the ACP messages are
  rewritten, not text: the project folder, file locations, file links and
  diff paths.
- **A project's own `opencode.json` wins over the container's config.** One
  that sets the `ollama` provider's `baseURL`, for example to `localhost` for
  an OpenCode installed on Windows, makes every prompt fail with
  `ECONNREFUSED` in the container. Remove that provider from the project file.

### The harness

The agents in `opencode/config/agents/` shape how OpenCode works, the same on
every machine. They are mounted into the container, so a change applies the
next time OpenCode starts.

| Agent | What it does |
|---|---|
| `build` | The default. Reads first, makes small changes, checks them and calls `review`. Asks before any command that is not read-only. |
| `plan` | Read-only. Investigates the code and writes a plan. Switch to it with Tab, or in Zed's mode menu. |
| `review` | A subagent that checks the uncommitted changes against the coding rules and for bugs. |
| `explore` | A read-only subagent that searches the code for `build` and `plan`. Replaces OpenCode's own `explore`, which may run any command and search the web without asking. |

No agent goes online: web search and web fetch are turned off in all four.
`build` and `plan` cannot start OpenCode's own `general` subagent, which may
run any command and go online without asking.

**Files the agents may not write.** `build` may edit every file in a project,
except the `.git` folder, `opencode.json`, `opencode.jsonc` and the `.opencode`
and `.zed` folders. OpenCode reads its config and agents from the project as
well, so there an agent could change its own rules. Zed on the host can start
a program named in `.zed/settings.json`, outside the container. Change those
files yourself.

**A syntax check after each edit.** The plugin in `opencode/config/plugins/`
runs `php-lint` or `ts-lint` on each PHP, TypeScript or JavaScript file an
agent edits or writes. When the file has a syntax error, the agent reads that
error in the result of its edit. So the check does not depend on the model
remembering to run it. The plugin is mounted into the container like the
agents. `bin/verify.sh` checks that it still reports an error, since a new
OpenCode version can stop it without any message.

The docs at opencode.ai describe OpenCode 1.x. Custom commands are not part
of this harness: over ACP their reply does not reach Zed, as described
above, and `opencode run` sends `/name` to the model as plain text.

**Your own coding rules.** Write them in `local-rules.md` in the repo folder,
which git ignores, and set `OPENCODE_RULES=$REPO_ROOT/local-rules.md` in
`local.env`. OpenCode follows them in every session. Copy the file to each
machine by hand; it is not committed.

Keep the rules short and about code only. Every request carries them, and a
local model follows a short list better than a long one. An instruction file
written for another assistant, such as a `CLAUDE.md`, also holds rules about
its own tools and machines, which only cost context here.

## Configuration

Settings are read from three files, later ones overriding earlier ones.

| File | Committed | Holds |
|---|---|---|
| `config.env` | yes | Shared settings: versions, models, context sizes |
| `local.env` | no | This machine's role, SSH host and key, projects folder, coding rules |
| `$CONFIG_OVERRIDE` | n/a | Optional extra file, used for testing |

### Changing models

Edit `config.env` on the server, then run `bin/up.sh` there.

| To | Change |
|---|---|
| Swap the agent model | `AGENT_BASE`, and `AGENT_THINKING` to match |
| Swap the autocomplete model | `AUTOCOMPLETE_BASE` |
| Change a context size | `AGENT_CTX`, `AUTOCOMPLETE_CTX` |
| Change how much memory the context takes | `OLLAMA_KV_CACHE_TYPE` |
| Add models to choose from in Zed | `EXTRA_MODELS`, then `available_models` in your Zed settings |
| Change sampling or add a system prompt | `modelfiles/<role>.Modelfile.tmpl` |

Things to keep in mind:

- **Agent models must support tool calling.** Some small models write tool
  calls as plain text, which `bin/verify.sh` reports as a failure.
- **Autocomplete models must support fill-in-the-middle.** In the Ollama
  library these usually carry a `-base` suffix. If you switch to another
  model family, also change `prompt_format` in `zed/settings.jsonc.tmpl`.
- **A context size or `AGENT_THINKING` change alters the Zed snippet.** Merge
  `out/zed-settings.jsonc` again on each machine running Zed.
- **Zed's agent sends its own temperature.** It asks for 1.0 unless
  `agent.model_parameters` in your Zed settings sets another value. That is
  also the default of `qwen3.6`. For a base model with another default, which
  `ollama show <model>` lists, set that value there.
- **Models from Hugging Face** are written `hf.co/<user>/<repo>:<quant>`.
- **Commit and pull `config.env`** on the other machines afterwards, so that
  every copy of the repo agrees.

### Tuning for 24 GB of VRAM

The default agent model takes 19 GB before its context is counted. Its
context is cheap: Qwen 3.6 keeps the context in memory in only 16 of its 64
layers. Ollama stores that memory, the KV cache, at 8 bits
(`OLLAMA_KV_CACHE_TYPE=q8_0`), which costs about 1.1 GB per 32,768 tokens.
With 65,536 tokens and the `autocomplete` role, the defaults come to about
23 GB, close to the limit. Other models can need more memory for the same
context.

At 4 bits (`q4_0`) the KV cache costs about 0.6 GB per 32,768 tokens, so
`AGENT_CTX=131072` fits. The model then recalls details from long prompts
less accurately, and the loss grows with the length of the prompt. So the
extra context costs accuracy exactly when it is in use. Use 4 bits only when
a task needs the larger context. To measure the loss on the eval tasks, use
`eval/kv-q4_0.env` the way [Models worth comparing](#models-worth-comparing)
describes for `eval/qwen3.8.env`.

A desktop on the same GPU takes VRAM from the models: Ubuntu and Zed draw
their windows with it. `nvidia-smi` on the host shows how much. If the
processor has its own graphics, as an Intel Core i9-14900K does, connect the
monitor to the motherboard instead of the graphics card. The integrated
graphics may need to be turned on in the BIOS first. Nearly all 24 GB is then
free for the models.

Zed can still draw with the graphics card after that. Its log,
`~/.local/share/zed/logs/Zed.log`, names the GPU in the line `Using GPU:`. To
move Zed to the integrated graphics, start it with `ZED_DEVICE_ID=<id>`, with
the id that `lspci -nn | grep VGA` shows, for example `ZED_DEVICE_ID=0xa780`.

If `bin/verify.sh` reports that a role is not fully on the GPU, or replies are
slow, change these in order:

1. Lower `AGENT_CTX`, for example to `49152`.
2. Turn off edit predictions in Zed. Ollama then never loads the
   `autocomplete` role, and its VRAM stays free.
3. Use a smaller or more heavily quantised `AGENT_BASE`.

If everything fits with room to spare, raise `AGENT_CTX` instead, in steps of
`8192`, and run `bin/up.sh` and `bin/verify.sh` after each step. Agents work
better with more context.

### Models worth comparing

Once the defaults work, these agent models are worth a try. All are local
Ollama models with tool support; the sizes are of their default tags.

| `AGENT_BASE` | Size | `AGENT_THINKING` | Notes |
|---|---|---|---|
| `qwen3.8:27b` | 18 GB | `true` | Successor of the default, at the same size. Its tool calling is new. |
| `devstral-small-2:24b` | 15 GB | `false` | Mistral's model for agentic coding. Leaves the most VRAM for context. |
| `glm-4.7-flash` | 19 GB | `true` | Mixture of experts: 3B of its 30B parameters work per token, so it is fast. |
| `gpt-oss:20b` | 14 GB | `true` | Small and fast, with 128K context at most. |
| `laguna-xs-2.1` | 20 GB | `true` | Mixture of experts for local agentic coding, 3B of 33B active. Leaves little VRAM for context. |
| `qwen3.6:35b` | 23 GB | `true` | Mixture of experts, quicker per token. Spills a little into system RAM. |

To try one on a machine, set `AGENT_BASE` and `AGENT_THINKING` in its
`local.env`, which overrides `config.env`. Then run `bin/up.sh` and
`bin/verify.sh`: the check that the agent returns a tool call matters most.
Zed and OpenCode use the new model through the `agent` role. Merge
`out/zed-settings.jsonc` again for the new display name and thinking toggle.
Once a model does better on your own tasks, make it the default in
`config.env`.

`bin/eval.sh` compares models and settings on fixed tasks: it has the build
agent solve each task in `eval/tasks` and checks the result. Each run is
added to `out/eval-results.tsv`. A local model does not answer the same way
twice, so run each task more than once: `EVAL_REPEAT=3 bin/eval.sh` prints
per task how often it was solved. To compare another model without changing
`local.env`, give its settings in a file of their own, such as
`eval/qwen3.8.env`:

```sh
CONFIG_OVERRIDE=eval/qwen3.8.env bin/up.sh
CONFIG_OVERRIDE=eval/qwen3.8.env EVAL_REPEAT=3 bin/eval.sh
bin/up.sh   # back to your own settings
```

DeepSeek is not in the list: its current models are cloud-only in Ollama or
far too large for 24 GB, and the local ones that fit are older and weaker.

For autocomplete, Zeta 2.1 is Zed's own prediction model. Only community GGUF
conversions exist; use `prompt_format: "zeta2_1"`.

## Day-to-day

| Task | Command |
|---|---|
| Check everything works | `bin/verify.sh` |
| Apply a config change | `bin/up.sh` |
| See what is loaded on the GPU | `docker compose -p local-llm exec ollama ollama ps` |
| Read the server's logs | `docker compose -p local-llm logs ollama` |
| Read the tunnel's logs | `docker compose -p local-llm logs tunnel` |
| Stop, keeping the models | `docker compose -p local-llm down` |
| Remove everything, models included | `docker compose -p local-llm down -v` |

Models unload after 2 hours without use, which frees the GPU. The first
request afterwards is slow while the model loads again.

### Updating

Raise `OLLAMA_IMAGE_TAG`, `NGINX_IMAGE_TAG`, `ALPINE_IMAGE_TAG`,
`NODE_IMAGE_TAG` or `OPENCODE_VERSION` in `config.env`, then run `bin/up.sh`
for Ollama, the proxy and the tunnel. OpenCode rebuilds the next time
`bin/opencode.sh` runs.

The tunnel's SSH client is installed when its image is built. Docker keeps that
build, so the SSH client gets security fixes only from a new
`ALPINE_IMAGE_TAG`, such as a newer point release. The same holds for the
packages in the OpenCode image, such as git and PHP, and `NODE_IMAGE_TAG`.
That tag must stay a `-trixie` one, for PHP 8.4.

## Troubleshooting

**`port 11434 is already in use by something else`**
Another program holds the port, usually another Ollama. Find it with
`docker ps` or `systemctl status ollama` and stop it, or set a different
`OLLAMA_PORT` in `config.env` on every machine.

**`the tunnel did not reach Ollama`**
Check each of these from the client:
- `ssh -o IdentitiesOnly=yes -i <TUNNEL_SSH_KEY> <SSH_HOST> true` logs in
  without asking anything. The tunnel has no other key file, even when your
  own `ssh` logs in with another one. The tunnel key from `bin/setup.sh` may
  run no command, so a login with it ends without output, while a failed one
  says `Permission denied`.
- The line from `bin/setup.sh` is in `~/.ssh/authorized_keys` on the server,
  with the port in `OLLAMA_PORT`.
- `bin/up.sh` has run on the server.
- The server's SSH daemon allows TCP forwarding. Ubuntu does by default.
- The tunnel's logs, for the exact SSH error.

**`Host key verification failed` in the tunnel's logs**
The server's host key is not in `~/.ssh/known_hosts`. Run
`ssh <SSH_HOST> true` once and accept the key, then `bin/up.sh`.

**A role is not fully on the GPU**
The models do not fit in VRAM. See
[Tuning](#tuning-for-24-gb-of-vram).

**Replies are suddenly much slower**
The Ollama container may have lost the GPU and gone on with the processor.
`docker compose -p local-llm exec ollama ollama ps` then shows `CPU` in its
`PROCESSOR` column, and `bin/verify.sh` fails its GPU checks. Two known
causes:
- A `systemctl daemon-reload`, which a package upgrade can run, takes the GPU
  away from a running container. Run `docker compose -p local-llm down`, then
  `bin/up.sh`. To prevent it, add
  `"exec-opts": ["native.cgroupdriver=cgroupfs"]` to `/etc/docker/daemon.json`
  and run `sudo systemctl restart docker`.
- After the machine wakes from suspend, the NVIDIA driver may not find the GPU
  again. Run `docker compose -p local-llm down`, then
  `sudo rmmod nvidia_uvm && sudo modprobe nvidia_uvm`, then `bin/up.sh`.

**The Zed agent forgets earlier parts of a conversation**
Zed asks Ollama for a 4,096-token context unless told otherwise. Check that
`language_models.ollama` from `out/zed-settings.jsonc` is in your Zed
settings.

**The Zed agent explains changes but never makes them**
Check these in order:
- The agent panel's profile is **Write**. The **Ask** profile is read-only,
  and **Minimal** has no tools at all. Switch in the profile selector at the
  bottom of the agent panel.
- The model makes real tool calls. Some models, including the small Qwen 2.5
  Coder models, write the call out as text, and Zed then shows it instead of
  running it. `bin/verify.sh` checks this for the `agent` role.
- Zed's model picker shows the `agent` model, not a model without the tools
  label.
- You started a new thread. An existing thread keeps the model it started
  with, even after you change `default_model`.

**`agent returns a tool call` fails in `bin/verify.sh`**
The model behind `agent` does not produce structured tool calls, so Zed and
OpenCode cannot edit files with it. Choose another `AGENT_BASE`.

**`opencode's build agent creates a file` fails in `bin/verify.sh`**
OpenCode and the model do not manage a simple edit together. Run
`bin/opencode.sh`, ask it to create a file, and watch what it does. A model
that writes its tool calls as text needs another `AGENT_BASE`; a failure
after raising `OPENCODE_VERSION` points at the new version.

**`syntax check reports a PHP error to the agent` fails in `bin/verify.sh`**
This check has the build agent write a PHP file with a syntax error. The
result of that write must hold the error that `php-lint` finds.
- *The result of the write held no syntax error*: OpenCode no longer runs the
  plugin in `opencode/config/plugins/` the way it was written, usually after a
  change of `OPENCODE_VERSION`. The agents still work, without the check. Go
  back to the previous version until the plugin is fixed.
- *The agent did not write broken.php with its syntax error*: the model wrote
  another file, or left out the error. Run `bin/verify.sh` again.

**`build agent asks before ...` fails in `bin/verify.sh`**
These checks have the build agent run a command that writes a file behind a
command it may run without asking: `ls && touch ...`, `ls $(touch ...)` and
`cat ... > ...`. OpenCode must refuse each one.
- *OpenCode ran it without asking*: OpenCode no longer reads the `bash` rules
  in `opencode/config/agents/` the way they were written, usually after a
  change of `OPENCODE_VERSION`. Go back to the previous version until the rules
  are fixed.
- *The agent did not run it as given*: the model changed or skipped the
  command, so the rules were not tested. Run `bin/verify.sh` again.

**`build agent may not write ...` fails in `bin/verify.sh`**
These checks have the build agent write `opencode.json` and
`.opencode/agents/build.md` in a project. OpenCode must refuse both, with
`Permission denied: edit`.
- *OpenCode wrote it*: OpenCode no longer reads the `edit` rules in
  `opencode/config/agents/build.md` the way they were written, usually after
  a change of `OPENCODE_VERSION`. Go back to the previous version until the
  rules are fixed.
- *The agent did not write it as asked*: the model wrote another file or none,
  so the rules were not tested. Run `bin/verify.sh` again.

**A model pull fails with `503`**
The Ollama registry is briefly unavailable. Rerun `bin/up.sh`; a pull
resumes where it stopped.

**`could not select device driver "nvidia"`**
Docker cannot use the GPU yet. Run `bin/prereqs.sh`.

## Testing the scripts without a GPU

```sh
CONFIG_OVERRIDE=config.test.env bin/up.sh
CONFIG_OVERRIDE=config.test.env bin/verify.sh
docker compose -p local-llm-test down -v --rmi local   # clean up
```

This runs tiny models on the CPU, on port 11435, as a separate Compose
project, so it does not disturb a real setup on the same machine.

## Repository layout

| Path | Purpose |
|---|---|
| `config.env` | Shared settings |
| `local.env.example` | Template for this machine's `local.env` |
| `config.test.env` | Overrides for testing without a GPU |
| `compose.yaml` | The `ollama`, `tunnel`, `ollama-proxy` and `opencode` services |
| `compose.gpu.yaml` | Adds the NVIDIA GPU to `ollama` |
| `compose.agent.yaml` | Adds the SSH agent to `tunnel` |
| `compose.ssh-config.yaml` | Adds `~/.ssh/config` to `tunnel`, when it exists |
| `modelfiles/` | One template per role |
| `opencode/` | OpenCode image and config template |
| `opencode/config/agents/` | OpenCode agents: `build`, `plan`, `review`, `explore` |
| `opencode/config/plugins/` | OpenCode plugin: a syntax check after each edit |
| `tunnel/` | SSH tunnel image |
| `ollama-proxy/` | The nginx config of the proxy between OpenCode and Ollama |
| `zed/` | Zed settings template |
| `eval/` | The tasks for `bin/eval.sh`, each a prompt, a small project and a check, and settings to compare |
| `bin/setup.sh` | Set up this machine, step by step |
| `bin/prereqs.sh` | Server, once: GPU support for Docker |
| `bin/up.sh` | Start this machine's side |
| `bin/verify.sh` | Check that everything works |
| `bin/opencode.sh` | Run OpenCode |
| `bin/new-project.sh` | Create a project in `PROJECTS_DIR` for OpenCode |
| `bin/eval.sh` | Run the build agent on fixed tasks, to compare models and settings |
| `bin/render.sh` | Write `out/` from the templates |
| `out/` | Generated client config, not committed |
| `docs/superpowers/specs/` | Design notes |

## Security

- Ollama has no authentication. It is published on `127.0.0.1` only and
  reached remotely through SSH; do not bind it to another interface.
- The tunnel container reads one SSH key, `TUNNEL_SSH_KEY`, with
  `~/.ssh/known_hosts` and `~/.ssh/config`, each mounted read-only. The rest
  of `~/.ssh` stays out of it. The key that `bin/setup.sh` creates for it may
  only open a connection to Ollama on the server.
- The OpenCode container can read and write everything in `PROJECTS_DIR`,
  and nothing else on the host. So the scripts refuse to run when this repo
  is inside `PROJECTS_DIR`, or when `PROJECTS_DIR` holds your home folder or,
  under WSL, a Windows user folder.
- The `build` agent may not write the files in a project that change its own
  rules or start a program on the host: see
  [Files the agents may not write](#the-harness).
- The OpenCode container has no route to the internet. It reaches Ollama only
  through `ollama-proxy`, which passes on `/v1/chat/completions` and
  `/v1/models` and answers 403 to the rest. Ollama itself can reach the
  internet: `/api/pull` fetches from any host in a model name, the way
  `hf.co/...` works, and `/api/push` uploads to one. Without the proxy, an
  agent could send code out that way. Zed on the host still reaches all of
  Ollama.
