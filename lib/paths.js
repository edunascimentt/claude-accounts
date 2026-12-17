'use strict';
// Where things live. Everything derives from a `home` so tests can use a throwaway one.
const os = require('os');
const path = require('path');

const homeDir = () => os.homedir();
const accountsDir = home => path.join(home, '.claude-accounts');
// Shorten /home/you/x to ~/x for display.
function tilde(p, home) {
  home = home || homeDir();
  return p === home ? '~' : p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p;
}
module.exports = { homeDir, accountsDir, tilde };
