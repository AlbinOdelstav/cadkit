#!/usr/bin/env node
// Project logbook: <project root>/logbok/YYYY-MM.md, one file per month, newest at the bottom.
// Each day gets a "## YYYY-MM-DD weekday" heading, each entry one line:
//   - HH:MM **kind** (tag) text
// The tag is the project's phase (project.yaml) or its newest vN folder, so you can see which
// version a decision belongs to. Used by /log, `projkit log`, and the cadkit hooks.
//
//   node logbook.mjs add "text" [--kind decided] [--why "reason"] [--instead "rejected options"] [--tag v15] [--dir <path>]
//   node logbook.mjs add "text" --at 2026-09-27 [--kind ...]   # written afterwards: sorted in, time --:-- unless given ("2026-09-27 14:05")
//   node logbook.mjs show [--last 20] [--kind decided] [--dir <path>]
//   node logbook.mjs root [--dir <path>]      # which project root and logbook folder would be used
//   node logbook.mjs init [--dir <path>]      # create logbok/ with its README
//
// Kinds: note done measured problem fixed decided bought printed (Swedish aliases accepted:
// notis klart mätt problem löst beslut köpt utskrivet).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const DIR_NAME = 'logbok';
export const KINDS = ['note', 'done', 'measured', 'problem', 'fixed', 'decided', 'bought', 'printed'];
const ALIAS = { notis: 'note', anteckning: 'note', klart: 'done', klar: 'done', 'mätt': 'measured', matt: 'measured', 'löst': 'fixed', lost: 'fixed', fixat: 'fixed', beslut: 'decided', 'köpt': 'bought', kopt: 'bought', utskrivet: 'printed', printat: 'printed' };
const ENTRY = /^- (\d{2}:\d{2}|--:--) \*\*(\w+)\*\*(?: \(([^)]*)\))? (.*)$/;

const pad = (n) => String(n).padStart(2, '0');
const norm = (p) => path.resolve(p).toLowerCase();

export function kindOf(k) {
  const v = ALIAS[String(k || 'note').toLowerCase()] || String(k || 'note').toLowerCase();
  if (!KINDS.includes(v)) throw new Error(`kind "${k}" is not one of ${KINDS.join(', ')}`);
  return v;
}

// The project root: the nearest folder (from `start` upwards) that already has a logbok/, else the
// nearest one with a cadkit project.yaml, else the git root (never the home folder or a drive root).
export function findRoot(start = process.cwd()) {
  const up = (test) => {
    for (let d = path.resolve(start); ; d = path.dirname(d)) {
      if (test(d)) return d;
      if (path.dirname(d) === d) return null;
    }
  };
  const home = norm(os.homedir());
  const ok = (d) => d && norm(d) !== home && path.dirname(d) !== d;
  const withLog = up((d) => fs.existsSync(path.join(d, DIR_NAME)) && fs.statSync(path.join(d, DIR_NAME)).isDirectory());
  if (ok(withLog)) return withLog;
  const withYaml = up((d) => fs.existsSync(path.join(d, 'project.yaml')));
  if (ok(withYaml)) return withYaml;
  try {
    const g = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: start, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (ok(g)) return path.resolve(g);
  } catch { /* not a git repo */ }
  return null;
}

export function logDir(root) { return path.join(root, DIR_NAME); }
export function monthFile(root, when = new Date()) { return path.join(logDir(root), `${when.getFullYear()}-${pad(when.getMonth() + 1)}.md`); }

// phase from project.yaml, else the newest vN folder in the root
export function defaultTag(root) {
  try {
    const y = path.join(root, 'project.yaml');
    if (fs.existsSync(y)) { const m = fs.readFileSync(y, 'utf8').match(/^phase:\s*["']?([\w-]+)/m); if (m) return m[1]; }
    const vs = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && /^v\d+$/i.test(e.name)).map((e) => Number(e.name.slice(1)));
    if (vs.length) return `v${Math.max(...vs)}`;
  } catch { /* no tag */ }
  return '';
}

const README = (root) => `# Logbok: ${path.basename(root)}

En fil per månad (\`ÅÅÅÅ-MM.md\`), en rubrik per dag, en rad per händelse med klockslag.
Nyast längst ner. Skrivs av Claude (cadkit \`/log\`, \`logbook.mjs\`); redigera fritt.

Rad: \`- HH:MM **typ** (version/fas) text\`

| typ | betyder |
|---|---|
| decided | beslut: vad som valdes, *varför*, och *i stället för* vad |
| measured | uppmätt värde, med enhet och förhållanden |
| problem / fixed | något gick fel / vad som löste det |
| done | ett steg är klart |
| printed / bought | utskrivet (del, material, inställning) / köpt (del, butik, pris) |
| note | allt annat värt att minnas |

Sök alla beslut: \`Select-String -Path logbok\\*.md -Pattern '\\*\\*decided\\*\\*'\`
`;

export function init(root) {
  const d = logDir(root);
  fs.mkdirSync(d, { recursive: true });
  const r = path.join(d, 'README.md');
  if (!fs.existsSync(r)) fs.writeFileSync(r, README(root));
  return d;
}

// Adds one entry. Written now, it goes at the bottom. With `late: true` (an entry written
// afterwards, `--at` on the CLI) it is sorted into its day, the day heading into its month, and
// the text is marked "(i efterhand)"; `noTime: true` writes "--:--" instead of inventing a time.
export function append(root, text, { kind = 'note', why, instead, tag, when = new Date(), late = false, noTime = false } = {}) {
  kind = kindOf(kind);
  init(root);
  const f = monthFile(root, when);
  const day = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`; // local date, like the time
  const weekday = when.toLocaleDateString('sv-SE', { weekday: 'long' });
  const time = noTime ? '--:--' : `${pad(when.getHours())}:${pad(when.getMinutes())}`;
  const flat = (s) => String(s).trim().replace(/\s*\n+\s*/g, ' ');
  let body = flat(text);
  if (why) body += ` *Varför:* ${flat(why)}`;
  if (instead) body += ` *I stället för:* ${flat(instead)}`;
  if (late) body += ' *(i efterhand)*';
  if (tag === undefined) tag = late ? '' : defaultTag(root); // today's version is wrong for an old event
  const line = `- ${time} **${kind}**${tag ? ` (${tag})` : ''} ${body}`;
  let txt = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
    : `# Logbok ${path.basename(root)}: ${when.toLocaleDateString('sv-SE', { month: 'long', year: 'numeric' })}\n`;
  if (!late) {
    if (!new RegExp(`^## ${day}\\b`, 'm').test(txt)) txt = txt.replace(/\n*$/, '\n') + `\n## ${day} ${weekday}\n\n`;
    txt = txt.replace(/\n*$/, '\n') + line + '\n';
  } else {
    const L = txt.replace(/\n*$/, '').split('\n');
    const heads = L.map((l, i) => [i, (l.match(/^## (\d{4}-\d{2}-\d{2})/) || [])[1]]).filter(([, d]) => d);
    const own = heads.find(([, d]) => d === day);
    if (own) {
      const next = heads.find(([i]) => i > own[0]);
      let at = own[0] + 1;
      for (let i = own[0] + 1; i < (next ? next[0] : L.length); i++) {
        const m = L[i].match(ENTRY);
        if (m && m[1] <= time) at = i + 1; // "--:--" sorts before every real time
      }
      L.splice(at, 0, line);
    } else {
      const later = heads.find(([, d]) => d > day);
      if (later) L.splice(later[0], 0, `## ${day} ${weekday}`, line, '');
      else L.push('', `## ${day} ${weekday}`, line);
    }
    txt = L.join('\n').replace(/\n{3,}/g, '\n\n');
  }
  fs.writeFileSync(f, txt.replace(/\n*$/, '\n'));
  return f;
}

// all entries, oldest first; `legacy` is an older single-file LOG.md to read first
export function entries(root, legacy) {
  const files = [];
  if (legacy && fs.existsSync(legacy)) files.push(legacy);
  const d = logDir(root);
  if (fs.existsSync(d)) files.push(...fs.readdirSync(d).filter((n) => /^\d{4}-\d{2}\.md$/.test(n)).sort().map((n) => path.join(d, n)));
  const out = [];
  for (const f of files) {
    let day = '';
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const h = line.match(/^## (\d{4}-\d{2}-\d{2})/);
      if (h) { day = h[1]; continue; }
      const e = line.match(ENTRY);
      if (e) out.push({ day, time: e[1], kind: e[2], phase: e[3] || '', text: e[4], file: f });
    }
  }
  return out;
}

// what is still open: problems without a later "fixed" that shares two words with them
export function openProblems(es) {
  const words = (s) => new Set(s.toLowerCase().match(/[a-zåäö0-9]{4,}/g) || []);
  const fixes = es.filter((e) => e.kind === 'fixed');
  return es.filter((e) => e.kind === 'problem').filter((pr) => {
    const w = words(pr.text);
    return !fixes.filter((f) => `${f.day} ${f.time}` >= `${pr.day} ${pr.time}`)
      .some((f) => [...words(f.text)].filter((x) => w.has(x)).length >= 2);
  });
}

// ---- CLI ----
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const VALUE = ['--kind', '--why', '--instead', '--tag', '--dir', '--last', '--at'];
  const flag = (n) => { const i = rest.indexOf(n); return i < 0 ? undefined : (VALUE.includes(n) ? rest[i + 1] : true); };
  const words = rest.filter((x, i) => !x.startsWith('--') && !(i > 0 && VALUE.includes(rest[i - 1]))).join(' ').trim();
  const start = flag('--dir') ? path.resolve(flag('--dir')) : process.cwd();
  const root = findRoot(start);
  if (!root) { console.error(`no project root found from ${start} (no ${DIR_NAME}/, project.yaml or git repo): pass --dir <project folder>`); process.exit(2); }
  try {
    if (cmd === 'add') {
      if (!words) throw new Error('nothing to log: logbook.mjs add "text" [--kind decided]');
      let opt = {};
      if (flag('--at')) {
        const m = String(flag('--at')).match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/);
        const when = m && new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
        if (!m || when.getMonth() !== +m[2] - 1 || when.getDate() !== +m[3] || +(m[4] || 0) > 23 || +(m[5] || 0) > 59) throw new Error('--at wants a real "YYYY-MM-DD" or "YYYY-MM-DD HH:MM"');
        if (when > new Date()) throw new Error('--at is in the future');
        opt = { late: true, noTime: !m[4], when };
      }
      console.log(`logged in ${append(root, words, { kind: flag('--kind'), why: flag('--why'), instead: flag('--instead'), tag: flag('--tag'), ...opt })}`);
    } else if (cmd === 'show') {
      const legacy = path.join(root, 'LOG.md');
      let es = entries(root, legacy);
      if (flag('--kind')) es = es.filter((e) => e.kind === kindOf(flag('--kind')));
      for (const e of es.slice(-Number(flag('--last') || 20))) console.log(`${e.day} ${e.time} ${e.kind.padEnd(8)}${e.phase ? ` (${e.phase})` : ''} ${e.text}`);
      if (!es.length) console.log(`no entries yet in ${logDir(root)}`);
      const open = openProblems(entries(root, legacy));
      if (open.length) console.log(`\nopen problems: ${open.map((e) => `${e.day}: ${e.text}`).join(' | ')}`);
    } else if (cmd === 'root') {
      console.log(`root: ${root}\nlogbook: ${logDir(root)}${fs.existsSync(logDir(root)) ? '' : ' (not created yet)'}\ntag: ${defaultTag(root) || '-'}`);
    } else if (cmd === 'init') {
      console.log(`logbook folder: ${init(root)}`);
    } else {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 15).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    }
  } catch (e) { console.error(e.message); process.exit(2); }
}
