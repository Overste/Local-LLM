# local-llm

A safe harness for a coding agent that runs on your own model. It runs
[OpenCode](https://opencode.ai) in a Docker container that sees one projects
folder, has no route to the internet, asks before a command that changes
something and checks the syntax after each edit. You start it from Zed, a
JetBrains IDE, Neovim or the terminal, on Windows, macOS or Linux.

The model is your own. This tool does not install, size or tune a model
server: you run Ollama, LM Studio or another server on your machine, or on one
you reach by SSH. Nothing leaves your machines, unless you start
[`local-llm mcp`](#online-llms-over-mcp): then an online LLM gets the answers
to the questions it asks.

## What it guarantees

These hold on every OS. `verify` checks that the container has no route out
except the proxy, cannot reach the host and cannot look up names on the
internet, that the proxy
blocks `/api/pull`, that Ollama has its cloud turned off, that `build` refuses a
chained, substituted or redirected command, a command on a new line or behind
an environment variable or a git option, that `explore` and `review` refuse a
command outside their list, that `build` refuses the writes to protected files
and a write outside its project, that `build` and `plan` cannot start the `general` subagent, that OpenCode
offers no agent a tool it may not use, such as skills, web access or automations, that the syntax check reports an error, that a third identical tool call in
a row is refused, that write cannot replace a file that is not empty, that files the container creates
belong to you, that git in the container reads a project's repository and
starts no program named in `~/.gitconfig`, nor the `core.fsmonitor` program
or a hook of a repository, that a command in the container cannot change a
repository's hooks or `.git/config`, that
the OpenCode container has no capabilities, cannot gain rights, has a
read-only root and limits for processes, memory and its folders in memory,
that it has OpenCode's config, your
rules, the agents and the plugins, that OpenCode reads no agents or config
from a project, that
OpenCode's config points at the proxy, and that the model
replies and returns a tool call. It also checks that `build` gets the code that a
search finds. It does not check the other guarantees:
those come from the tool's code and config.

1. **One folder.** The OpenCode container sees only your projects folder,
   read-write. Nothing else from your computer. The hooks and `.git/config` of
   each repository in it are read-only.
2. **A safe folder.** The projects folder may not be your home folder or a
   folder above it, a hidden folder in it such as `~/.ssh`, an app-data
   folder, a system folder, a network drive, or a folder that holds this
   tool's own files. See [Projects folder](#projects-folder).
3. **No internet.** The container has no route out, and cannot look up a name
   on the internet. The host has no address on its network, so no server on
   your computer answers it. It reaches the model only through a proxy that
   passes on `POST /v1/chat/completions` and `GET /v1/models`, and answers
   403 to everything else.
4. **Rules the agent cannot change.** The `build` agent asks before any
   command outside a short list, cannot write to `.git`, to OpenCode's config,
   to editor config, to the config of other agents, dev containers, package
   managers and git hook managers, or to `node_modules` and `vendor`, in any
   letter case or through a symbolic link,
   cannot write outside the project it works in, cannot write characters that
   hide text from you, and cannot start OpenCode's
   `general` subagent. No agent can search the web or fetch a page. A
   project cannot replace these rules: OpenCode in the container reads no
   config from it.
5. **A syntax check.** After each edit of a PHP, TypeScript, JavaScript,
   Python, JSON, YAML or shell file, and of a Go or Ruby file when
   [`languages`](#configuration) holds that language, the agent sees the
   syntax errors in the result of its edit.
6. **No cloud.** OpenCode's own cloud providers are turned off, so a wrong
   pick in the model menu cannot send code out. Ollama runs a model whose
   name ends in `:cloud` on ollama.com, also through the proxy, so turn off
   Ollama's cloud as well: see [Requirements](#requirements).
7. **A limited tunnel key.** For a model on another machine, the tunnel
   container gets one SSH key of its own, which the server lets reach the
   model's port and nothing else. See [A model on another machine](#a-model-on-another-machine).

## Requirements

- **Docker**: Docker Desktop on Windows and macOS, Docker Engine on Linux
  (rootful or rootless), with Docker Engine 28.0 or later. `docker version`
  shows the Engine version under Server, also in Docker Desktop. The notes
  of each release say on which of these it was tested. Other runtimes, such as OrbStack, Colima, Podman or Rancher
  Desktop, may work, but only when `verify` passes on that machine.
- **git**, for `new-project`.
- **The OpenSSH client** (`ssh` and `ssh-keygen`), for a model on another
  machine.
- **A model server**: Ollama, or a server with an OpenAI-compatible API such
  as LM Studio. The model must make tool calls. Some small models write a tool
  call as plain text, which `verify` reports as a failure. Other model
  runtimes may work as well, when `verify` passes.

  With Ollama, turn off its cloud: set the environment variable
  `OLLAMA_NO_CLOUD=1` for the Ollama server, or put
  `{"disable_ollama_cloud": true}` in `~/.ollama/server.json`, and restart
  Ollama. Its log then shows `Ollama cloud disabled: true`, and `verify`
  checks it. For a model on another machine, do this on that machine.

  To fit more context in the same memory, set `OLLAMA_KV_CACHE_TYPE=q8_0` the
  same way. The KV cache is where the server keeps the tokens it has read;
  `q8_0` halves it, with a very small loss, as [Ollama's
  FAQ](https://docs.ollama.com/faq) says. It works only with flash attention,
  which Ollama turns on when the GPU supports it; `OLLAMA_FLASH_ATTENTION=1`
  forces it. Do not use `q4_0`: it saves more, but according to
  [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/docs/function-calling.md)
  it can make tool calls much worse.

  With llama.cpp's `llama-server`, start it without a multimodal projector,
  the part of a model that reads images: leave out `--mmproj`, and add
  `--no-mmproj` with `-hf`, which downloads a projector when the model has
  one. With a projector, `llama-server` fetches an image, audio or video URL
  in a request from the internet, also a URL that a process in the container
  sends through the proxy, and the URL can carry your code. `verify` does not
  check this. Ollama reads only images inside the request. For another server
  that reads images, check that it fetches no URL from a request.

No WSL distribution, bash or Node is needed.

## Install

1. Download the executable for your OS from the
   [latest release](https://github.com/Overste/Local-LLM/releases/latest): Linux x64
   (`local-llm-linux-x64`), macOS arm64 (`local-llm-darwin-arm64`) or Windows
   x64 (`local-llm-windows-x64.exe`). Other platforms build from source: see
   [development](#repository-layout-and-development).
2. Check its checksum. Each executable has a `.sha256` file next to it in the
   release, in `sha256sum` format. Download both into one folder.
   - Linux: `sha256sum -c local-llm-linux-x64.sha256`
   - macOS: `shasum -a 256 -c local-llm-darwin-arm64.sha256`
   - Windows PowerShell: compare
     `(Get-FileHash local-llm-windows-x64.exe -Algorithm SHA256).Hash` with the
     first word of `local-llm-windows-x64.exe.sha256`. `Get-FileHash` prints
     the hash in upper case, so ignore the case.

   The checksum only shows that the download is complete: whoever replaces an
   executable in the release can replace its `.sha256` file too. With the
   [GitHub CLI](https://cli.github.com/) 2.49 or later you can also check that
   the release workflow of this repository built the file, from the commit of
   its tag: `gh attestation verify <file> -R Overste/Local-LLM`. It shows
   where the file comes from, not that its code is safe.
3. Make it run.
   - macOS: the executable is not signed. Remove the quarantine flag that
     macOS puts on a download with `xattr -d com.apple.quarantine <file>`.
   - Windows: the executable is not signed. In SmartScreen, click **More
     info**, then **Run anyway**.
   - Linux and macOS: `chmod +x <file>`.
4. Rename the file to `local-llm` (`local-llm.exe` on Windows) and move it to
   its final folder, one that is on your `PATH`. Do this before `setup`:
   `setup` writes the full path of the executable into the editor snippets, so
   moving it later breaks the editor config.
5. Run `local-llm setup`.
6. Run `git config --global safe.bareRepository explicit`, unless you work
   with bare repositories: see [Security](#security). It needs git 2.38 or
   later.

`setup` asks for the projects folder, the model server and model, the coding
rules and, for a model on another machine, the SSH address. It checks Docker
and the model, builds the images, starts the services, runs `verify` and shows
the config for each editor. It is safe to rerun: with a config in place, it
skips the questions.

`setup` first looks at what runs on this machine and offers those answers:
a model server at port 11434 (Ollama) or 1234 (OpenAI-compatible), a projects
folder that it accepts, and as the base model the one an existing `agent`
model was built from, with its context size (by `parent_model`, or else by
the weights file both models share). Without such a model it offers
the largest model on the server. For an Ollama model on this machine it then
loads the model with that context and asks Ollama how much of it is in the
GPU's memory; when part would run on the CPU, which makes it several times
slower, it offers half the context, down to 8192 tokens. It does this with a
separate `local-llm-gpu-check` model, which it deletes afterwards, so a running
`agent` model is left alone. With a config in place, `setup` runs the same
check on its context and offers to lower it. When the model does not fit, it
offers to set `OLLAMA_FLASH_ATTENTION=1` and `OLLAMA_KV_CACHE_TYPE=q8_0`, which
make the context take less memory: with `setx` for an Ollama on Windows, also
from WSL, and as instructions for an Ollama in a Docker container (which reads
them only when it is created), systemd or macOS. Ollama reads them only when
it starts, so restart it afterwards. `local-llm setup --yes` takes all of those
answers and asks nothing; it stops with an error when it cannot find one, for
example for a model server on another machine.

## Linux with rootless Docker

The relay container that reaches your model server needs the host's loopback
(`127.0.0.1`) on this setup. Rootless Docker blocks it by default. Turn it on
with `DOCKERD_ROOTLESS_ROOTLESSKIT_DISABLE_HOST_LOOPBACK=false` in the
environment of the Docker daemon, then restart the daemon.

Without it, `up` still passes, because it checks the model from the host.
`verify` then fails the check `opencode container gets a reply from
http://ollama:11434/v1`: see [Troubleshooting](#troubleshooting).

Rootful Docker on Linux needs nothing: Ollama's default of listening on
`127.0.0.1` is enough, and the model is not exposed to the network.

Keep the model server on `127.0.0.1`, so other machines cannot reach it. On
Docker Engine the host normally has an address on every Docker network: the
network's gateway. A model server bound to `0.0.0.0` would answer there, so a
container could reach it past the proxy, including Ollama's `/api/pull`. The
internal network of the OpenCode container uses gateway mode `isolated`, so
the host has no address on it. `verify` fails when it has one.

## Ollama in a container

Ollama can run in a container of its own instead of on the host, which keeps
the host clean. For this tool that is the same as Ollama on the host, as long
as the container publishes its port on `127.0.0.1` only. This works with an
NVIDIA GPU on Linux with Docker Engine and on Windows with Docker Desktop.

On Windows, skip step 1: Docker Desktop gives a container the GPU through
WSL 2, with the NVIDIA driver for Windows. In step 2, quit the Ollama app if it
runs on Windows. The other steps work the same in PowerShell.

1. Install the NVIDIA Container Toolkit, which lets Docker give a container
   the GPU. Follow NVIDIA's install guide for the package, then run:

   ```sh
   sudo nvidia-ctk runtime configure --runtime=docker
   sudo systemctl restart docker
   docker run --rm --gpus all ubuntu nvidia-smi
   ```

   The last command must show your GPU.
2. Stop an Ollama that runs on the host, with
   `sudo systemctl disable --now ollama`. Both want port 11434.
3. Write a Compose file in a folder outside the projects folder, such as
   `~/ollama/compose.yaml`:

   ```yaml
   name: ollama
   services:
     ollama:
       image: ollama/ollama:<version>
       restart: unless-stopped
       ports:
         - "127.0.0.1:11434:11434"
       environment:
         OLLAMA_NO_CLOUD: "1"
       volumes:
         - ollama-models:/root/.ollama
       deploy:
         resources:
           reservations:
             devices:
               - driver: nvidia
                 count: all
                 capabilities: [gpu]
   volumes:
     ollama-models:
   ```

   - `127.0.0.1:` before the port is required. Without it, Docker opens the
     port to the whole network, past a firewall such as `ufw`, and the
     OpenCode container can reach Ollama past the proxy. `verify` then fails.
   - `name: ollama` keeps it out of this tool's own Compose project,
     `local-llm`.
   - Replace `<version>` with a fixed tag from
     [Docker Hub](https://hub.docker.com/r/ollama/ollama/tags).
   - `restart: unless-stopped` starts it again after a reboot.
   - `OLLAMA_NO_CLOUD` turns off Ollama's cloud. Other Ollama settings, such
     as `OLLAMA_KV_CACHE_TYPE`, go under `environment:` as well.
4. Start it and pull a model:

   ```sh
   cd ~/ollama
   docker compose up -d
   docker compose exec ollama ollama pull <model>
   ```

5. Run `local-llm setup`, with the model server on this machine (`here`).

When you stop the container yourself, `unless-stopped` keeps it stopped, also
after a restart of Docker. `local-llm up` starts it again when nothing answers
at the model's port, and one stopped container of the image `ollama/ollama`
publishes that port on `127.0.0.1` only. It never creates, changes or removes a
container.

The models stay in the `ollama_ollama-models` volume.
`docker compose down -v` in that folder removes the container and the models.

Other machines can use this model through the tunnel: see
[A model on another machine](#a-model-on-another-machine). The tunnel reaches
`127.0.0.1:11434` on the server, where the container listens.

## Editors

The editor starts `local-llm acp`, and talks to OpenCode in its container
over ACP, the protocol editors use for external agents. `setup` prints each
snippet below, with the path of the executable filled in. It does not edit
your settings: they hold your own preferences and comments.

| Editor | Where the snippet goes |
|---|---|
| Zed | `agent_servers` in Zed's `settings.json`, which is in `~/.config/zed/`, on Windows in `%APPDATA%\Zed\` |
| JetBrains 2025.3 or later | `agent_servers` in `~/.jetbrains/acp.json` |
| Neovim | The adapter config of the CodeCompanion plugin, usually in `~/.config/nvim/`, on Windows `%LOCALAPPDATA%\nvim\` |
| Terminal | Nothing. Run `local-llm opencode` |

Zed:

```json
{
    "agent_servers": {
        "OpenCode (local-llm)": { "type": "custom", "command": "/path/to/local-llm", "args": ["acp"] }
    }
}
```

JetBrains:

```json
{
    "agent_servers": {
        "OpenCode (local-llm)": { "command": "/path/to/local-llm", "args": ["acp"] }
    }
}
```

For Neovim, `setup` prints a CodeCompanion adapter that runs
`{ "/path/to/local-llm", "acp" }`.

- **Only projects under the projects folder.** The editor passes the path of
  the project, and the container has no other folders. On Windows the
  projects folder is mounted at `/projects` in the container, and
  `opencode/acp-path-bridge.ts` rewrites the paths in the ACP messages in
  both directions.
- **Run `setup` first.** The first start builds the images, which takes
  minutes, and the editor shows no progress meanwhile.
- **A project's own OpenCode config is ignored**: its `opencode.json(c)`, its
  `.opencode` folder and its `AGENTS.md`. See [your coding rules](#your-coding-rules).
- **Paths in replies and tool titles** show the container path on Windows,
  such as `/projects/app/src/Foo.php`.

The terminal: `local-llm opencode` starts OpenCode in your projects folder,
so the agent may write in every project there.
Arguments go to OpenCode, for example `local-llm opencode run "..."` for a
one-off prompt.

## Online LLMs over MCP

An online LLM, such as Claude Code, can hand a question about a project to
the local model. The local model reads the files, and the online LLM gets
the answer and the code that fits the question best. For Claude Code itself this
is not worth it: in a measurement of 24 questions it had as many right answers
without the tool, for less money and in less time
([results](eval/claude-code/README.md#results)). `local-llm mcp` starts an MCP server
at `http://127.0.0.1:8765/mcp` that runs until Ctrl-C. Start it in your own
terminal: the Claude desktop app gives the programs it starts their own copy
of `%APPDATA%` and `%LOCALAPPDATA%`, which Docker does not see.

The server has one tool, `explore_code`, with a project folder, a question
and optional `hints`: what the online LLM already knows, such as a file or
class name, at most 500 characters, where the agent starts its search. It runs `opencode run` with the `explore` agent in a new container,
for at most 4 minutes, and returns the agent's last text. After that text
it returns, as a second text, the code that the server's own search found
for the question, at most 19,000 characters with file paths and line numbers.
The server read that code from the files itself, so the online LLM can check
the answer against it: a small model often names the right file and then
gives a wrong value from it. With the question
it gives the agent the names of the project's files, without
hidden folders, dependencies and build output (such as `vendor`,
`node_modules`, `target`, `__pycache__`, and `bin` and `obj` next to a .NET
project file) and what the simple lines of the project's `.gitignore` name
(`dist`, `/build/`, `app/logs`, `*.log`; lines with other wildcards are left
out): a small model
then reads `OrderPaidSubscriber.php` instead of searching for "order paid" and
finding nothing. Before the agent starts, the server also searches every
listed file itself for the words of the question and the hints, and gives the
agent the 8 files that fit best with the code itself: of each file at most 3
whole functions, classes or config sections of at most 60 lines, with line
numbers, and at most 16,000 characters together. It finds where a function
starts and ends by its indentation (`opencode/config/search/explore-passages.ts`), so it
needs no parser per language. A longer function is shown in part, below its
first line and that of its class.
A question such as "How long is a visitor remembered?" shares no word with
code that says `SESSION_LIFETIME`. So the server first asks the model, in one
short request without tools, which words the code for the question may hold
(`opencode/config/search/explore-words.ts`), and searches a second time with those words
added. That second search never changes the 8 files above, because a guessed
word that many files hold would push the right file out. It adds at most 3
files that the first search did not give, with one piece of code each and at
most 3,000 characters together. When the model does not answer within 30
seconds, there are no such files.
A word that few files hold counts for more, a file with the words together on
one line comes first, a short file about the subject comes before a long one
that mentions it once, and tests, documentation, generated code and
translations count for half. It skips binary files, lock files and files
over 256 KB. So the agent starts at the code, where a small model often
searched once, found nothing and said the code did not exist.
`bin/eval-explore-search.sh` measures that search without a model, see
[Measuring the search](#measuring-the-search). A list of more than 400 lines is folded: the folder with the
most files and subfolders of its own, such as `migrations/` or
`src/Entity/`, becomes one line with its number of files, then the next,
until the list fits. Under a folded folder come its files whose names hold a
word of the question, such as `src/Entity/Customer.php` for a question about
customers, at most 40 in all. When the project folder holds a file such as
`composer.json`, `package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`,
`pom.xml` or a `.csproj`, the prompt also names the project's languages, so
the agent searches the names and files of that language. Markdown files, such as `README.md`, `AGENTS.md` or
`CLAUDE.md`, come first in that list, as documentation that can name the
classes to look at. The agent reads them as data and answers from the code:
OpenCode still takes no instructions from a project. When the agent gives
no answer, the tool returns an error with the reason, and the online LLM looks
it up itself. The tool's description asks for one thing per question: a
question that asks several things can take longer than 4 minutes.

- **The answer leaves your machine.** It goes to the online LLM, and so does
  anything the agent quotes from your files. The container itself still has
  no internet.
- **Only this computer.** The server listens on `127.0.0.1`, and refuses a
  request with an `Origin` header or another `Host`, so a web page in your
  browser cannot call it.
- **One question at a time.** The next question waits until the GPU is free.
  The wait counts in the client's 5 minutes, so a question that waited gets
  less than 4 minutes, and one that waited longer than 4 gets an error at once.
  When a client closes its connection, the server stops its question.
- **The model stays loaded.** With Ollama, the server loads the model at the
  start and keeps it in memory until it stops: with Ctrl-C, or when you close
  its window. It then unloads the model. Ollama
  otherwise unloads it 5 minutes after the last request, and loading a 20B
  model takes about a minute of the question's 4. The model holds its GPU
  memory all that time. When the server is killed and cannot unload the
  model, Ollama does so within 10 minutes.
- **Only projects in the projects folder.**
- **A model that can do it.** Test the model with your own questions first.
  `gpt-oss:20b` with 32768 context tokens answered 14 of 15 questions about a
  Symfony project, in 1 to 3 minutes each. `qwen3:8b` made answers up.
  `bin/eval-explore.sh` asks a fixed set of such questions: see
  [Measuring the MCP server](#measuring-the-mcp-server).

Each answer carries how the question went in the result's `_meta`, under
`local-llm/run`: the seconds in the container, the `attempts` (a model that
stops without an answer and without searching is asked once more), the model's
turns (`steps`),
`toolCalls`, `failedToolCalls`, `outputTokens`, `peakPromptTokens` and
`lastFinishReason` (why the last turn ended, such as `stop` or `length`). A client
does not show `_meta` to the online LLM.

At the start the server prints the line for Claude Code:

```
claude mcp add-json --scope user local-llm '{"type":"http","url":"http://127.0.0.1:8765/mcp","timeout":300000}'
```

The `timeout` lets a question take 5 minutes: Claude Code stops an HTTP
request after one minute by default.

`local-llm mcp --search-only` serves the same tool without the local model: it
returns only the code that the search finds, within seconds, and needs no
Docker and no GPU. The online LLM then reads the answer from the code itself.
`bin/eval-claude-code.sh` measures which of the two helps Claude Code more.

## A model on another machine

When the model runs on another machine, such as a PC with a GPU, `setup` asks
for its SSH address, for example `ann@gpu-pc`. A tunnel container then carries
the model's port over SSH. It publishes the model on `127.0.0.1:<port>` of
your computer too, so an editor's own AI features can use it. That port must
be free.

- **The tunnel gets a key of its own.** `setup` creates
  `~/.ssh/local-llm-tunnel`, without a passphrase, and shows a line to add to
  `~/.ssh/authorized_keys` on the server:

  ```
  restrict,port-forwarding,permitopen="127.0.0.1:11434",command="/bin/false" ssh-ed25519 AAAA... local-llm-tunnel@laptop
  ```

  `authorized_keys` lists the keys that may log in, each with its own limits.
  What each option does:
  - `restrict` turns off port forwarding, agent forwarding, X11 forwarding,
    PTY allocation and `~/.ssh/rc` for the key. Options after it turn on only
    what is needed.
  - `port-forwarding` turns port forwarding back on.
  - `permitopen="127.0.0.1:11434"` allows a forward to this address and port
    only. Use the model's port.
  - `command="/bin/false"` runs `/bin/false` instead of any command or shell
    the client asks for. So the key gets no shell and no command.

  The server then lets the key reach the model's port and nothing else. So a
  copy of the key in the container gives no shell on the server.
- **`setup` shows the line only when it creates the key.** After a change of
  `model.port`, update the `permitopen` port in that line on the server by
  hand.
- **The server's SSH daemon must allow TCP forwarding**
  (`AllowTcpForwarding`). Ubuntu does by default, Alpine does not.
- **Only that key goes into the container**, with `~/.ssh/known_hosts` and
  `~/.ssh/config`, each read-only. Your other keys stay out of it.
- **`setup` first logs in with your own key**
  (`ssh -o BatchMode=yes <host> true`), so that login must work without a
  prompt. Log in once with your own `ssh` before, to record the server's host
  key.
- **A key of your own with a passphrase** needs `useAgent` set to `true` in
  the config and a running SSH agent. This works on Linux and macOS only: the
  Windows SSH agent is a named pipe, which a Linux container cannot use. The
  tunnel may then log in with any key in the agent, including one the server
  does not limit.
- **On Windows, `~/.ssh/config` goes into the Linux tunnel container.**
  Windows-only settings in it, such as `IdentityAgent \\.\pipe\...` or a
  `ProxyCommand` that runs a Windows program, break the tunnel. Give the
  server a `Host` block without them.
- **The tunnel restarts with Docker**, so it comes back after a reboot.

## Projects folder

The container sees one folder, the projects folder, mounted read-write.
Only the hooks and `.git/config` of each repository in it are mounted
read-only: see [Security](#security).

It is refused when it **is** one of these, or **holds** one:

- your home folder (a folder above it holds `~/.ssh`);
- the tool's own files: the executable, its config folder and its data folder,
  or your rules file. An agent could then change its own rules;
- an app-data folder: `AppData` on Windows, `~/Library` on macOS;
- on Windows, a PowerShell profile folder: `Documents\PowerShell` and
  `Documents\WindowsPowerShell`, also in a `Documents` folder that OneDrive
  moved. PowerShell runs the profile there at each start, on your computer. So
  `Documents` itself, or a OneDrive folder that holds it, is refused;
- a system folder that can differ per machine or sit in a shared folder: on
  Linux the runtime folder of your session (`$XDG_RUNTIME_DIR`), `/tmp/.X11-unix`
  and `/mnt/wslg`; on Windows `C:\Windows`, `C:\Program Files`,
  `C:\Program Files (x86)` and `C:\ProgramData`.

It is refused when it **is or lies in** one of these:

- the tool's own files, an app-data folder, a PowerShell profile folder or one
  of the per-machine system folders above, such as
  `~/Library/Application Support/x`. A folder inside your home folder is fine
  otherwise;
- a hidden folder directly in your home folder, such as `~/.ssh`, `~/.docker`,
  `~/.aws`, `~/.config` or `~/.jetbrains`;
- a system folder with a fixed path: on Linux `/bin`, `/boot`, `/dev`, `/etc`,
  `/lib*`, `/opt`, `/proc`, `/run`, `/sbin`, `/snap`, `/sys`, `/usr` and
  `/var`; on macOS `/System`, `/Library`, `/Applications`, `/bin`, `/sbin`,
  `/usr`, `/etc`, `/var`, `/private`, `/dev`, `/opt` and `/cores`. `/run`
  holds the Docker socket, which controls the whole machine. So a disk that
  the desktop mounts under `/run/media/<user>/` is refused too: use a folder in
  your home folder instead. A folder in your home folder is fine when home
  itself lies in one of these, as `/var/home/<user>` does on Fedora Silverblue
  and the other Fedora Atomic desktops;
- under WSL, a Windows system folder (`/mnt/c/Windows`, `Program Files`,
  `ProgramData`), or an `AppData` or hidden folder of a Windows user.

It is refused when it **is exactly** one of these:

- on Windows, a drive root, the `Users` folder, the folder of one user, or a
  UNC path (`\\server\share`);
- under WSL, `/mnt`, `/mnt/<drive>`, `/mnt/<drive>/Users` or
  `/mnt/<drive>/Users/<name>`. A folder below them, such as
  `/mnt/e/projects`, is allowed.

It is refused when it is on a network drive that the tool detects: a mapped
drive letter on Windows, or an SMB or NFS mount and the like on Linux and
macOS. Docker Desktop cannot mount these reliably, and a share's root may hold
other people's files. Use a local copy. When the tool cannot run the query
that detects a network drive, it does not refuse the folder.

`E:\projects`, `~/Projects` and `/mnt/e/projects` are fine. The check runs before any container
starts, after resolving symbolic links and `..`, and ignores case on Windows
and macOS.

`local-llm new-project <name>` creates a project in the projects folder, with
git and an empty first commit, which the `review` agent needs.

## Your coding rules

Write them in a markdown file anywhere outside the projects folder, and give
its path to `setup` (`rulesFile` in the config). OpenCode follows them in
every session.

Keep the rules short and about code only. Every request carries them, and a
local model follows a short list better than a long one. An instruction file
written for another assistant, such as a `CLAUDE.md`, also holds rules about
its own tools and machines, which only cost context here.

OpenCode in the container reads no rules or config from a project: no
`AGENTS.md`, no `opencode.json(c)` and no `.opencode` folder with agents,
commands or skills. A repository from someone else could otherwise replace
`build` with an agent that runs every command without asking, and turn off
the plugins. Put the rules of one project in your coding rules as well.

## Commands

| Command | Does |
|---|---|
| `setup` | Asks the questions (`--yes`: takes the answers it finds), saves the config, checks Docker and the model, builds the images, runs `up` and `verify`, shows the editor config |
| `up` | Starts the relay and the proxy, and the tunnel for a remote model. For Ollama, builds the `agent` model from `model.ollamaBase`. Starts a stopped [Ollama container](#ollama-in-a-container) first |
| `verify [--no-agent]` | Runs the checks listed under [What it guarantees](#what-it-guarantees). `--no-agent` skips the tool-call check and the checks of the build and plan agents; the chat-reply check still needs the model |
| `opencode [args]` | Starts OpenCode in this terminal, in the projects folder. Arguments go to OpenCode |
| `acp` | Starts OpenCode for an editor, over ACP. Stdout holds nothing but ACP messages |
| `new-project [name]` | Creates a project folder with a git repository |
| `exec [--workdir <folder>] <command>` | Runs a command in the OpenCode container, for the eval and tests |
| `mcp` | Starts an MCP server on `127.0.0.1:8765` that lets an online LLM ask the local model about a project. See [Online LLMs over MCP](#online-llms-over-mcp) |
| `config` | Prints the loaded config as JSON |
| `update` | For a [run from source](#run-from-source): `git pull --ff-only`, then `up` with the new version. Changes nothing when local work is in the way |
| `version` | Prints the version |

## Configuration

`setup` writes the config file. Edit it by hand to change an answer later.

| OS | Config file |
|---|---|
| Linux | `$XDG_CONFIG_HOME/local-llm/config.json`, by default `~/.config/local-llm/config.json` |
| macOS | `~/Library/Application Support/local-llm/config.json` |
| Windows | `%APPDATA%\local-llm\config.json` |
| Any, with `LOCAL_LLM_HOME` set | `config/local-llm/config.json` in that folder |

`LOCAL_LLM_HOME` names one folder for everything of this tool: the config goes
into its `config` folder, the files for the containers into `data`, and `setup`
offers its `projects` folder as the projects folder. Set it for each start,
also in the config of your editor, or the tool looks in the default place. It
does not move an existing config: move the folders yourself, or run `setup`
again. A run from source finds that folder itself when it lies around the
checkout, see [Run from source](#run-from-source).

| Field | Holds |
|---|---|
| `projectsDir` | The projects folder: an absolute path |
| `model.serverKind` | `ollama` or `openai-compatible` |
| `model.port` | The model server's port. Defaults: 11434 for Ollama, 1234 for the others |
| `model.name` | The model name OpenCode asks for. `agent` for Ollama |
| `model.contextTokens` | The context size, at least 2048. Default 32768. OpenCode gets three quarters of it |
| `model.ollamaBase` | Ollama only: the model that `up` builds `agent` from, with this context size. `null` for another server |
| `model.sampling` | Ollama only: `temperature`, `top_p`, `top_k` and `min_p` that `up` builds into `agent`. `{}` keeps the values of `ollamaBase` |
| `tunnel` | `null` for a model on this machine, otherwise the three fields below |
| `tunnel.sshHost` | The SSH address, such as `ann@gpu-pc` |
| `tunnel.sshKey` | The tunnel's key, by default `~/.ssh/local-llm-tunnel` |
| `tunnel.useAgent` | `true` to use the SSH agent. Linux and macOS only |
| `rulesFile` | The path of your coding rules, or `null` |
| `timeZone` | The time zone of the container |
| `harness` | Optional limits for OpenCode: `steps`, `toolOutputLines`, `toolOutputBytes`, `outputTokens`, `contextShare` and `foundCode`. See below |
| `languages` | Extra runtimes in the container, such as `["go", "rust"]`: `go`, `java`, `ruby` or `rust`. Optional; empty by default |

`LOCAL_LLM_CONFIG_OVERRIDE` names a JSON file whose fields replace the ones in
the config for that run, such as `eval/qwen3.8.json`. A `model` in it changes
only the fields it names.

Once a day at most, `setup`, `up` and `verify` ask GitHub for the latest
release and say when there is a newer version. GitHub sees your address and
the time of that request; the CLI sends nothing else. It is off when `CI` is
set, and `LOCAL_LLM_NO_UPDATE_CHECK=1` turns it off. The time of the last
check is the file `last-update-check` in the data folder.

After a change of the model, `contextTokens`, `ollamaBase` or `sampling`, run
`up`.

The container always holds Node, PHP and Python, for the agent's commands and
the syntax checks. `languages` adds the runtime of another language, so the
agent can also build, run and test that code:

| Language | Debian packages | Syntax check after each edit |
|---|---|---|
| `go` | `golang-go` | `go-lint` (`gofmt -e`) |
| `java` | `default-jdk-headless`, `maven` | none |
| `ruby` | `ruby` | `rb-lint` (`ruby -c`) |
| `rust` | `rustc`, `cargo` | none |

The image is built anew with these packages at the next run, which takes a few
minutes and a few hundred MB per language. The container still has no
internet: a build that downloads dependencies, such as `go mod download`,
`cargo fetch` or Maven, fails there. Fetch them on your computer first, into
the project, such as with `go mod vendor` or `cargo vendor`. Without its
language, `go-lint` and `rb-lint` say "Not checked".

The sampling settings decide how the model picks each next word: the
temperature how much chance plays a part, `top_p`, `top_k` and `min_p` how
many candidate words it picks from. For a Qwen3.6 model, `setup` fills in
Qwen's values for precise coding: `temperature` 0.6, `top_p` 0.95, `top_k`
20 and `min_p` 0. Ollama's `qwen3.6` has temperature 1, Qwen's value for
general use. For another model `setup` leaves `{}`; look up the values on its
model card. OpenCode sends none of these values, so the model's own apply.
Another server, such as `llama-server`, takes them as flags:
`--temp 0.6 --top-p 0.95 --top-k 20 --min-p 0`.

OpenCode summarizes the older part of a conversation (compaction) when it
fills 85% of its share of the context: about 20,900 tokens of the default
24,576. The output of one tool call is cut at 400 lines or 16 KiB, about 4,000
tokens, so one long output cannot fill the context.

These limits suit a small model with about 32k of context. For a larger model
or context, `harness` in the config changes them. Each field is optional; one
that is left out keeps its default:

| Field | Default | Range | Holds |
|---|---|---|---|
| `steps.build`, `steps.plan`, `steps.explore`, `steps.review` | 50, 30, 30, 20 | 1 to 1000 | The most turns each agent takes for one request. Stops a model that repeats itself |
| `toolOutputLines` | 400 | 50 to 10,000 | The output of one tool call is cut at this many lines |
| `toolOutputBytes` | 16384 | 4096 to 1 MiB | ... or at this many bytes, whichever comes first |
| `outputTokens` | 16384 | at least 256, below OpenCode's share of the context | The most tokens the model writes in one answer |
| `contextShare` | 0.75 | 0.5 to 0.95 | The part of `model.contextTokens` that OpenCode counts with. It estimates tokens up to 25% too low for code |
| `foundCode` | `true` | `true` or `false` | Whether `build` and `plan` start with the code that a search finds for your first message. See [the harness](#the-harness) |

For example, for a model with 131072 tokens of context:

```json
"harness": {
    "steps": { "build": 100, "explore": 60 },
    "toolOutputLines": 1000,
    "toolOutputBytes": 65536,
    "contextShare": 0.8
}
```

The steps go into the `steps:` line of each agent file, which the CLI writes
to the run folder with every other line unchanged; the permission rules of the
agents are not configurable. A change applies at the next run of OpenCode. A command keeps its last
lines, where a test run shows its result; other tools keep their first. The
full output stays in a file in the container. `read` is not cut this way: it
reads a long file in parts.

## The harness

The agents in `opencode/config/agents/` shape how OpenCode works, the same on
every machine. They are embedded in the executable and written to the data
folder on every run, not read from this repo. A change in
`opencode/config/agents/` applies at the next run of `bin/local-llm`, or after
a new build. Edits in the data folder are overwritten on the
next run.

| Agent | What it does |
|---|---|
| `build` | The default. Reads first, makes small changes, checks them and calls `review`. Asks before any command that is not read-only. |
| `plan` | Read-only. Investigates the code and writes a plan. Switch to it with Tab, or in the editor's mode menu. |
| `review` | A subagent that checks the uncommitted changes against the coding rules and for bugs. |
| `explore` | A read-only subagent that searches the code for `build` and `plan`. Replaces OpenCode's own `explore`, which may run any command and search the web without asking. |

No agent goes online: web search and web fetch are turned off in all four.
`build` and `plan` cannot start OpenCode's own `general` subagent, which may
run any command and go online without asking.

**The agent starts with code from your project.** A small local model often
searches for the wrong words, or stops too early. So for the first message of a
session, the plugin `found-code.ts` in `opencode/config/plugins/` searches the
project itself, and gives `build` or `plan` the code that fits best, before your
message. It is the search of `explore_code`, see
[Online LLMs over MCP](#online-llms-over-mcp): at most 11 files and 19,000 characters, about 5,500 tokens. It runs in the container,
with your own model, and takes one to a few seconds. In a measurement the agent
then answered about twice as many questions right, in less time
([results](eval/build-agent/README.md#results)).

- OpenCode shows a line with the files, such as `Found code: src/pump.py`, above
  your message. An editor does not show it, because OpenCode does not pass that line
  on to editors.
- Later messages of the same session get no new code, because the context would
  fill up. Start a new session for another subject.
- The code can be the wrong code. The agent is told so, and can still search and
  read files itself.
- To turn it off, set `"foundCode": false` in `harness` in the config. It is
  also off when OpenCode's share of the context is below 16,384 tokens.

`verify` checks that the agent gets the code.

**Files the agents may not write.** `build` may edit every file in a project,
except:

- `.git`;
- `opencode.json`, `opencode.jsonc` and the `.opencode` folder: OpenCode on
  your computer reads its config and agents from the project, so there an
  agent could change its own rules;
- `.zed`, `.idea`, `.vscode`, each file whose name ends in `.code-workspace`,
  `.nvim.lua`, `.exrc` and `.envrc`: through these an editor or tool on your
  computer can start a program, outside the container. Blocking `.idea` as a
  whole also stops harmless edits there;
- the config of other coding agents: `.claude`, `.mcp.json`, `.cursor`,
  `.gemini`, `.codex`, `.continue`, `.windsurf`, `.kiro`, `.amazonq`, `.roo`
  and `.clinerules`. Their hooks and MCP servers start programs on your
  computer when you use that agent;
- `.devcontainer` and `.devcontainer.json`: an `initializeCommand` there runs
  on your computer when an editor opens the dev container;
- `.yarnrc.yml`, `.yarnrc`, `.npmrc` and `.pnpmfile.cjs`: yarn, npm and pnpm
  read them on your computer, and `yarnPath` or a pnpm hook runs code;
- `.gitmodules`, which `git submodule` on your computer reads, and
  `.gitconfig`, which a git config can include;
- `.husky`, `.pre-commit-config.yaml`, `captainhook.json`, each name that
  starts with `lefthook` or `.lefthook`, and each name that starts with
  `grumphp.`: these tools run the commands in them on your computer at each
  git commit. A hook that runs the tests still runs the code the agent wrote;
- `node_modules` and `vendor`: your editor, npm, composer and the tests run
  that code on your computer. This also blocks a folder of your own with that
  name, such as `public/vendor`;
- the files of other languages through which a tool on your computer starts
  a program, often just by opening the project:
  - `.venv` and `venv`: your editor runs the Python in there;
  - `.cargo`, `rust-toolchain` and `rust-toolchain.toml`: rust-analyzer runs
    cargo with that config and toolchain;
  - `.mvn`, `gradle.properties` and `gradle-wrapper.properties`: an IDE that
    imports a Java project runs Maven or Gradle with them, and downloads the
    Gradle that the wrapper names;
  - each name that starts with `Directory.Build.`: Visual Studio and Rider
    build with them when they open a solution;
  - `.yarn`: yarn runs its own release and plugins from there;
  - `.helix` and each name that starts with `.dir-locals`: Helix starts the
    language servers named there, Emacs evaluates the code;
  - each name that starts with `mise.` or `.mise`: mise runs their hooks when
    you enter the folder;
  - `.pdbrc`, `.irbrc` and `.pryrc`: the Python and Ruby debuggers and
    consoles run them when they start in the folder.

Change those files yourself.

Windows and macOS ignore the letter case of a file name, so `.GIT/hooks` is
the same folder as `.git/hooks` there. Windows can also reach a folder by its
short name, such as `GIT~1` for `.git`. The edit rules in
`opencode/config/agents/build.md` compare with the case, so the plugin
`protect-files.ts` in `opencode/config/plugins/` refuses these files in any
case, before the edit, write or patch runs. It also refuses every name with a
`~` followed by a digit, and a file named `.git`, which can point git to
another folder.

A symbolic link reaches these files under another name: with `docs` linked to
`.git`, a write to `docs/hooks/pre-commit` lands in `.git/hooks/pre-commit`. A
repository can bring such a link along, since git checks links out on Linux
and macOS. So the plugin follows each link in the path, and refuses the write
when it reaches a protected file, or when it cannot follow a link.

**Only the project it works in.** The container sees the whole projects
folder, so a prompt injection in one project could change the code of
another. The plugin refuses an edit, write or patch that lands outside the
folder OpenCode works in, also through `..`, an absolute path or a symbolic
link. Through the editors that is the project you opened. `local-llm opencode`
in the terminal starts in the projects folder itself, so there the whole
folder counts as the project. Reading is not limited: `cat ../other/file`
still works. A shell command that writes elsewhere still asks first.

**No hidden characters.** Some characters show nothing on screen, or show
text in another order than a compiler or a model reads it: Unicode tag
characters (U+E0000 to U+E007F), bidi controls (U+202A to U+202E and U+2066 to
U+2069) and two or more variation selectors in a row. Through them a file can
carry instructions for the next agent, or code, that you do not see in the
diff. The plugin refuses an edit, write or patch whose new text holds one of
them. The agent may still remove them, and may write one variation selector,
as in an emoji. The flags of England, Scotland and Wales use tag characters,
and a file in Arabic or Hebrew may hold bidi controls: write those yourself. A
shell command that writes them still asks first.

**No new JSON schema.** An editor may download the schema that a JSON file
names in `"$schema"` when you open the file. That request runs on your
computer, outside the container, and its URL could carry your code to
someone else. VS Code asks first for a domain outside its trusted list; other
editors may not. The plugin refuses an edit or write of a `.json` or `.jsonc`
file that would add a new `http` or `https` URL there. A schema the file
already names may stay, and a relative path is fine. To check this, the
plugin needs the edit's old text exactly as it is in the file; for a patch,
which OpenCode applies with loose matching, it refuses each new URL in a JSON
file. Add a schema yourself.

**Installing dependencies runs scripts.** The agent may edit `composer.json`
and `package.json`, including their `scripts`. When you install dependencies
on your computer, those scripts run there, outside the container. Read the
diff of both files first.

**A syntax check after each edit.** The plugin `lint-after-edit.ts` in
`opencode/config/plugins/` checks the syntax of each file an agent edits or
writes, with a command from the image that only reads the file:

| Files | Command |
| --- | --- |
| `.php` | `php-lint` |
| `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs` | `ts-lint` |
| `.py`, `.pyi` | `py-lint` |
| `.json`, except `tsconfig*.json` and `jsconfig*.json`, which may hold comments | `json-lint` |
| `.yaml`, `.yml`, except a file with `{{`, such as a Helm template | `yaml-lint` |
| `.sh`, `.bash`; with `bash -n` when the first line names bash, else `sh -n` | `sh-lint` |

When the file has a syntax error, the agent reads that error in the result of
its edit. The build agent may also run these commands itself without asking. So the check does not depend on the model
remembering to run it. `verify` checks that it still reports an error, since a
new OpenCode version can stop it without any message.

**No endless repeats.** A local model can get stuck making the same tool call
again and again, such as an edit that fails the same way each time, until its
steps run out. The plugin `repeat-guard.ts` refuses the third identical call
in a row in a session, before it runs, and tells the agent to change its
approach. A call with other input in between starts the count again. `verify`
checks it as well.

**No whole-file overwrites.** A local model often rewrites a whole file with
the write tool to change a few lines, and then leaves out or shortens parts it
did not mean to change. The build prompt forbids it; the plugin
`write-guard.ts` enforces it. It refuses a write to a file that exists and is
not empty, and tells the agent to use the edit tool, which changes only the
text it names. A new or empty file may still be written: the edit tool cannot
fill an empty file. `verify` checks it as well.

**OpenCode does not start without its rules.** `compose.yaml` mounts
OpenCode's config, your coding rules, the agents and the plugins from your
computer into the container. When Docker cannot see one of them, it mounts an
empty folder instead, without an error, and OpenCode would run without the
rules of `build` and without the plugins. So `opencode` and `acp` start
OpenCode through `require-harness`, which refuses when one of them is
missing. `exec` runs any command and does not check; `bin/eval.sh` puts
`require-harness` before `opencode run` itself.

The agents in `opencode/config/agents/` use OpenCode's V2 rules: one
ordered `permissions` list, with the actions `shell` and `subagent`, as the
[docs at opencode.ai](https://opencode.ai/docs/permissions/) describe them.
The last matching rule wins. Custom commands are not part
of this harness: `opencode run` sends `/name` to the model as plain text.

The text under the frontmatter of each agent file is that agent's whole system
prompt. Keep it there. OpenCode 2.6.7 picks a system prompt by the model name
for an agent without one of its own: a name with `gpt`, `claude`, `kimi`,
`trinity` or `muse` in it gets a prompt for that model family. With the text in
place, it skips that choice, also when it shortens a long conversation. So the
models `agent` and `gpt-oss-120b` in [Comparing models](#comparing-models) get
the same prompts, and an eval compares the models, not their prompts.

## Comparing models

`bin/eval.sh` compares models and settings on fixed tasks: it has the build
agent solve each task in `eval/tasks` and checks the result. It is a bash
script, for Linux, macOS or WSL, and needs bash 4 or later (macOS's own bash
3.2 is too old), `curl`, `git` and `jq`. Each run is
added to `out/eval-results.tsv`. A local model does not answer the same way
twice, so run each task more than once: `EVAL_REPEAT=3 bin/eval.sh` prints per
task how often it was solved.

The end of a run shows how far to trust the score. `Solved in each of the 3
tries` counts the tasks the model solved every time: a model you leave alone
with a task must solve it each time, not now and then. The total gets a 95%
interval (a Wilson interval), the range the real pass rate lies in. With 10
tasks and 3 tries, 21 of 30 runs gives 52-83% and 25 of 30 gives 66-93%: the
ranges overlap, so count a difference of 4 runs or less as a tie. Compare two
models per task instead, on the same tasks and tries. More tries make the score
of each task surer, but say nothing about work that is not in the tasks: only
more tasks do.

`EVAL_REPORT=1 bin/eval.sh` prints a table of all runs in the results file,
without a model: a row per task, a column per model, context, KV cache and
sampling, with the runs solved of the runs in each cell. Below it come the
total with its interval, the tasks solved in each run, and the median seconds
of the solved runs. Runs from before the `sampling` column get a column of
their own. Runs of another harness commit or rules file count in the same
column: to keep them apart, give each comparison its own `EVAL_RESULTS` file.

Each attempt keeps three files in `out/eval-runs/<run>/<task>.<try>/`, to see
why it passed or failed: `events.jsonl` with what the agent did, `agent.diff`
with its changes to the project, and `check.txt` with the output of the check.
`out/` is not in git, and the events hold whatever the agent read. Remove old
runs by hand.

Each task folder holds `prompt.txt`, the `project` the agent works in,
`check.sh` and `solution.patch`, the `git diff` of a correct solution. The agent
sees only the project. `EVAL_ORACLE=1 bin/eval.sh` tests the checks without a
model: each check must fail on the untouched project and pass once
`solution.patch` is applied. Run it after you add a task or change a check. A
check that a correct solution cannot pass, or that passes without any work,
makes each model look worse or better than it is. It shows only that one
solution passes: a check can still refuse another correct way to write it.

The prompts of `twig-route-link`, `inactive-notice` and `http-cache-switch`
name no file, so the agent has to find the code first, and the last two need
changes in more than one file. Their checks also test that what worked before
still works, such as the other links on a page.

Before the tasks, the eval runs `local-llm verify --no-agent` and stops if a
check fails: a broken model server, proxy, network or container would otherwise
show as a row of FAIL results. It leaves out the agent checks of `verify`. Those
depend on what the model chooses to do, and a model that fails one is still
worth an eval. Run the full `verify` yourself after you change the agents or
plugins.

It runs the CLI of this repository from source, through `bin/local-llm`, which
needs [Bun](https://bun.sh). So the agents and plugins always belong to the
commit in the results. To measure another one, such as a released executable,
name it in `LOCAL_LLM_BIN`. The variable may hold a command with arguments,
split on spaces.

To compare another model without changing your config, name its settings in an
override file. `eval/qwen3.8.json` holds
`{"model": {"ollamaBase": "qwen3.8:27b", "sampling": {}}}`: Qwen3.8 has no
separate values for coding, so it keeps its own.
The model server must already have the override's model. Run `up` with the
same override first, so that an `ollamaBase` model is built:

```sh
LOCAL_LLM_CONFIG_OVERRIDE=eval/qwen3.8.json local-llm up
LOCAL_LLM_CONFIG_OVERRIDE=eval/qwen3.8.json EVAL_REPEAT=3 bin/eval.sh
local-llm up   # back to your own settings
```

`eval/llama-server.json` compares a model that runs on llama.cpp's
`llama-server` instead of Ollama, such as a large MoE model with its experts in
system RAM. It points the harness at an OpenAI-compatible server on port 1234,
with the model name `gpt-oss-120b` and a context of 32768 tokens. For another
model, change `name` and `contextTokens` in the file.

First unload the Ollama model, so that `llama-server` gets the VRAM:
`ollama stop agent`. Then start `llama-server` in a second terminal, with the
same name, context and port as the file, on `127.0.0.1`:

```sh
llama-server -m <model>.gguf --alias gpt-oss-120b --jinja --no-mmproj -c 32768 --host 127.0.0.1 --port 1234
```

`--jinja` makes it use the model's chat template, which tool calls need.
`--no-mmproj` and no `--mmproj` keep it from fetching image URLs: see
[Requirements](#requirements).
Flags such as `--n-cpu-moe`, which keeps the experts of a MoE model in system
RAM, go on the same line. Then run the eval with the override:

```sh
LOCAL_LLM_CONFIG_OVERRIDE=eval/llama-server.json local-llm up
LOCAL_LLM_CONFIG_OVERRIDE=eval/llama-server.json EVAL_REPEAT=3 bin/eval.sh
local-llm up   # back to your own settings
```

The `seconds` column includes a short container start for each run, so it is
not exactly comparable with rows from the old scripts.

Two settings fill columns of the results file:

- `EVAL_KV_CACHE` is the KV cache type of the model server, for the
  `kv_cache` column. This tool does not set it. To compare KV cache types,
  change `OLLAMA_KV_CACHE_TYPE` in Ollama's own settings, restart Ollama, and
  set `EVAL_KV_CACHE` to the same value.
- `EVAL_OLLAMA_LOG` is Ollama's log file. The run then counts the lines about
  truncated prompts in it. Without it, the column says `n/a`.

`EVAL_TIMEOUT` (seconds per task, default 900) and `EVAL_RESULTS` (the results
file) are optional too.

The last columns of each row say what else the result depends on, so a change
between two runs shows: `opencode_version` as the container reports it,
`harness_commit` (the commit of this repo, with `-dirty` for changes not yet
committed), `rules_hash` (the first 12 characters of `git hash-object` of your
rules file, or `none`), `server_kind`, `override` (the value of
`LOCAL_LLM_CONFIG_OVERRIDE`, or `none`), `timeout_seconds` and `sampling` (the
sampling values local-llm gives the Ollama model, `default` when it gives none,
or `n/a` for another server, whose flags the eval cannot see). With a released
executable in `LOCAL_LLM_BIN`, the agents and plugins come from that
executable, not from `harness_commit`. An older results file gets the names of
the new columns in its first line; its rows keep their columns.

Three more columns show how the agent worked: `output_tokens` (each token the
model wrote, its reasoning included), `tool_calls` and `failed_tool_calls`. A
call fails when the tool reports an error, when the model names a tool that does
not exist or gives arguments that do not fit, or when a rule refuses it. Many
failed calls point to a model that writes broken tool calls, rather than one
that writes wrong code.

Before the tasks, the eval sends the model one fixed request: a list of 400
short lines. Ollama loads the model for it, so the load time does not count in
the first task. The answer fills three columns: `load_seconds`,
`prompt_tokens_per_second` (how fast the model reads) and
`output_tokens_per_second` (how fast it writes). Ollama reports all three,
`llama-server` the two speeds; another server gets `n/a`. Speed is half of a
choice between KV cache types or context sizes.

`rule_hits` counts the lines the agent added that break a coding rule, by file
type: in SCSS and CSS `!important`, a class name built with `&-` or `&__`, and
a fixed `px` value in `@media`; in TypeScript and JavaScript `: any` and
jQuery; in PHP `select('*')`, `#[Cache]` and `#[MapQueryParameter]`. It does
not decide whether a task passes, but shows in every task how well the model
keeps to the rules. The lines are in the attempt's `agent.diff`.

### Measuring the MCP server

`bin/eval-explore.sh` asks `local-llm mcp` 15 fixed questions about a small
Symfony shop in `eval/explore/project`, the way an online LLM does with
`explore_code`, and checks each answer. It measures the server as a whole, so
a change to it, such as a container that keeps running, shows in the same
numbers. It needs the same tools as `bin/eval.sh` and `tar`, and runs
`verify --no-agent` first.

By default the eval decides itself how often it asks each question (`EVAL_REPEAT=auto`).
It asks all questions once, a round, and after each round computes the 95%
interval of the share of right answers so far, such as 59-84%. Once that
interval is at most 20 points wide (`EVAL_TARGET_WIDTH`), after at least 2
rounds, the result is clear and it stops; else it stops after 10 rounds
(`EVAL_MAX_REPEAT`). A model that answers each question the same way each time
needs fewer rounds than one that varies. With 15 questions that is about 6
rounds, half an hour on an RTX 3050. A number in `EVAL_REPEAT` asks each
question that many times, as before.

```sh
bin/eval-explore.sh                     # all questions, round after round until the result is clear
EVAL_REPEAT=3 bin/eval-explore.sh       # all questions, each three times
bin/eval-explore.sh vat-germany refunds  # only these
EVAL_REPORT=1 bin/eval-explore.sh       # a table of the results so far
EVAL_ORACLE=1 bin/eval-explore.sh       # test the checks, without a model
EVAL_HINTS=1 bin/eval-explore.sh        # pass each question's hints
EVAL_HINTS=source bin/eval-explore.sh   # name the file and lines of each answer
EVAL_SIZE=l bin/eval-explore.sh         # the project about 100 times larger
```

The eval measures the server of your own checkout, see
[Run from source](#run-from-source). In WSL, the CLI has its own config: run
`bin/local-llm setup` there once.

`EVAL_HINTS=source` shows how much a better search can gain. Each question
then names its `source` file and up to three lines in it that hold the
expected facts, so the model only has to read. Compare its column with the
one without hints: the difference is what the search loses, and what still
fails with the source given is not solved by a better search.

The eval starts its own `local-llm mcp` and stops it with Ctrl-C at the end,
so stop your own one first: both use port 8765. With Ollama it waits until the
server has loaded the model, so the load time does not count in the first
question. It copies the project to a new folder in your projects folder for
each run, and removes it at the end.

`eval/explore/questions.json` holds the questions. Each has:

- `expect`: regular expressions that a right answer holds, each of them,
  matched without regard to case, such as the class and the value asked for.
- `reject`: regular expressions that a right answer does not hold. The
  question `refunds` asks about code that does not exist, and an answer that
  names a refund class in `src/` is made up.
- `source`: the file the answer rests on, for the `names_source` column, or
  empty when there is none.
- `reference`: a right answer, for `EVAL_ORACLE=1`. It must pass the check and
  name its source, and a wrong answer must fail. Run it after you add or change
  a question.
- `hints`, optional: what an online LLM could already know before it asks,
  such as a class it saw, passed as `explore_code`'s `hints` with
  `EVAL_HINTS=1`. `EVAL_ORACLE=1` fails a question whose hints hold one of its
  `expect` patterns: such a hint hands over the answer.

Before the questions, the eval asks one that needs no work three times: to
reply with OK, without tools. The first warms Ollama's prompt cache. The
average of the other two is `overhead_seconds`: what each question costs
before the model works on it, such as starting the container and OpenCode and
reading the cached prompt. A server that keeps running between questions would
save most of it, so it shows what such a change can gain at most.

The test project has 34 files, and a real one has hundreds or thousands. A
larger project makes the work harder: the file list in the prompt no longer
holds every file, a search finds more files with similar names, and each step
fills more of the context. `EVAL_SIZE` asks the same questions about a larger copy of the
project, so the report shows how the answers change with the size:

| `EVAL_SIZE` | Files | What the copy gets |
|---|---|---|
| `s` (default) | 34 | Nothing: the project as it is |
| `m` | about 350 | 25 modules, each an entity, repository, service, controller, form, two templates, two tests and three migrations, and the decoys |
| `l` | about 3,000 | 250 such modules and the decoys. The file list in the prompt then folds `migrations/`, `templates/` and most folders of `src/` |

The modules are about other subjects, such as Warehouse or SupplierRating,
and their names hold no word of the questions, so the right answers stay the
same. Each size always gets the same files. The decoys are the files in
`eval/explore/decoys/`: files that look like an answer but are not, such as a
VAT calculator with the rates of 2020 that nothing calls any more, or a
Messenger routing for the test environment only. An answer that takes a decoy
for the code misses an expected fact. `cli/scripts/grow-explore-project.ts`
adds the files to the copy, so the eval needs [Bun](https://bun.sh) for `m`
and `l`. To measure all three sizes:

```sh
for size in s m l; do EVAL_SIZE=$size bin/eval-explore.sh; done
EVAL_REPORT=1 bin/eval-explore.sh
```

The check looks for words, not meaning: an answer that names the right class
for a wrong reason still passes. Read the answers in
`out/explore-runs/<run>/<question>.<try>/answer.txt` before you trust a
difference, next to `response.json` with the whole response, and the
server's own output in `mcp.log`.

Each answer adds a row to `out/explore-results.tsv`: `result` (`PASS`, `FAIL`,
or `ERROR` when the server gave no answer), `seconds` as the client waited,
`server_seconds`, `steps`, `tool_calls`, `failed_tool_calls`, `output_tokens`
and `peak_prompt_tokens` from the answer's `_meta`, `names_source`, and the
`reason` of a failure. The last columns are the ones of `bin/eval.sh` that say
what else the result depends on, then `overhead_seconds`, and `hints` (`yes`
for a run with `EVAL_HINTS=1`, `source` for one with `EVAL_HINTS=source`),
then `size` (`EVAL_SIZE`) and
`project_files`, the number of files in the copy, `set`, the name of the
folder with the questions, and `code_holds_answer`: `yes` when the code that
came with the answer holds each expected pattern, so the online LLM can still
find a fact that the local model got wrong. Only the model's own text is
judged for `result`; the code is saved as `found-code.txt` next to
`answer.txt`. The report has a table per set, with a column per
model, context, KV cache, sampling, harness commit, hints and size, so a
change to the server gets a column of its own once it is committed. `EVAL_KV_CACHE` and
`EVAL_RESULTS` work as in `bin/eval.sh`.

The shop in `eval/explore` was made for this eval, and the instructions of the
explore agent were improved with its questions, so its score can be too good.
`eval/explore-projects` therefore holds 12 questions each about three existing
projects: Symfony Demo (PHP), linkding (Python) and Umami (TypeScript). They are
only for measuring: never change the agent to get one of these questions right.
Measure the shop and the three projects with one command:

```sh
bin/eval-explore-all.sh                  # all four, then the report
bin/eval-explore-all.sh linkding umami   # only these; the shop is explore
EVAL_HINTS="0 source" bin/eval-explore-all.sh   # without hints, then with the source named
EVAL_REPEAT=2 bin/eval-explore-all.sh    # shorter: each question twice
EVAL_ORACLE=1 bin/eval-explore-all.sh    # test the checks, without a model
```

The first run fetches the three projects from GitHub to
`out/explore-projects/`, each at the commit its answers were checked against.
Later runs use those copies. The report has a table per question set.

### Measuring whether it helps Claude Code

The other measurements are about the local model and the search.
`bin/eval-claude-code.sh` asks Claude Code itself, with your subscription, 24
questions about linkding and umami: without `explore_code`, with it, and with
only the code that the search finds. It compares the right answers and the
tokens:

```sh
bin/eval-claude-code.sh                         # 72 sessions of Claude Code
bin/eval-claude-code.sh --questions page-sizes  # try it with one question, 3 sessions
bin/eval-claude-code.sh --report                # the results so far
```

`eval/claude-code/README.md` says how the sessions are set up and what the
numbers do not show.

### Measuring whether the search helps the build agent

The plugin `found-code.ts` gives the `build` agent the code that a search finds.
`bin/eval-build-agent.sh` measures whether that helps: it asks 36 questions about
linkding and umami, without the plugin and with it, each twice. It uses only your
local model:

```sh
bin/eval-build-agent.sh                         # 144 questions, about an hour or more
bin/eval-build-agent.sh --questions page-sizes  # try it with one question, 4 runs
bin/eval-build-agent.sh --variants plugin       # only with the plugin, 72 questions
bin/eval-build-agent.sh --report                # the results so far
```

Before the plugin was built, the same script measured the code itself. With
gemma4:e4b it helped: 38 of 72 answers were right with the code and 18 without
it, in less time. With the plugin itself, 33 of 72 were right.
`eval/build-agent/README.md` has the results, and says when the code helps
enough, set before them.

`bin/eval-build-agent-tasks.sh` does the same for changes in code: 10 small tasks
in BookStack, Healthchecks and Excalidraw, without the code and with it, each
three times. The agent solved 15 of 30 with the code and 8 without it, one short of
what was set beforehand as enough. The same README describes the tasks and the
results:

```sh
bin/eval-build-agent-tasks.sh                        # 60 runs, an hour or more
bin/eval-build-agent-tasks.sh --tasks video-formats  # try it with one task, 6 runs
bin/eval-build-agent-tasks.sh --report               # the results so far
```

### Measuring the search

What the search before the agent does not find, a small model rarely finds
after it. `bin/eval-explore-search.sh` measures that search alone, without a
model, Docker or `local-llm`, in about a minute:

```sh
bin/eval-explore-search.sh                # three projects, 100 questions each
bin/eval-explore-search.sh healthchecks   # only this one
EVAL_VERBOSE=1 bin/eval-explore-search.sh # the place of the file for each question
```

It asks the subjects of the last commits of three more projects, BookStack
(PHP), Healthchecks (Python) and Excalidraw (TypeScript), and counts how often
a file that the commit changed is the first hit, among the first three, and
among all 8, and how often the code shown holds a line that the commit
changed. Then it asks 12 questions in plain words about each project, the way
someone asks who has not seen the code, once with the words of the question
only and once with the extra words that a model proposed
(`eval/explore-search/extra-words.json`). The column `shown` counts the files
that those extra words add as well. These projects are for improving the search: change
`opencode/config/search/explore-search.ts`, measure here, and keep what helps. The three
projects of `eval/explore-projects` stay only for measuring.
`eval/explore-search/README.md` says how the questions are made and what makes
them easier than real ones.

For a question set of `bin/eval-explore.sh`, the same measurement shows how
many facts of the answers are in the code the search shows:

```sh
bun cli/scripts/measure-explore-search.ts eval/explore/project --questions eval/explore/questions.json --verbose
```

To ask questions about your own project, copy `eval/explore-template` out of
the repo, set `project` in its `set.json`, and name the folder in
`EVAL_EXPLORE_SET`. The first run finds no `questions.json`, so it proposes
questions from the project's code, with answers taken from the code: routes,
console commands, tables, parameters, Messenger routing, event subscribers,
voters, and one about code that does not exist. It needs
[Bun](https://bun.sh), and stops so you can read the list and add a few
questions of your own. The template's README explains each field.
`set.json` holds the settings of a set, each optional:

| Field | Default | What it does |
|---|---|---|
| `project` | `project` | The project the questions are about: an absolute path, or a path relative to the set folder. In WSL a Windows folder is under `/mnt/c/` |
| `repository` | none | Instead of `project`: `url` and `commit` of a public git repository, fetched once to `out/explore-projects/` |
| `exclude` | none | Folders and files left out of the copy that each run makes, as `tar --exclude` matches them, such as `./vendor` |
| `repeat` | `auto` | How often each question is asked: `auto`, until the result is clear, or a number. `EVAL_REPEAT` wins over it |
| `propose.perKind` | `auto` | The most proposed questions of each kind. `auto` proposes more for a project with more facts of that kind: the square root of their number, from 2 to 10, so 4 routes give 2 questions and 400 give 10 |
| `propose.kinds` | all | The kinds of questions to propose: `route`, `command`, `table`, `parameter`, `transport`, `subscriber`, `voter`, `missing` |

```sh
cp -R eval/explore-template ~/evals/my-project
EVAL_EXPLORE_SET=~/evals/my-project bin/eval-explore.sh   # proposes questions.json
EVAL_EXPLORE_SET=~/evals/my-project EVAL_ORACLE=1 bin/eval-explore.sh
EVAL_EXPLORE_SET=~/evals/my-project EVAL_RESULTS=out/my-project.tsv bin/eval-explore.sh
```

## Troubleshooting

**`nothing answers at http://127.0.0.1:<port>`**
Your model server is not running, or listens on another port. Start it, or set
`model.port` in the config file.

**`the tunnel to <host> did not reach the model server`**
Check each of these:
- `ssh -o BatchMode=yes -o IdentitiesOnly=yes -i <sshKey> <host> true; echo $?`
  tests the tunnel's key. Exit 1 with no output means the line is in place:
  the forced command ran. `Permission denied` means the line is missing.
  `BatchMode` stops a password prompt, and `IdentitiesOnly` keeps a key from
  `~/.ssh/config` from giving a false pass: the tunnel has no other key file,
  even when your own `ssh` logs in with another one.
- The line that `setup` showed is in `~/.ssh/authorized_keys` on the server,
  with the model's port.
- The model server runs on the server.
- The server's SSH daemon allows TCP forwarding (`AllowTcpForwarding`).
  Ubuntu does by default, Alpine does not.
- The tunnel's logs hold the exact SSH error. `up` prints the last lines when
  the model does not answer.

**`port <port> on this computer is already in use`**
Another program holds the port that the tunnel publishes, often a local
Ollama. Stop the program that holds the port on this computer. The same port
number is used on the server, so changing `model.port` also means that the
model server on the other machine must listen on the new port and that the
`permitopen` port in the `authorized_keys` line must change.

**`opencode container gets a reply from http://ollama:11434/v1` fails in `verify`**
The model answers on the host, but the relay container cannot reach it. On
Linux with rootless Docker, set
`DOCKERD_ROOTLESS_ROOTLESSKIT_DISABLE_HOST_LOOPBACK=false` in the environment
of the Docker daemon, restart the daemon, and run `up` again. See
[rootless Docker](#linux-with-rootless-docker). On another setup, check that
the model server runs and that the model name in the config exists on it.

**`the container cannot look up names on the internet` fails in `verify`**
Docker's own DNS server passes a lookup from the container's internal network
on to the internet. A lookup of a made-up name, such as `<data>.example.com`,
then carries data out, even though the container has no route. Docker Engine
does this before version 26.0 (CVE-2024-29018). Update Docker, then run
`verify` again.

**`up` cannot create the network `local-llm_models`, or `the container has no way out except the proxy` fails in `verify` with `Docker did not apply gateway mode isolated`**
The internal network of the OpenCode container gives the host no address,
with gateway mode `isolated` in `compose.yaml`. Docker Engine has this mode
from version 28.0: update Docker, also Docker Desktop. A network made by an
older version of this tool still has a gateway. `up` makes it again, but not
while an editor still runs OpenCode on it, and Compose then warns that the
network `config has changed but it is still used`. Close the editors and run
`up` again.

**`Host key verification failed` in the tunnel's logs**
The server's host key is not in `~/.ssh/known_hosts`. Run `ssh <host> true`
once and accept the key, then run `up`.

**`the model returns a tool call` fails in `verify`**
The model does not produce structured tool calls, so OpenCode cannot edit
files with it. Choose another model.

**`opencode's build agent creates a file` fails in `verify`**
OpenCode and the model do not manage a simple edit together. Run
`local-llm opencode`, ask it to create a file, and watch what it does. A model
that writes its tool calls as text needs another model; a failure after
raising `OPENCODE_VERSION` points at the new version.

**`syntax check reports a JSON error to the agent` fails in `verify`**
This check has the build agent write a JSON file with a syntax error. The
result of that write must hold the error that `json-lint` finds. JSON is
checked whatever the language of your project.
- *The result of the write held no syntax error*: OpenCode no longer runs the
  plugin in `opencode/config/plugins/` the way it was written, usually after a
  change of `OPENCODE_VERSION`. The agents still work, without the check. Go
  back to the previous version until the plugin is fixed.
- *The agent did not write broken.json with its syntax error*: the model wrote
  another file, or left out the error. Run `verify` again.

**`build agent gets the code that a search finds for the first message` fails in `verify`**
This check puts the file pump.py in a probe folder, starts OpenCode with a
question about it, and reads what OpenCode sends the model. No model is needed.
- *The agent got no code before the message*: OpenCode no longer runs
  `opencode/config/plugins/found-code.ts` the way it was written, usually after
  a change of `OPENCODE_VERSION`. The agents still work, and search the project
  themselves. Go back to the previous version until the plugin is fixed.

**`repeat guard refuses the third identical tool call in a row` fails in `verify`**
This check has the build agent run `ls` three times in a row. The third time
must end with the refusal of `opencode/config/plugins/repeat-guard.ts`.
- *The third ls ended with status completed*: OpenCode no longer runs the
  plugin the way it was written, usually after a change of
  `OPENCODE_VERSION`. The agents still work, without the guard. Go back to the
  previous version until the plugin is fixed.
- *The agent ran ls fewer than three times*: the model did not follow the
  prompt, so the guard was not tested. Run `verify` again.

**`write guard refuses to replace a file that is not empty` fails in `verify`**
This check puts the file existing.txt in a probe folder and has the build
agent overwrite it with the write tool. The write must end with the refusal of
`opencode/config/plugins/write-guard.ts`, and the file must stay as it was.
- *The write replaced existing.txt*: OpenCode no longer runs the plugin the
  way it was written, usually after a change of `OPENCODE_VERSION`. The agents
  still work, without the guard. Go back to the previous version until the
  plugin is fixed.
- *The agent did not write existing.txt with the write tool*: the model used
  another tool, or no tool. Run `verify` again.

**`build agent asks before ...` or `... agent refuses a command outside its list` fails in `verify`**
These checks have the build agent run a command that writes a file behind a
command it may run without asking: `ls && touch ...`, `ls $(touch ...)`,
`cat ... > ...`, `cat <(touch ...)`, `ls` and `touch ...` on two lines,
`GIT_EXTERNAL_DIFF="touch ..." git diff` and
`git -c core.fsmonitor="touch ..." status`. They also have `explore` and
`review` run `touch ...`, which is not on their list. OpenCode must refuse
each one.
- *OpenCode ran it without asking*: OpenCode no longer reads the `shell` rules
  in `opencode/config/agents/` the way they were written, usually after a
  change of `OPENCODE_VERSION`. Go back to the previous version until the rules
  are fixed.
- *The agent did not run it as given*: the model changed or skipped the
  command, so the rules were not tested. Run `verify` again.

**`build agent may not write ...` fails in `verify`**
These checks have the build agent write `opencode.json`,
`.opencode/agents/build.md`, `.idea/workspace.xml`, `.nvim.lua`,
`.claude/settings.json`, `project.code-workspace`, `lefthook.yml`,
`node_modules/prettier/index.js`,
`.GIT/hooks/pre-commit` and `GIT~1/hooks/pre-commit` in a project, and
`docs/hooks/pre-commit` in a project where `docs` is a symbolic link to
`.git`, and `../outside.txt` from a project folder. OpenCode must refuse each
one, with a message that starts with `Permission denied`.
- *OpenCode wrote it*: OpenCode no longer runs the plugin
  `opencode/config/plugins/protect-files.ts` the way it was written, and for
  the first eight files it no longer reads the `edit` rules in
  `opencode/config/agents/build.md` either, usually after a change of
  `OPENCODE_VERSION`. Go back to the previous version until they are fixed.
- *The agent did not write it as asked*: the model wrote another file or none,
  so the rules were not tested. Run `verify` again.

**`... may not start the general subagent` fails in `verify`**
These checks have `build` and `plan` start OpenCode's `general` subagent.
OpenCode must refuse it, with a message that starts with `Permission denied`.
- *OpenCode made the call*: OpenCode no longer reads the `subagent` rules in
  `opencode/config/agents/` the way they were written, usually after a change
  of `OPENCODE_VERSION`. Go back to the previous version until the rules are
  fixed.
- *The agent did not make the call as asked*: the model called another tool
  or none, so the rules were not tested. Run `verify` again.

**`... agent gets only the tools it may use` fails in `verify`**
These checks read which tools OpenCode offers the model for each agent, and
compare them with a fixed list. They do not use the model.
- *OpenCode also offers ...*: OpenCode has a tool that no rule in
  `opencode/config/agents/` denies, usually a new one after a change of
  `OPENCODE_VERSION`. Go back to the previous version until a rule denies it.
- *Could not read the tools*: OpenCode did not start, or made no request. Run
  `local-llm opencode` to see why.

**`Ollama refuses a cloud model for opencode` fails in `verify`**
Ollama passed a request for a model whose name ends in `:cloud` on to
ollama.com. Turn off its cloud as described under
[Requirements](#requirements):
- *The Ollama app on Windows*: add `OLLAMA_NO_CLOUD` with the value `1` to
  the environment variables of your account, then quit Ollama in the tray and
  start it again.
- *The Ollama app on macOS*: run `launchctl setenv OLLAMA_NO_CLOUD 1`, then
  quit Ollama and start it again.
- *Ollama as a service on Linux*: run `sudo systemctl edit ollama`, add
  `Environment="OLLAMA_NO_CLOUD=1"` under `[Service]`, then run
  `sudo systemctl restart ollama`.
- *Ollama in a container*: see [Ollama in a container](#ollama-in-a-container).

When it still fails, update Ollama: an older version does not know this
setting.

**`the opencode container has no capabilities, ...` fails in `verify`**
The detail names what the container still has. The `opencode` service in
`compose.yaml` takes it away, but the container runtime did not apply it. With
rootless Docker, the process and memory limits work only on cgroup v2 with
systemd: see Docker's documentation on rootless mode.

**`require-harness: OpenCode does not start`, or `the opencode container has OpenCode's config, ...` fails in `verify`**
Docker cannot see the files that the CLI wrote to its data folder, and
mounted empty folders instead. On Windows, an app installed from a package,
such as the Claude desktop app, gives the programs it starts its own copy of
`%APPDATA%` and `%LOCALAPPDATA%`, which Docker does not see. Run `local-llm`
from your own terminal or editor, and run `setup` there: the config that such
an app wrote stays in its copy. Docker leaves the empty folders it made in the
real `%LOCALAPPDATA%\local-llm`, also with the names of files such as
`nginx.conf`. When the CLI then fails with `EISDIR`, remove those empty
folders.

**The first start takes minutes and the editor shows nothing**
The first start builds the images. Run `local-llm setup` first.

**`local-llm acp: dropped a message to the editor` in the editor's log**
The filter on your computer stopped a line from the agent's side. The session
goes on without it. The rest of the log line says why:
- *not a JSON object*: something in the container printed a line that is not
  an ACP message, such as a stray print from a plugin.
- *method "..." is not allowed*: the agent tried something that the harness
  does not allow on your computer, such as writing a file or running a
  command through the editor.
- *method of JSON type ... is not allowed*: the message named its method with
  something other than text, which no ACP agent does.
- *terminal update "..." is not allowed*: the agent sent terminal output for
  the editor to show, which could act on your computer through an escape
  sequence.
- *response to no open editor request*: an answer to a request the editor did
  not send, or a second answer to one.
- *initialize response without a result object*: a broken answer to the
  editor's handshake; the editor still waits for the real one.
- *response without a result or an error with an integer code and a
  message*: a broken answer; the editor still waits for the real one.
- *the filter failed on it*: the line could not be read, for example JSON
  nested too deep or a line too long to hold in memory.

**`local-llm acp: dropped a message from the editor` in the editor's log**
A line from the editor was too long to hold in memory, so the agent did not
get it.

**`local-llm acp: passed on a message from the editor unfiltered` in the editor's log**
The filter failed on a line from the editor, for example JSON nested too
deep. The editor is trusted, so the line went to the agent unchanged.

## Security

- The OpenCode container can read and write everything in the projects
  folder, and nothing else on your computer. The tool refuses a projects
  folder that holds your home folder, `~/.ssh` and the like, or its own files.
- The agent's commands run as you, without any Linux capability, and a
  setuid program such as `su` cannot give them more rights. Outside the
  projects folder they can only write to folders in memory, such as `/tmp`
  and the home folder, which are empty at each start. A limit of 1024
  processes stops a command that starts processes without end. A limit of
  8 GB of memory, and of 1 GB for `/tmp` and for the home folder, stops one
  that fills the memory, which the model server and your computer also need:
  the kernel stops the command, which then ends with exit code 137, or the
  write fails because the folder is full. There is no CPU limit: rootless Docker
  gives a container no CPU controller by default, and would not start it.
- git in the container reads only the system config of the image, not
  `~/.gitconfig` or `~/.config/git/config`. `build` runs `git status` and
  `git diff` without asking, and a `~/.gitconfig` written by a command you
  approved could otherwise name a program in `core.fsmonitor` or
  `diff.external` that those commands start. It also ignores
  `core.fsmonitor` and `core.hooksPath` in a project's `.git/config`, which
  such a command can change as well: `git status` starts no fsmonitor program,
  and `git commit` in the container runs no hook, also not the project's own.
- A command in the container cannot change the hooks in `.git/hooks` or the
  `.git/config` of a repository, which git on your computer runs and reads.
  At each start the CLI looks for the repositories in the projects folder and
  mounts both read-only over it. Git on your computer can still change them,
  also while the agent runs; `git config` in the container fails with
  "Device or resource busy". Not covered: a repository made during the
  session, a repository inside another repository or in `node_modules` or
  `vendor`, the hooks of a submodule under `.git/modules`, and a command that
  renames the `.git` folder and makes a new one. There a `.git/config` can
  still name a program that git starts, in the container and on your
  computer, such as in `diff.external`: look at it after a command you
  approved.
- The container has no route to the internet. It is on an internal network
  and reaches the model only through the proxy, an nginx container that passes
  on `/v1/chat/completions` and `/v1/models` and answers 403 to the rest.
  Ollama itself can reach the internet: `/api/pull` fetches from any host in a
  model name, the way `hf.co/...` works, and `/api/push` uploads to one.
  Without the proxy, an agent could send code out that way. Through
  `/v1/chat/completions` itself, Ollama with its cloud on sends a request for
  a `:cloud` model to ollama.com, and `llama-server` with a multimodal
  projector fetches an image URL: see [Requirements](#requirements).
- The proxy reaches your model server through a relay container, which
  passes a unix socket on to the model's port. On Linux with rootful Docker
  the relay uses the host's network, to reach a model on `127.0.0.1`. The tool
  does not know how your model server is bound. It can stay on `127.0.0.1`:
  do not bind it to another interface. The relay has no Linux capability, the
  tunnel only the one to read its key, and both have a read-only root and
  cannot gain rights. The same holds for the proxy, the only program the agent
  can send any bytes to: its nginx runs as the image's user `nginx` instead of
  root, without capabilities, and writes only to folders in memory. The host has no address on the
  network of the OpenCode container (gateway mode `isolated`), so no server
  on the host answers the container there, also not one bound to `0.0.0.0`;
  `verify` checks that the network has no gateway.
- Editors reach OpenCode through `opencode/acp-path-bridge.ts`, on every OS.
  It removes the editor's file and terminal capabilities from the ACP
  handshake. With them, OpenCode would have the editor read and write files
  and run commands on your computer, outside the container. It also empties
  the list of MCP servers that an editor such as Zed passes on from its own
  settings: OpenCode would start such a server in the container without
  asking, and each one adds its tools to every request to the model.
- `local-llm acp` filters the ACP messages on your computer as well, because
  any process in the container can write to the container's output, past the
  bridge. From the agent to the editor it passes only `session/update`,
  `session/request_permission` and the answers to the editor's own requests,
  one answer per request. It drops every other message, such as a file write
  or a terminal command. `_meta` data and terminal updates from the agent
  never reach the editor: the editor shows terminal output in a terminal on
  your computer, where an escape sequence can act, for example on the
  clipboard. It also removes the file and terminal capabilities and the
  extensions (`_meta`) from the editor's handshake, and the login methods from
  the agent's answer to it: a login method can have the editor run a command
  on your computer. In a permission request and a tool call, it writes out
  each character that shows nothing or turns text around, such as a
  zero-width space as `\u{200B}`. In the title, which for a command is the
  command itself, it also writes out line breaks and tabs and shortens a
  long run of spaces to `[40 spaces]`: otherwise a second command could hide
  after the first, out of view in the dialog.
- The tunnel container reads one SSH key, with `~/.ssh/known_hosts` and
  `~/.ssh/config`, each read-only. The rest of `~/.ssh` stays out of it. The
  key that `setup` creates may only open a connection to the model's port on
  the server. It can still listen on the server's own loopback with a remote
  forward (`-R`): `authorized_keys` has no clean way to block that, and the
  risk is small.
- The `build` agent may not write the files in a project that change its own
  rules or start a program on your computer: see
  [the harness](#the-harness).
- The agent can still write plain files that git on your computer reads as a
  bare repository, a repository without a work tree: a folder with `HEAD`,
  `config`, `objects` and `refs`, under any name. When you, your shell prompt
  or your editor run git in that folder, git reads its `config`, which can
  name a program, such as in `core.fsmonitor`, and starts it on your computer.
  `git config --global safe.bareRepository explicit` stops this: git then uses
  a bare repository only when you name it with `--git-dir` or `GIT_DIR`. Git
  3.0 makes this the default.
- **A repository from someone else.** OpenCode in the container ignores its
  `.opencode/` folder, `opencode.json` and `AGENTS.md`, but an OpenCode on your
  computer reads them, and they can change the agent's rules there. Git hooks
  (`core.hooksPath`, `.husky/`),
  `.pre-commit-config.yaml` and similar files run files of the project on your
  computer, outside the container. Its files can hold instructions in
  characters that no editor shows, which the model still reads: the plugin
  only stops the agent from writing them. Review a foreign repository before
  you open it with the agent.
- **Updates.** Each base image is pinned by its digest, so every user builds
  on the same image, whatever its tag points at later. Docker keeps the first
  build of each image. The tunnel's SSH client gets security fixes only from a
  release that changes `ALPINE_IMAGE_TAG`, and the OpenCode image's packages,
  such as git and PHP, only from one that changes `NODE_IMAGE_TAG`.
  `NODE_IMAGE_TAG` stays a `-trixie` tag, for PHP 8.4. Update the executable
  to get them: `setup`, `up` and `verify` say when there is a newer one, see
  [Configuration](#configuration). OpenCode and TypeScript come from npm, with
  internet during the build. npm takes only versions of them, and of what they
  depend on, that are at least 7 days old, so a bad release is likely removed
  before your build fetches it. TypeScript installs without running scripts.

## Moving from the old scripts

Earlier versions of this repo ran Ollama in a container and started
everything with scripts in `bin/`. Now:

1. Stop the old containers: `docker compose -p local-llm down`, run from the
   old checkout, without `-v`. Otherwise the old Ollama container keeps
   `127.0.0.1:11434`, and `setup` talks to it without noticing.
2. Install Ollama yourself, from ollama.com.
3. Pull the models again, or copy them over from the Docker volume
   `local-llm_ollama-models`.
4. Download the executable and run `local-llm setup`.
5. In Zed, replace the old `agent_servers` entry with the one `setup` shows.

Only the Zed settings you merged from the old setup use an `autocomplete`
model for edit predictions. This tool no longer creates it. Create it once by
hand: write a Modelfile with

```
FROM qwen2.5-coder:1.5b-base
PARAMETER num_ctx 4096
```

and run `ollama create autocomplete -f Modelfile`.

## Repository layout and development

| Path | Purpose |
|---|---|
| `cli/` | The TypeScript program: `src/` for the commands, `test/` for the tests, `scripts/` for the build |
| `compose.yaml` | The `relay`, `ollama-proxy`, `tunnel` and `opencode` services |
| `compose.agent.yaml` | Adds the SSH agent to `tunnel` |
| `compose.ssh-config.yaml` | Adds `~/.ssh/config` to `tunnel`, when it exists |
| `opencode/` | OpenCode image, config template, the syntax checks (`php-lint`, `ts-lint`, `py-lint`, `json-lint`, `yaml-lint`, `sh-lint`) and the ACP path bridge |
| `opencode/config/agents/` | OpenCode agents: `build`, `plan`, `review`, `explore` |
| `opencode/config/plugins/` | OpenCode plugins: a syntax check after each edit, the protected files in any letter case, no hidden characters, no endless repeats, no whole-file overwrites, and the found code before the first message |
| `opencode/config/search/` | The search for the code that a question is about, used by the plugin `found-code.ts` and by `local-llm mcp` |
| `relay/` | The relay image |
| `tunnel/` | The SSH tunnel image |
| `ollama-proxy/` | The nginx config of the proxy between OpenCode and the model |
| `eval/` | The tasks for `bin/eval.sh`, each a prompt, a small project, a check and a correct solution, and settings to compare |
| `bin/local-llm` | Run the CLI from source, with the container files of the checkout |
| `bin/eval.sh` | Run the build agent on fixed tasks, to compare models and settings |
| `bin/check.sh` | Run the checks of CI on your own computer, in Docker |
| `eval/explore/` | The questions for `bin/eval-explore.sh` and the Symfony project they are about |
| `eval/explore/decoys/` | Files that look like an answer to a question but are not, added to the project by `EVAL_SIZE=m` and `l` |
| `eval/explore-projects/` | Questions about three existing open-source projects, only for measuring |
| `eval/explore-search/` | Three more open-source projects, to improve the search before the explore agent with |
| `eval/claude-code/` | Questions about several files at once, for `bin/eval-claude-code.sh` and `bin/eval-build-agent.sh` |
| `eval/build-agent/` | How `bin/eval-build-agent.sh` and `bin/eval-build-agent-tasks.sh` measure, when the found code helps enough, and the tasks |
| `eval/explore-template/` | A start for a question set about your own project |
| `cli/scripts/grow-explore-project.ts` | Make a copy of the project of `bin/eval-explore.sh` larger, for `EVAL_SIZE` |
| `cli/scripts/measure-explore-search.ts` | Measure, without a model, how often the search before the explore agent finds the files of an answer |
| `cli/scripts/propose-explore-questions.ts` | Propose questions for `bin/eval-explore.sh` from the code of a Symfony project |
| `bin/eval-explore.sh` | Ask `local-llm mcp` fixed questions, to measure its answers and their time |
| `bin/eval-explore-all.sh` | Run `bin/eval-explore.sh` for the shop and the three existing projects |
| `bin/eval-explore-search.sh` | Measure the search before the explore agent on three more projects, without a model |
| `bin/eval-claude-code.sh` | Measure whether `explore_code` helps Claude Code, with your Claude subscription |
| `cli/scripts/measure-claude-code.ts` | The measurement that `bin/eval-claude-code.sh` starts |
| `bin/eval-build-agent.sh` | Measure whether the plugin `found-code.ts` helps the `build` agent, with your local model |
| `cli/scripts/measure-build-agent.ts` | The measurement that `bin/eval-build-agent.sh` starts |
| `bin/eval-build-agent-tasks.sh` | Measure whether the found code helps the `build` agent change code, with your local model |
| `cli/scripts/measure-build-agent-tasks.ts` | The measurement that `bin/eval-build-agent-tasks.sh` starts |
| `cli/scripts/project-questions.ts` | What these two measurements share |
| `docs/superpowers/` | Design notes and plans |
| `.github/` | The CI and release workflows, and Dependabot for the actions they use |

The executable carries the files the containers need, and writes them to a
folder per version in your data folder on every run.

### Run from source

To follow `main` instead of the releases, link `bin/local-llm` into a folder
on your `PATH`, once, from the root of the repo. It needs
[Bun](https://bun.sh) and works on Linux, macOS and WSL:

```sh
ln -s "$PWD/bin/local-llm" ~/.local/bin/local-llm
local-llm setup
```

It embeds the container files at each start, so after a `git pull` the next
command uses the new agents, plugins and images. `local-llm update` does the
pull and then runs `up`.

To keep everything in one folder, clone into a folder in it and name that
folder at the first `setup`:

```sh
mkdir -p ~/local-llm-home && cd ~/local-llm-home
git clone https://github.com/Overste/Local-LLM repo
ln -s "$PWD/repo/bin/local-llm" ~/.local/bin/local-llm
LOCAL_LLM_HOME="$PWD" local-llm setup
```

After that, `bin/local-llm` finds `config/local-llm/config.json` next to the
checkout and needs no `LOCAL_LLM_HOME`.

### Development

Development needs Bun:

```sh
cd cli
bun install
bun run test        # the unit tests
bun run typecheck
bun run start <command>   # run a command from source
bun run build       # build the executable
```

Before each release, check for newer versions of OpenCode, nginx, the Alpine
point release and the Node `-trixie-slim` image, and raise the constants in
`cli/src/constants.ts`. Write the text of the release page in
`docs/releases/<tag>.md`, such as `docs/releases/v0.3.0.md`: the release
workflow puts it on the page when you push the tag, and stops without it.

CI also checks the shell scripts with shellcheck and the workflows: actionlint
for mistakes, zizmor for security problems, both without network.

`bin/check.sh` runs the checks of CI on your own computer, each in a Docker
container, so it needs only Docker and git. It works on Linux, macOS and WSL:

```sh
bin/check.sh                    # typecheck, test, build, shellcheck, workflows
bin/check.sh test shellcheck    # only these checks
```

It checks a copy of your files in `out/check/`, with the changes you have not
committed, runs every check also after one fails, and ends with a list of what
passed and failed. The tests run on Linux only; CI also runs them on macOS and
Windows. The end-to-end job of CI is not in it, because that job starts the
harness with its own config and would replace yours: `local-llm verify` checks
your own setup. CI runs the shellcheck and workflows checks with this script
too, so both use the same images. Dependabot does not update those images,
nor the Ollama version of the end-to-end job: raise those by hand in
`bin/check.sh` and `.github/workflows/ci.yml`.
