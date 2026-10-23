#!/bin/sh
# Volumes mount root-owned; give the data dir to the unprivileged user, then drop root.
set -e
mkdir -p "$DATA_DIR"
chown -R node:node "$DATA_DIR"
exec su-exec node "$@"
