// Commands known to change no file (read-only-command.mjs): Codex's own list, as it judges a command line.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readOnlyCommand } from './read-only-command.mjs';

test('a command known to change no file, alone or joined to others like it', () => {
  for (const command of [
    'ls', 'ls -la assets', 'cat film.html', 'head -40 film.html', 'wc -l film.html', 'pwd',
    'cd /Users/me/Projects/trip && cat film.html',
    'cd "/Users/me/Projects/a film" && ls *.mp4',
    "grep -n 'title' film.html | head -20",
    'rg -n "class=\\"title\\"" scenes; echo done',
    'sed -n 1,200p film.html', 'sed -n 40p scenes/title.html',
    'find . -name "*.mp4" -maxdepth 2',
    'git status', 'git diff --stat', 'git log -3',
    'ffprobe -v error -show_entries format=duration -of csv=p=0 assets/trip.mp4 2>/dev/null',
    'openfilm skill openfilm/film openfilm/cut',
    'cd /p && openfilm film look', 'openfilm film look 0.5 2>&1 | tail -20', 'openfilm film look title.html 1.5 9 15-18',
    'openfilm film look --loudness=-14 2>&1 | tail -12', 'openfilm film look --count 12 0-2.4', 'openfilm --help 2>&1 | head -30',
    "fc-list : family 2>/dev/null | tr ',' '\\n' | sort -u | head", 'fc-list :lang=zh family | sort -u', 'afinfo assets/bgm.m4a | head -20',
    'ls -l; test -f film.html && cat film.html', '[ -f film.html ] && cat film.html',
    '/Users/me/.openfilm/bin/openfilm skill openfilm/media 2>&1',
    'ls assets\nwc -c assets/*',
    ['/bin/zsh', '-lc', 'ls mg'], ['bash', '-c', "cat film.html | grep -c '<video'"], ['cat', 'film.html'],
    "bash -lc 'ls -la && head film.html'",
  ]) assert.equal(readOnlyCommand(command), true, JSON.stringify(command));
});

test('anything else may change a file: writes, redirections, expansions, scripts, unknown commands', () => {
  for (const command of [
    'node cut.mjs', 'python3 make.py', "python3 - <<'PY'\nprint(1)\nPY", 'cat > title.css <<EOF\nh1{}\nEOF',
    'echo hi > note.txt', 'echo hi >> note.txt', 'ls > files.txt', 'cat a.html | tee b.html',
    'ls && rm old.mp4', 'openfilm film render', 'openfilm film look --loudness=-14 --apply', 'openfilm film look --apply=true',
    "openfilm film look --json '{\"apply\":true}'", 'openfilm film', 'openfilm media get tts', 'ffmpeg -i a.mp4 b.mp4',
    'sed -i s/a/b/ film.html', 'sed -n 1,10p film.html film2.html extra', 'find . -name "*.tmp" -delete', 'find . -exec rm {} ;',
    'rg --pre ./x pattern', 'git checkout film.html', 'git diff --output=d.patch', 'base64 -o out.bin in.txt',
    'ls $(cat list)', 'cat `ls`', 'echo "$HOME"', 'ls & rm x', '(cd a && ls)', '{ ls; }', 'ls # comment',
    'ffprobe -report a.mp4', 'sort -o a a', 'sort -uo list.txt list.txt', 'sort --output=a a', 'sort -T . big.txt', 'ls >/dev/nullfile', 'ls 2>&1x', 'awk \'{print > "x"}\' a', 'sort -o a a', '', '   ', ['node', 'x.mjs'], [], null, 42,
  ]) assert.equal(readOnlyCommand(command), false, JSON.stringify(command));
});
