'use strict';
// Command line verbs of the engine (acctinfo.js is a thin entry that calls main).
//   render <reg>                 picker list as plain output
//   list   <reg>                 launch dir per profile, one per line
//   dir    <reg> <key>           launch dir of one profile
//   status <reg>                 account list (for `claude-acct`)
//   usage  <reg>                 usage as JSON
//   add    <reg> <name> <home>   create + seed + register, print the config dir
//   remove <reg> <key> [--purge] unregister any profile (DEFAULT too); --purge deletes its files
//   primary <reg> | set-primary <reg> <key>
//   restorable <reg> | restore <reg> <key>
//   memory-sync <reg>            silent memory sync, only when joined (used by the session hook)
//   ui <reg>                     the interactive picker
// A "launch dir" is "DEFAULT" (no CLAUDE_CONFIG_DIR -> ~/.claude) or an absolute path.
const os = require('os');
const path = require('path');
const R = require('./registry');
const U = require('./usage');
const P = require('./purge');
const M = require('./memory');
const { loadConfig } = require('./config');
const { staticLines } = require('./views');

const out = s => process.stdout.write(s);
const termCols = () => process.stdout.columns || process.stderr.columns || 80;

function main(argv, entry) {
  const [cmd, a1, a2, a3, a4] = argv;
  const home = os.homedir();
  const cfg = () => loadConfig(home);
  const infos = reg => reg.profiles.map(p => U.infoOf(p, { home, cfg: cfg() }));
  const primaryKey = reg => { const p = R.primaryOf(reg); return p ? p.key : null; };
  const show = (reg, dirs) => out(staticLines(infos(reg), primaryKey(reg), termCols(), cfg(), dirs, home).join('\n') + '\n');

  switch (cmd) {
    case 'render': show(R.readReg(a1), false); break;
    case 'status': show(R.readReg(a1), true); break;
    case 'list': out(R.readReg(a1).profiles.map(p => p.dir).join('\n')); break;
    case 'dir': { const p = R.readReg(a1).profiles.find(x => x.key === a2); out(p ? p.dir : ''); break; }
    case 'primary': { const p = R.primaryOf(R.readReg(a1)); out(p ? p.dir : 'DEFAULT'); break; }
    case 'set-primary':
      if (!R.setPrimary(a1, a2)) { process.stderr.write(`no account: ${a2}\n`); process.exit(1); }
      break;
    case 'usage':
      out(JSON.stringify(infos(R.readReg(a1)).map(i => ({
        key: i.key, label: i.label, loggedIn: i.loggedIn,
        fiveHourPct: i.usage.five.pct, fiveHourResetsAt: i.usage.five.resetsAt ? new Date(i.usage.five.resetsAt).toISOString() : null,
        sevenDayPct: i.usage.seven.pct, sevenDayResetsAt: i.usage.seven.resetsAt ? new Date(i.usage.seven.resetsAt).toISOString() : null
      })), null, 2) + '\n');
      break;
    case 'add': out(R.createProfile(a1, a2, a3 || home)); break;
    case 'remove': {
      const pr = R.readReg(a1).profiles.find(p => p.key === a2);
      if (!pr) break;                                           // unknown key: print nothing
      if (a3 === '--purge' || a4 === '--purge') {
        const plan = P.purgePlan(pr, home);
        if (plan.error) { process.stderr.write(plan.error + '\n'); process.exit(1); }
        // memory is not disposable: save it into the central store first, and stop if that fails
        const dir = R.realDir(pr, home), saved = M.saveAccount({ home, dir });
        if (!saved.ok) { process.stderr.write(`could not save the memory of ${pr.key}, nothing deleted: ${saved.errors[0] ? saved.errors[0].error : 'unknown error'}\n`); process.exit(1); }
        P.logout(pr, { home });                                 // best effort, real HOME only
        const res = P.purgeProfile(pr, home);
        if (!res.ok) {                                          // keep it registered, say why
          process.stderr.write(`delete failed partway: ${res.failed.map(f => `${f.path}: ${f.error}`).join('; ')}\n`);
          process.exit(1);
        }
      }
      if (a3 === '--purge' || a4 === '--purge') M.forgetAccount(home, R.realDir(pr, home));
      R.unregister(a1, a2);
      out(R.realDir(pr, home));
      break;
    }
    case 'restorable': out(R.restorable(a1, home).map(r => `${r.key}\t${r.dir}`).join('\n') + (R.restorable(a1, home).length ? '\n' : '')); break;
    case 'restore': { const pr = R.restore(a1, a2, home); if (!pr) { process.stderr.write(`nothing to restore for: ${a2}\n`); process.exit(1); } out(R.realDir(pr, home)); break; }
    case 'memory-sync': M.autoSync(home, a1, 6000); break;           // silent, never fails
    case 'ui': require('./picker').run(a1, { selfDir: path.dirname(entry), entry, argv }); break;
    default: process.stderr.write('unknown command\n'); process.exit(1);
  }
}
module.exports = { main };
