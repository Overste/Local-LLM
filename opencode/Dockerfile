# check=skip=InvalidDefaultArgInFrom
# NODE_IMAGE_TAG has no default here: config.env sets it, in one place, and
# compose.yaml passes it on. The check skipped above asks for a default.

# Trixie has PHP 8.4, which also parses code for 8.2 and 8.3. Bookworm stops at
# 8.2 and would reject valid 8.3 syntax. So NODE_IMAGE_TAG in config.env must
# be a -trixie tag.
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
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN npm install -g "@opencode/cli@${OPENCODE_VERSION}"

COPY php-lint /usr/local/bin/php-lint
RUN chmod 755 /usr/local/bin/php-lint

# The TypeScript compiler, for ts-lint: it checks the syntax of TypeScript and
# JavaScript files.
RUN npm install -g "typescript@7.0.2"

COPY ts-lint /usr/local/bin/ts-lint
RUN chmod 755 /usr/local/bin/ts-lint

# Translates paths for Zed on Windows. Node runs TypeScript files directly.
COPY acp-path-bridge.ts /usr/local/bin/acp-path-bridge.ts
RUN chmod 755 /usr/local/bin/acp-path-bridge.ts

# The container may run as any uid (see CONTAINER_USER in bin/lib.sh), so its
# home is writable by all.
ENV HOME=/home/opencode
RUN mkdir -p /home/opencode/.config/opencode /home/opencode/.local /workspace \
    && chmod -R 777 /home/opencode

WORKDIR /workspace

CMD ["opencode"]
