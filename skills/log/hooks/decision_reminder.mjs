#!/usr/bin/env node
// Stop hook: when the user said something that looks like a project decision ("kör på 3.1",
// "vi tar alternativ B", "go with the coil") or answered an AskUserQuestion, and nothing was
// written to the logbook since, ask Claude to log it in <project root>/logbok/YYYY-MM.md
// (skills/log/logbook.mjs). Claude decides what really is a decision; the hook only notices.
//
// Quiet outside maker projects (no logbok/, project.yaml, cadkit.yaml, .FCStd, .ino or .stl
// near the root), when the logbook was written since the last check, within 10 minutes of its
// last reminder, and on any error. It never fails a session.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const QUIET_MS = 10 * 60 * 1000;
const DECISION = new RegExp([
  // svenska
  'kör (på|med)', 'vi (kör|tar|väljer|går på|satsar på|skippar|struntar i)', 'ta (den|det|alternativ|variant)', 'välj(er)?', 'valde',
  'bestäm\\w*', 'beslut\\w*', 'byt(a|er)? (till|ut)', 'ändra(r)? till', 'gå(r)? (på|med)', 'skippa\\w*', 'strunta\\w* i',
  'hellre', 'i ?stället', 'föredrar', 'låter bra', 'gör (så|det)', 'ja[,!.]? (gör|kör|fixa|ta)', 'det får bli', 'vi landar',
  // english
  'go with', "let'?s (go|use|do|take|switch)", 'decided?', 'choose', 'chose', 'pick(ed)?', 'switch to', 'instead', 'prefer', 'sounds good', 'do it',
].map((w) => `(?:^|[^\\p{L}])(?:${w})(?![\\p{L}])`).join('|'), 'iu');
const MAKER_FILE = /\.(fcstd|ino|stl|3mf|step|stp|kicad_pcb)$|^(project|cadkit)\.ya?ml$/i;

function isMaker(root) {
  if (fs.existsSync(path.join(root, 'logbok'))) return true;
  const walk = (d, depth) => {
    let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return false; }
    for (const e of es) {
      if (e.isFile() && MAKER_FILE.test(e.name)) return true;
      if (depth > 0 && e.isDirectory() && !/^(\.|node_modules$)/.test(e.name) && walk(path.join(d, e.name), depth - 1)) return true;
    }
    return false;
  };
  return walk(root, 2);
}

async function main() {
  let input = '';
  for await (const c of process.stdin) input += c;
  const ev = JSON.parse(input || '{}');
  if (ev.stop_hook_active || !ev.transcript_path || !ev.cwd) return;

  const LB = await import('../logbook.mjs');
  const root = LB.findRoot(ev.cwd);
  if (!root || !isMaker(root)) return;

  const stateDir = path.join(os.tmpdir(), 'cadkit-logbook-hook');
  const stateFile = path.join(stateDir, `${String(ev.session_id ?? 'session').replace(/[^\w-]/g, '')}.json`);
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { line: 0, nudged: 0 };
  const save = (s) => { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(s)); };
  const lines = fs.readFileSync(ev.transcript_path, 'utf8').split('\n').filter(Boolean);

  let logged = false, asked = 0;
  const said = [];
  for (const raw of lines.slice(state.line)) {
    let e; try { e = JSON.parse(raw); } catch { continue; }
    if (e.isMeta) continue;
    const content = e.message?.content;
    const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
    for (const p of parts) {
      if (p.type === 'tool_use') {
        const inp = JSON.stringify(p.input ?? {});
        if (/logbook\.mjs|projkit\.mjs["']?\s+log\b/.test(inp)) logged = true;
        if (['Write', 'Edit', 'MultiEdit'].includes(p.name) && /[\\/]logbok[\\/]/i.test(String(p.input?.file_path ?? ''))) logged = true;
        if (p.name === 'AskUserQuestion') asked++;
      }
      if (e.type === 'user' && p.type === 'text' && typeof p.text === 'string' && !p.text.trimStart().startsWith('<')) {
        const m = p.text.match(DECISION);
        if (m) {
          const i = Math.max(0, m.index - 40);
          said.push(p.text.slice(i, i + 110).replace(/\s+/g, ' ').trim());
        }
      }
    }
  }
  if (logged) return save({ ...state, line: lines.length });
  if (!said.length && !asked) return save({ ...state, line: lines.length });
  if (Date.now() - (state.nudged ?? 0) < QUIET_MS) return; // keep the lines: they are checked again after the quiet time

  save({ line: lines.length, nudged: Date.now() });
  const cli = path.join(HERE, '..', 'logbook.mjs').replaceAll('\\', '/');
  const dir = root.replaceAll('\\', '/');
  const quotes = said.slice(-4).map((s) => `"${s}"`).join(', ');
  const exists = fs.existsSync(LB.logDir(root));
  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason: `Project logbook (cadkit): since the last logbook entry ${[said.length && `the user wrote what may be decisions (${quotes})`, asked && `${asked} AskUserQuestion answer(s) came back`].filter(Boolean).join(' and ')}. ` +
      `For every real project decision in that stretch (an option chosen, a dimension, part, material or method fixed, something dropped or postponed), append one line now, in the user's language, without asking first: ` +
      `node "${cli}" add "<what was decided>" --kind decided --why "<the reason>" --instead "<what was rejected, if anything>" --dir "${dir}". ` +
      `Log measured values, problems and fixes, prints and purchases from the same stretch with --kind measured|problem|fixed|printed|bought. ` +
      `${exists ? '' : `The logbook ${dir}/logbok/ does not exist yet; the first add creates it (if ${dir} is the wrong project root, pass the right folder as --dir). `}` +
      'If none of it is worth remembering for the project, write nothing and end with one short line. Then go on with what you were doing.',
  }));
}

main().catch(() => {}); // any error: say nothing, exit 0
