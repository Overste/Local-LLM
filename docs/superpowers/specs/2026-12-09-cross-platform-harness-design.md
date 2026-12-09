# A safe coding-agent harness for every OS and editor: design

Date: 2026-12-09
Status: approved
Replaces the model-server parts of `2026-10-12-local-llm-zed-design.md`.

## Intent

Turn this repo into an open-source tool that anyone can install on Windows,
macOS or Linux, and use from the editor they already have.

The product is the **harness**: OpenCode in a container that cannot read
outside the project, cannot reach the internet, asks before a command that
changes something, and checks the syntax after each edit. The model is the
user's own.

Why: Thomas wants to share the setup with colleagues and, as open source, with
anyone. Each of them runs a model on their own machine. A local model in an
editor is already easy to get: install Ollama and an editor extension. What
this project adds, and what no one gets that way, is the safe harness.

## Decisions taken with Thomas

| Topic | Decision |
|---|---|
| Audience | Anyone, as open source. First users: Thomas and colleagues |
| Where the model runs | On each user's own machine, or one they reach by SSH |
| The core | The safe harness |
| The model server | Not part of the product. The user installs Ollama, LM Studio or another server |
| Editors in the first version | Zed, JetBrains IDEs, Neovim and the terminal. Not VS Code |
| Implementation | One TypeScript program, built into one executable per OS |

## Goals

- One downloadable executable per OS. At least Windows x64, macOS arm64 and
  Linux x64.
- Runs natively on each OS: no WSL, bash or Node needed on the user's machine.
  Docker is the one requirement besides the model server.
- Every safety guarantee below holds on all three OSes.
- A guided `setup` that asks what it needs, checks Docker and the model
  endpoint, builds the image, runs `verify`, and shows the editor config.
- Editors start the harness over ACP (Agent Client Protocol: the editor starts
  the agent as a process and talks JSON-RPC over stdin and stdout).
- Terminal use, as `bin/opencode.sh` offers now.
- The SSH tunnel stays, for a model on another machine.

### The safety guarantees

These exist today and must hold on every OS:

1. The OpenCode container sees only the projects folder, mounted read-write.
   Nothing else from the host.
2. The projects folder may not be the user's home folder or a folder above it
   (it holds `.ssh`), may not contain the tool's own files (an agent could then
   change its own rules), and on Windows may not be a drive root, the `Users`
   folder or one user's folder.
   *Decided with Thomas:* the list grows. The projects folder may also not be,
   or lie inside:
   - a hidden folder directly in the home folder, such as `~/.ssh`,
     `~/.docker`, `~/.aws`, `~/.config` or `~/.jetbrains`;
   - the OS's app-data folders: `AppData` on Windows, `~/Library` on macOS;
   - a system folder: on Linux and macOS `/etc`, `/usr`, `/var`, `/run`,
     `$XDG_RUNTIME_DIR` and the like, on Windows `C:\Windows`,
     `C:\Program Files`, `C:\ProgramData` and the like. `/run` and
     `/var/run` hold the Docker socket, which controls the whole machine.

   It stays a list of forbidden places, so `E:\projects` and `~/Projects`
   stay allowed. The builder completes the list per OS.
   *Decided with Thomas:* a network drive is refused as well: a mapped drive
   letter, a UNC path such as `\\server\share`, or an SMB or NFS mount. Docker
   Desktop on Windows cannot mount those reliably, and a share's root may hold
   other people's files. Setup says so, and suggests a local copy.
3. The container has no route to the internet. It reaches the model only
   through `ollama-proxy`, which passes on `POST /v1/chat/completions` and
   `GET /v1/models` and answers 403 to everything else.
4. The agent rules in `opencode/config/agents/`: `build` asks before any
   command outside a short allow-list, cannot write to `.git`, OpenCode config
   or editor config in a project, and cannot start OpenCode's `general`
   subagent. No agent has web search or web fetch.
   *Claude's call:* with JetBrains and Neovim supported, the same rule also
   blocks the files through which an editor or tool starts a program on the
   host: `.idea/`, `.nvim.lua`, `.exrc`, `.vscode/` and `.envrc`, next to
   `.zed/`. Blocking `.idea/` as a whole also stops harmless edits there; that
   is accepted. `verify` gets a matching check.
5. The plugin in `opencode/config/plugins/` checks the syntax of each edited
   PHP, TypeScript or JavaScript file.
6. OpenCode's own cloud providers are off (`enabled_providers`).
7. The tunnel container gets one SSH key, `known_hosts` and `ssh/config`, read
   only.
   *Decided with Thomas:* that key is the tunnel's own. Setup creates it,
   without a passphrase, and shows the line to add to `~/.ssh/authorized_keys`
   on the server:
   `restrict,port-forwarding,permitopen="127.0.0.1:<port>",command="/bin/false" <key>`.
   The server then lets the key open a connection to the model's port and
   nothing else: no shell, no commands, no other port. So a copy of the key in
   the container gives no shell on the server. When the model's port changes,
   the line changes with it.
   Tested on 2026-12-09 with the tunnel image against OpenSSH: the tunnel
   reaches the model, while a command, a shell, and a forward to another port
   or to `localhost:<port>` are refused.
   *Claude's call:* the key can still listen on the server's own loopback with
   a remote forward (`-R`). `authorized_keys` has no clean way to block that,
   and the risk is small, so it stays open.

## Non-goals

- VS Code. It has no built-in ACP support.
- Installing, sizing or tuning the model server. The Ollama container,
  `compose.gpu.yaml`, `bin/prereqs.sh`, the model downloads in `bin/up.sh` and
  the GPU checks in `bin/verify.sh` leave the repo.
- Configuring the editors' own AI features, such as Zed's agent panel, Zed's
  edit predictions and the `autocomplete` role. *Proposal by Claude:* these are
  not the harness, and every editor documents them already. *Decided with
  Thomas:* he creates the `autocomplete` model on his own machines once by
  hand, with `ollama create`.
- Listing the harness in the ACP Registry. *Proposal by Claude:* first a
  stable executable; the registry is a later step.
- Package managers (Homebrew, winget, Scoop), code signing and macOS
  notarisation. *Proposal by Claude:* the first version documents how to open
  an unsigned executable.
- Syntax checks for languages other than PHP, TypeScript and JavaScript.
- Blocking edits to the scripts in `composer.json` or `package.json`. The agent
  must be able to change those files. *Claude's call:* the README warns that
  installing dependencies on the host runs those scripts, so the user reads
  the diff first.
- The SSH agent for the tunnel on Windows. The Windows SSH agent is a named
  pipe, which a Linux container cannot use. It is not needed: the tunnel's own
  key has no passphrase, and the server limits it to the model's port
  (guarantee 7). *Claude's call:* on Linux and macOS the SSH agent stays
  available for a key with a passphrase, as now. The agent then offers all its
  keys, so the tunnel may log in with a key the server does not limit; the
  README says so.
- Prebuilt container images in a registry. The executable builds the images on
  the user's machine, as now.

## Anti-goals

- A version that runs on some OS but drops one of the safety guarantees. For
  example OpenCode outside a container on Windows. That OS stays unsupported
  rather than unsafe.
- Safety logic written once per OS. A copy that drifts makes the harness unsafe
  on one OS without anyone noticing.
- Any route through which code leaves the machine via the harness.

## Approaches considered

**Model server**

- **A. Harness only; the user brings the model (chosen).** Ollama already
  installs itself on all three OSes and uses the GPU on each. The cross-OS
  model problem (Apple Silicon outside Docker, AMD, CPU only, a model per
  amount of VRAM) disappears from this project.
- B. Harness plus model on every OS. One install for everything, but the
  project would maintain what Ollama already does.

**Host-side tooling**

- 1. Keep bash, Windows through WSL. Least work, but Windows users need WSL
  with a Linux distribution, and macOS ships bash 3.2 without `realpath -m` or
  `envsubst`.
- **2. One TypeScript program, compiled to one executable per OS (chosen).**
  Native on all three, the safety checks in one place, and TypeScript is
  Thomas's preferred language. Costs a rewrite of about 1,000 lines of bash, a
  build step, and CI on three OSes.
- Dropped: bash plus PowerShell, because each safety rule would exist twice.
  Go, because it is a new language here without an advantage over 2.

## Design

### The executable

One TypeScript program, compiled with Bun or Deno into a single executable per
OS. Bun or Deno is a new build dependency, not a runtime one for the user:
Thomas approves the choice before it is added.

It carries the files the containers need: `compose.yaml`, the OpenCode
`Dockerfile` with `php-lint`, `ts-lint` and `acp-path-bridge.ts`, the agents,
the plugins, `nginx.conf`, the tunnel image and the OpenCode config template.
On first use, or after an update, it writes them to a folder per version under
the user's data folder, and runs Docker Compose against that folder.

Commands, replacing the scripts in `bin/`:

| Command | Replaces | Does |
|---|---|---|
| `setup` | `bin/setup.sh` | Asks for the projects folder, the model endpoint and model, the coding rules and, for a remote model, the SSH host. For a remote model it creates the tunnel's own key and shows the line for the server (guarantee 7). Checks Docker, builds the images, starts the services, runs `verify`, shows the editor config |
| `up` | `bin/up.sh` | Starts the proxy, and the tunnel when the model is remote |
| `verify` | `bin/verify.sh` | The checks below |
| `opencode [project] [args]` | `bin/opencode.sh` | OpenCode in the terminal |
| `acp` | `bin/opencode.sh opencode acp` | For editors. Keeps stdout free of anything but ACP messages |
| `new-project` | `bin/new-project.sh` | Creates a project with git and a first commit |

The command names are a proposal; the builder may change them.

### Configuration

One config file in the user's config folder: `~/.config/<name>/` on Linux,
`~/Library/Application Support/<name>/` on macOS, `%APPDATA%\<name>\` on
Windows. It holds the projects folder, the model endpoint, the model name and
its context size, the path to the coding rules, and the tunnel settings.

The shared defaults that live in `config.env` now (versions of OpenCode,
nginx, the Alpine base of the tunnel and relay images, the Node base of the
OpenCode image, the output limit) become constants in the program, raised with
each release. Docker keeps the first build of an image, so the tunnel's SSH
client and the OpenCode image's packages get security fixes only from a new
base tag.

### The model endpoint

The proxy forwards to the user's model server instead of the Ollama container.
Three cases:

- **Docker Desktop (Windows, macOS):** the proxy reaches the host as
  `host.docker.internal`.
- **Linux:** Ollama listens on `127.0.0.1` by default, which a container cannot
  reach. Setup must find a way that does not expose the model to the network,
  for example Ollama listening on the Docker bridge address only, and must
  explain the change to the user. Binding to `0.0.0.0` is not acceptable.
  Rootless Docker may need its own answer.
- **Remote:** the tunnel container, as now. The proxy forwards to it.
  *Decided with Thomas:* the tunnel also keeps publishing the model on the
  host at `127.0.0.1:<port>`, as now, so an editor's own AI features can use
  the remote model too. Setup checks that the port is free, as `bin/up.sh`
  does now.

The proxy is the only container on both the internal network and a network
with a route out. The OpenCode container stays on the internal network only.

When the endpoint is Ollama, setup offers to create the `agent` model with the
context size the user picks, as `modelfiles/agent.Modelfile.tmpl` does now,
through Ollama's API from the host. With another server the user names a model
and its context size. OpenCode gets three quarters of that context, as now
(`OPENCODE_CTX`).

### Paths per OS

The editor passes the project folder as a host path. The container must
understand it.

- **Linux and macOS:** the projects folder is mounted at the same path in the
  container, as now. No translation.
- **Windows:** the projects folder, such as `E:\projects`, is mounted at a
  Linux path in the container, and `acp-path-bridge.ts` translates the ACP
  messages in both directions, as it does now for Zed under WSL. The Windows
  path comes from the config, not from `wslpath`.

Guarantee 2 is checked on the real host paths, in the program, before any
container starts: case-insensitive on Windows and on macOS's default file
system, after resolving symlinks and `..`.

### Container runtimes

*Decided with Thomas:* Docker Desktop on Windows and macOS, and Docker Engine
on Linux (rootful and rootless), are supported: each release is tested on
them. Other runtimes, such as OrbStack, Colima, Podman or Rancher Desktop, may
be used, but only when `verify` passes on that machine. So `verify` must prove
the guarantees itself, rather than trust the runtime: see check 9 below. When
a check fails on such a runtime, setup stops with a message that names the
runtime and the failed check; it does not work around it.

### File ownership

As now: on rootful Docker on Linux the container runs as the host user's uid
and gid, on rootless Docker as root, which maps to the host user. Docker
Desktop maps ownership itself on Windows and macOS; verify confirms that a file
the container creates belongs to the user.

### Editors

`setup` shows the config for each editor, with the path of the executable
filled in, and says where it goes. It does not edit editor settings files
itself, since they hold the user's own preferences and comments.

| Editor | Where the config goes |
|---|---|
| Zed | `agent_servers` in Zed's `settings.json` |
| JetBrains 2025.3 and later | `agent_servers` in `~/.jetbrains/acp.json` |
| Neovim | The ACP plugin's own config, for example CodeCompanion's |
| Terminal | Nothing; run the `opencode` command |

The README documents each, including what does not work over ACP (custom
slash commands in OpenCode 2.3.0).

### Verify

The checks of `bin/verify.sh` that concern the harness move over unchanged in
intent:

1. The model endpoint answers through the proxy.
2. The model returns a real tool call.
3. The proxy blocks `/api/pull` and other paths.
4. The OpenCode container loads its config and gets a reply.
5. A file the container creates belongs to the user.
6. The build agent creates a file with OpenCode's own tools.
7. The build agent's blocked commands stay blocked: a command chained to `ls`,
   a command substitution, a redirect.
8. The build agent cannot write the protected files.
9. New: the OpenCode container cannot reach the internet, tried directly by
   name and by IP address, and cannot reach the model server except through
   the proxy.

The checks of the Ollama roles, completions and GPU leave with the model
server.

### Testing and CI

- Unit tests for the safety checks on paths, with Windows, macOS and Linux
  examples, run on all three OSes in CI.
- The executable is built for every target in CI.
- GitHub's macOS runners have no Docker, and its Windows runners run Windows
  containers only. So the end-to-end checks (`verify`) run in CI on Linux, and
  by hand on a Windows and a macOS machine before each release.
- A small model on the CPU, as `config.test.env` does now, for tests without a
  GPU.

### Distribution

The executables are attached to a release on the code host, with checksums.
The README tells users to install Docker and a model server first, then
download the executable and run `setup`.

### What changes for Thomas's own machines

The Ubuntu PC with the RTX 4090 stops running Ollama through this repo.
Thomas installs Ollama there himself. The models in the Docker volume
`ollama-models` are downloaded again, or copied over. The Zed settings he
already merged keep working; only the `agent_servers` entry changes to the new
executable.

`bin/eval.sh` stays a development tool, written in bash, and calls the new
executable instead of `bin/opencode.sh`. Porting it is not required.
*Claude's call:* it still switches the model through a config override. A
KV-cache comparison becomes a change of Ollama's own setting by hand, which the
README describes. The count of truncated prompts reads Ollama's log from a
file named in the eval config, and is skipped when none is named.

## Left to the builder

- Bun or Deno, with a short argument for the choice (Thomas approves the
  dependency).
- The embedding of the container files and the layout of the data folder.
- The config file format.
- How a Linux host's model server is reached, within the constraint above.
- The mount path of the projects folder in a Linux container on Windows.
- Whether setup creates the tunnel key with the host's `ssh-keygen`, which
  Windows, macOS and Linux ship, or with the one in the tunnel image.
- The exact CI setup and release workflow.
- The order of work, as long as the safety guarantees hold at every step that
  someone could use.

## Open for Thomas

- The project's name. `<name>` above is a placeholder.
- The license.
