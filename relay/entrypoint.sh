#!/bin/sh
# Passes the connections on a unix socket to the model server (host:port).
set -eu

: "${RELAY_TARGET:?RELAY_TARGET is not set}"

# Mode 666: the workers of nginx in ollama-proxy run as another user than this
# process, and need write access to the socket to connect.
exec socat "UNIX-LISTEN:/relay/model.sock,fork,unlink-early,mode=666" "TCP:${RELAY_TARGET}"
