#!/bin/sh
# For test-custom-only-real-board.mjs with disposable bd projects only.
if [ "$1" = statuses ] && [ -n "$SCOTTY_STATUS_LOG" ]; then
  if [ ! -e "$SCOTTY_STATUS_LOG" ]; then
    echo fail > "$SCOTTY_STATUS_LOG"
    exit 1
  fi
  echo pass >> "$SCOTTY_STATUS_LOG"
fi
exec bd "$@"
