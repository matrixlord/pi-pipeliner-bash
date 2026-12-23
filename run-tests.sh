#!/bin/bash

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOOKS="$HOME/.pi/agent/extensions/pipeliner/tests/mocks/hooks.mjs"
FAILED=0

for test_file in "$DIR"/tests/*.test.ts; do
  node --no-warnings --experimental-loader "$HOOKS" "$test_file" || FAILED=1
done

exit $FAILED
