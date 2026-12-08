#!/bin/sh
set -eu

case "${1:-}" in
  mcp)
    shift
    if [ "$#" -ne 0 ]; then
      printf '%s\n' 'Usage: mcp (no arguments)' >&2
      exit 64
    fi
    exec node /app/src/server.js
    ;;
  tv)
    shift
    exec node /app/src/cli/index.js "$@"
    ;;
  *)
    printf '%s\n' 'Usage: IMAGE tv [arguments...] | IMAGE mcp' >&2
    exit 64
    ;;
esac
