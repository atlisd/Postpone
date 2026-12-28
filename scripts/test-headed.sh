#!/usr/bin/env bash
# Postpone — run the Playwright tests in a visible browser window.
# Builds the app and starts the database and API first (see test.sh).
# Usage: ./scripts/test-headed.sh [playwright args], e.g. ./scripts/test-headed.sh tasks.spec.ts

set -euo pipefail

exec "$(dirname "$0")/test.sh" --headed "$@"
