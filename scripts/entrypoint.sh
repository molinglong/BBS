#!/bin/sh
set -e
node scripts/migrate.mjs
node scripts/import-lexicon.mjs
exec node server.js
