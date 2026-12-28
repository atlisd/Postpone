#!/usr/bin/env bash
# Postpone — run the Playwright tests headless (no browser window).
# Builds the app and starts the database and API first (see test.sh).
# Usage: ./scripts/test-headless.sh [playwright args], e.g. ./scripts/test-headless.sh tasks.spec.ts

set -euo pipefail

exec "$(dirname "$0")/test.sh" "$@"
