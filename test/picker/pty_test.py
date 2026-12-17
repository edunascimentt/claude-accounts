#!/usr/bin/env python3
"""Drive the real picker in a pseudo-terminal and replay what it draws through a
terminal emulator (pyte). Checks that the header appears exactly once after many
keypresses and resizes, that no line feed is ever emitted while painting, that
nothing is wider than the terminal, and that the terminal is restored on every way out.
Needs `pyte` (not a repo dependency): CA_PYTHON=/path/to/venv/bin/python node test/picker/run.js
Everything runs in a throwaway HOME with a stub `claude` first on PATH."""
import fcntl, json, os, pty, select, shutil, signal, struct, sys, tempfile, termios, time
import pyte

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FAILS = []

def check(cond, msg):
    if not cond:
        FAILS.append(msg); print('  FAIL pty:', msg)

def make_home(accounts=True):
    h = tempfile.mkdtemp(prefix='ca-pty-')
    stub = os.path.join(h, 'stubbin'); os.makedirs(stub)
    with open(os.path.join(stub, 'claude'), 'w') as f:
        f.write('#!/bin/sh\necho "$CLAUDE_CONFIG_DIR|$*" >> "%s/claude-calls"\n' % h)
    os.chmod(os.path.join(stub, 'claude'), 0o755)
    fut = lambda m: time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(time.time() + m * 60))
    def cj(email, a, b):
        return json.dumps({'oauthAccount': {'emailAddress': email}, 'cachedUsageUtilization': {'fetchedAtMs': int(time.time() * 1000) - 60000,
            'utilization': {'five_hour': {'utilization': a, 'resets_at': fut(120)}, 'seven_day': {'utilization': b, 'resets_at': fut(3000)}}}})
    os.makedirs(os.path.join(h, '.claude')); open(os.path.join(h, '.claude.json'), 'w').write(cj('you@example.com', 31, 12))
    for n, j in (('work', cj('you@company.com', 82, 40)), ('client', '{}')):
        os.makedirs(os.path.join(h, '.claude-' + n)); open(os.path.join(h, '.claude-' + n, '.claude.json'), 'w').write(j)
    os.makedirs(os.path.join(h, '.claude-accounts'))
    profiles = [{'key': 'personal', 'label': 'personal', 'dir': 'DEFAULT'},
                {'key': 'work', 'label': 'work', 'dir': os.path.join(h, '.claude-work')},
                {'key': 'client', 'label': 'client', 'dir': os.path.join(h, '.claude-client')}] if accounts else []
    json.dump({'profiles': profiles}, open(os.path.join(h, '.claude-accounts', 'profiles.json'), 'w'))
    return h

class Session:
    def __init__(self, home, cols, rows):
        self.home, self.cols, self.rows = home, cols, rows
        self.out_file = os.path.join(home, 'stdout.txt')
        self.raw = b''
        self.screen = pyte.Screen(cols, rows); self.stream = pyte.ByteStream(self.screen)
        pid, fd = pty.fork()
        if pid == 0:
            fd1 = os.open(self.out_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC); os.dup2(fd1, 1)   # stdout = the chosen dir, like the shell captures it
            env = dict(os.environ, HOME=home, TERM='xterm-256color', PATH=os.path.join(home, 'stubbin') + ':' + os.environ['PATH'])
            env.pop('NO_COLOR', None)
            os.execvpe('node', ['node', os.environ.get('CA_ENGINE', os.path.join(ROOT, 'acctinfo.js')), 'ui', os.path.join(home, '.claude-accounts', 'profiles.json')], env)
        self.pid, self.fd = pid, fd
        self.resize(cols, rows, signal_child=False)
        self.pump(0.6)
    def resize(self, cols, rows, signal_child=True):
        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
        self.cols, self.rows = cols, rows
        self.screen.resize(rows, cols)
    def pump(self, idle=0.25):
        end = time.time() + idle
        while time.time() < end:
            r, _, _ = select.select([self.fd], [], [], 0.05)
            if r:
                try: data = os.read(self.fd, 65536)
                except OSError: return
                if not data: return
                self.raw += data; self.stream.feed(data); end = time.time() + idle
    def send(self, s, idle=0.25):
        os.write(self.fd, s.encode() if isinstance(s, str) else s); self.pump(idle)
    def lines(self): return [l.rstrip() for l in self.screen.display]
    def text(self): return '\n'.join(self.lines())
    def wait_exit(self, timeout=3):
        end = time.time() + timeout
        while time.time() < end:
            self.pump(0.1)
            p, st = os.waitpid(self.pid, os.WNOHANG)
            if p: self.pump(0.1); return os.waitstatus_to_exitcode(st)
        os.kill(self.pid, signal.SIGKILL); return None

def headers(s): return sum(1 for l in s.lines() if '✻' in l)
def sane(s, label):
    # the header is dropped on purpose when rows are short, but it is never duplicated
    check(headers(s) == 1 or (s.rows < 14 and headers(s) == 0), f'{label}: header appears {headers(s)}x\n' + s.text())
    check(all(len(l) <= s.cols for l in s.lines()), f'{label}: line wider than terminal')

def restored(s, label):
    check(b'\x1b[?1049l' in s.raw and b'\x1b[?25h' in s.raw and b'\x1b[?7h' in s.raw, f'{label}: screen/cursor/wrap not restored')
    check(s.raw.rfind(b'\x1b[?1049l') > s.raw.rfind(b'\x1b[?1049h'), f'{label}: left alt screen before entering?')

def no_linefeed(s, label):
    body = s.raw[s.raw.find(b'\x1b[?1049h'):s.raw.rfind(b'\x1b[?1049l')]
    check(b'\n' not in body and b'\r' not in body, f'{label}: a line feed/CR was emitted while painting (would scroll)')

def read_out(s): return open(s.out_file).read()

print('  pty: keypresses and resize at 40x12')
home = make_home(); s = Session(home, 40, 12)
sane(s, 'start')
check('personal' in s.text() and 'add account' in s.text(), 'start: list content missing\n' + s.text())
for i in range(12): s.send('\x1b[B', 0.05)               # down, 12 fast single presses
s.send('\x1b[A\x1bOA\x1b[A\x1b[B\x1bOB')                  # several keys in one chunk, both arrow forms
sane(s, 'after arrows')
s.send('jjjkkk')                                           # pasted-style burst
sane(s, 'after j/k burst')
s.resize(30, 10); s.send('', 0.4); sane(s, 'resize 30x10')
s.resize(20, 6); s.send('', 0.4); sane(s, 'resize 20x6')
s.send('j'); sane(s, 'tiny + key')
s.resize(100, 30); s.send('', 0.4); sane(s, 'resize 100x30')
check('week' in s.text() and 'you@example.com' in s.text(), 'wide layout lacks week/email\n' + s.text())
s.resize(40, 12); s.send('', 0.3); sane(s, 'back to 40x12')
s.send('d'); sane(s, 'remove panel'); check('delete everything' in s.text(), 'remove panel missing choices\n' + s.text())
s.send('\x1b', 0.4); sane(s, 'esc from remove')
s.send('s'); sane(s, 'settings'); check('memory-os' in s.text(), 'settings missing memory-os\n' + s.text())
s.send('\x1b', 0.4); sane(s, 'esc from settings')
s.send('a'); s.send('日本語'); sane(s, 'add with CJK'); s.send('\x1b', 0.4)
no_linefeed(s, 'session 1')
s.send('q'); code = s.wait_exit()
check(code == 0, f'quit exit code {code}'); restored(s, 'quit'); check(read_out(s) == '', 'quit printed to stdout: ' + repr(read_out(s)))
shutil.rmtree(home)

print('  pty: select prints the dir to stdout only')
home = make_home(); s = Session(home, 60, 16)
s.send('2'); code = s.wait_exit()
check(code == 0 and read_out(s) == os.path.join(home, '.claude-work'), f'digit select: {code} {read_out(s)!r}')
restored(s, 'select'); shutil.rmtree(home)
home = make_home(); s = Session(home, 60, 16)
s.send('\r'); s.wait_exit(); check(read_out(s) == 'DEFAULT', f'enter select: {read_out(s)!r}'); shutil.rmtree(home)

print('  pty: Ctrl-C, SIGTERM, SIGHUP restore the terminal')
for name, act in (('ctrl-c', lambda s: s.send('\x03')), ('SIGTERM', lambda s: os.kill(s.pid, signal.SIGTERM)),
                  ('SIGHUP', lambda s: os.kill(s.pid, signal.SIGHUP))):
    home = make_home(); s = Session(home, 50, 14); act(s); code = s.wait_exit()
    check(code is not None, f'{name}: process did not exit'); restored(s, name); shutil.rmtree(home)

print('  pty: remove the primary DEFAULT account (keep files), then none left')
home = make_home(); s = Session(home, 50, 16)
s.send('d'); s.send('\r')
reg = json.load(open(os.path.join(home, '.claude-accounts', 'profiles.json')))
check([p['key'] for p in reg['profiles']] == ['work', 'client'], f'DEFAULT not removed: {reg}')
check(os.path.exists(os.path.join(home, '.claude')), 'keep-files removal deleted ~/.claude')
sane(s, 'after removing DEFAULT')
for _ in range(2): s.send('d'); s.send('\r')
check(json.load(open(os.path.join(home, '.claude-accounts', 'profiles.json')))['profiles'] == [], 'list not empty')
sane(s, 'zero accounts'); check('add account' in s.text() and 'restore' in s.text(), 'zero accounts: add/restore missing\n' + s.text())
s.send('q'); s.wait_exit(); shutil.rmtree(home)

print('  pty: delete everything (typed confirmation) on DEFAULT')
home = make_home(); s = Session(home, 50, 16)
s.send('d'); s.send('\x1b[B'); s.send('\r'); sane(s, 'confirm panel')
s.send('wrong\r'); check(os.path.exists(os.path.join(home, '.claude')), 'deleted on a wrong confirmation')
s.send('\x15personal\r', 0.5)
check(not os.path.exists(os.path.join(home, '.claude')) and not os.path.exists(os.path.join(home, '.claude.json')), '~/.claude not deleted after confirmation')
check(os.path.exists(os.path.join(home, '.claude-work')), 'other account was touched')
check(not os.path.exists(os.path.join(home, 'claude-calls')), 'stub claude was called with a fake HOME (logout must be skipped)')
s.send('q'); s.wait_exit(); shutil.rmtree(home)

print('  pty: update hands off, waits for enter, reopens the picker from the installed engine')
home = make_home()
ca = os.path.join(home, '.claude-accounts')
shutil.copy(os.path.join(ROOT, 'acctinfo.js'), ca); shutil.copytree(os.path.join(ROOT, 'lib'), os.path.join(ca, 'lib'))
open(os.path.join(ca, 'setup.js'), 'w').write("console.log('FAKE UPDATE RAN ' + process.argv.slice(2).join(' '));\n")
os.environ['CA_ENGINE'] = os.path.join(ca, 'acctinfo.js')
s = Session(home, 60, 16)
s.send('u', 1.0)
check(b'FAKE UPDATE RAN update' in s.raw, 'the hand-off did not run setup.js update')
check(b'back to the accounts' in s.raw, 'no "back to the accounts" prompt')
check(read_out(s) == '', 'the hand-off leaked to stdout: ' + repr(read_out(s)))
check(s.raw.count(b'\x1b[?1049h') == 1, 'picker reopened before enter was pressed')
s.send('\r', 1.2)
check(s.raw.count(b'\x1b[?1049h') == 2, 'picker did not reopen after enter')
check('add account' in s.text(), 'list not shown after returning\n' + s.text())
s.send('2'); code = s.wait_exit()
check(code == 0 and read_out(s) == os.path.join(home, '.claude-work'), f'select after return: {code} {read_out(s)!r}')
s.raw = s.raw; restored(s, 'after hand-off')
os.environ.pop('CA_ENGINE'); shutil.rmtree(home)

if FAILS:
    print(f'  pty: {len(FAILS)} FAILED'); sys.exit(1)
print('  ok   pty_test.py: header once, no scroll, restored, all flows')
