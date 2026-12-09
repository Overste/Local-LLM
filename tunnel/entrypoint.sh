#!/bin/sh
# Forwards port 11434 of this container to Ollama on the server.
set -eu

: "${SSH_HOST:?SSH_HOST is not set}"
: "${REMOTE_PORT:=11434}"

# ssh refuses config and keys owned by another user, which is what a bind
# mount looks like under rootful Docker. Work from private copies.
rm -rf /root/.ssh
mkdir /root/.ssh
cp /host-ssh/key /root/.ssh/key
cp /host-ssh/known_hosts /root/.ssh/known_hosts
# Mounted only when ~/.ssh/config exists on the host.
if [ -f /host-ssh/config ]; then
  cp /host-ssh/config /root/.ssh/config
fi
chown -R root:root /root/.ssh
chmod -R go-rwx /root/.ssh

# macOS writes UseKeychain into ~/.ssh/config, and the Linux ssh in this image
# refuses the whole file on an option it does not know. Only that option is
# ignored, not a wildcard, so a typo in the user's config still fails loudly.
# Options given with -o are read before the config file, so this covers the
# file's lines too.
exec ssh -N \
  -i /root/.ssh/key \
  -o IgnoreUnknown=UseKeychain \
  -o BatchMode=yes \
  -o ConnectTimeout=10 \
  -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=30 \
  -o ServerAliveCountMax=3 \
  -o StrictHostKeyChecking=yes \
  -L "0.0.0.0:11434:127.0.0.1:${REMOTE_PORT}" \
  "$SSH_HOST"
