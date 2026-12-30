# check=skip=InvalidDefaultArgInFrom
# NODE_IMAGE_TAG has no default here: the CLI sets it, in one place, and
# compose.yaml passes it on. The check skipped above asks for a default.
# NODE_IMAGE_TAG must stay a -trixie tag: Trixie has PHP 8.4, which also parses
# code for 8.2 and 8.3 (php-lint). Bookworm stops at 8.2 and would reject valid
# 8.3 syntax. Docker keeps the layer of "apt-get install" until the tag changes.
ARG NODE_IMAGE_TAG
FROM node:${NODE_IMAGE_TAG}

ARG OPENCODE_VERSION

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        git \
        curl \
        ripgrep \
        fd-find \
        php-cli \
        php-intl \
        php-mbstring \
        php-sqlite3 \
        php-xml \
        rsync \
        python3 \
        python3-yaml \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# The runtimes of the languages in the config, such as golang-go for Go, so the
# agent can run and test that code. The CLI passes only package names from its
# own list (cli/src/language-packs.ts). A separate layer: the one above stays
# cached when the languages change.
ARG EXTRA_PACKAGES=""
RUN if [ -n "$EXTRA_PACKAGES" ]; then \
        apt-get update \
        && apt-get install -y --no-install-recommends $EXTRA_PACKAGES \
        && rm -rf /var/lib/apt/lists/*; \
    fi

# Docker Desktop on Windows shows each file of the projects folder as owned by root, while the
# container runs as another user (see containerUser in cli/src/docker.ts). git refuses such a
# repository for its "dubious ownership", so the agents could not run git status or git diff.
# That check guards against a repository of another user on a shared machine. The container has
# one user and sees only the projects folder, so it trusts every repository, as git on Linux
# already does there: the ids match.
RUN git config --system --add safe.directory '*'

# The build has internet, and npm fetches what a package depends on anew at each
# build. npm_config_before takes only versions that are at least 7 days old, so
# a bad release is likely found and removed before it gets here. It is an
# environment variable, so that it also holds for the npm that OpenCode's
# install script starts when the first binary does not run.
RUN npm_config_before="$(date -u -d '7 days ago' +%Y-%m-%dT%H:%M:%SZ)" \
    npm install -g "@opencode/cli@${OPENCODE_VERSION}"

COPY php-lint /usr/local/bin/php-lint
RUN chmod 755 /usr/local/bin/php-lint

# The TypeScript compiler, for ts-lint: it checks the syntax of TypeScript and
# JavaScript files. It needs no install script, so none may run.
RUN npm_config_before="$(date -u -d '7 days ago' +%Y-%m-%dT%H:%M:%SZ)" \
    npm install -g --ignore-scripts "typescript@7.0.2"

COPY ts-lint /usr/local/bin/ts-lint
RUN chmod 755 /usr/local/bin/ts-lint

# Syntax checks for Python, JSON, YAML and shell scripts. The first three use
# the python3 and python3-yaml packages installed above.
COPY py-lint json-lint yaml-lint sh-lint /usr/local/bin/
RUN chmod 755 /usr/local/bin/py-lint /usr/local/bin/json-lint /usr/local/bin/yaml-lint /usr/local/bin/sh-lint

# Syntax checks for Go and Ruby. Each says "Not checked" when its language is
# not among the languages in the config.
COPY go-lint rb-lint /usr/local/bin/
RUN chmod 755 /usr/local/bin/go-lint /usr/local/bin/rb-lint

# Starts OpenCode only when its config, rules, agents and plugins are mounted.
COPY require-harness /usr/local/bin/require-harness
RUN chmod 755 /usr/local/bin/require-harness

# Sits between the editor and OpenCode over ACP: removes the editor's file and
# terminal capabilities, and translates paths on Windows. Node runs TypeScript
# files directly.
COPY acp-path-rewrite.ts /usr/local/bin/acp-path-rewrite.ts
COPY acp-path-bridge.ts /usr/local/bin/acp-path-bridge.ts
RUN chmod 755 /usr/local/bin/acp-path-bridge.ts

# Lists the tools that OpenCode offers the model for an agent, for "verify".
COPY print-model-request.ts /usr/local/bin/print-model-request.ts
RUN chmod 755 /usr/local/bin/print-model-request.ts

# Runs the tests of a project, in a container of its own: see the service test-runner in compose.yaml.
COPY test-runner.ts /usr/local/bin/test-runner.ts
RUN chmod 755 /usr/local/bin/test-runner.ts

# The container may run as any uid (see containerUser in cli/src/docker.ts), so its
# home is writable by all.
ENV HOME=/home/opencode
RUN mkdir -p /home/opencode/.config/opencode /home/opencode/.local /workspace \
    && chmod -R 777 /home/opencode

# A new volume gets the mode of the folder that it is mounted on. The user of the container must be
# able to write in both.
RUN mkdir /test-runner /test-copies && chmod 777 /test-runner /test-copies

WORKDIR /workspace

CMD ["opencode"]
