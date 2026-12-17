#!/usr/bin/env node
// Claude accounts engine: thin entry point. All logic lives in lib/ (see lib/cli.js
// for the list of verbs): registry, usage, purge, keys, screen, views, picker.
require('./lib/cli').main(process.argv.slice(2), __filename);
