// Build ready-to-open Bambu Studio project files (.3mf), one per plate, with
// the settings already in them, test-slice each one, check that every
// requested setting really reached the G-code, and write a settings sheet the
// user can check against what Studio shows.
//
//   node cadkit.mjs plates <plates.json>
//
// plates.json (paths relative to the file):
// {
//   "title": "First batch",
//   "out": ".",                               // where the .3mf files and the sheet go
//   "gate": ["v3", "bracket"],             // folders whose cadkit gate must be open
//   "machine": "Bambu Lab P1S 0.4 nozzle",    // system presets (these are the defaults)
//   "process": "0.20mm Standard @BBL X1C",
//   "filament": "Bambu PLA Basic @BBL P1S 0.4 nozzle",
//   "plates": [
//     { "name": "Plate 1 - housing",
//       "process":  { "wall_loops": "3", "sparse_infill_density": "25%", "enable_support": "0" },
//       "filament": { "nozzle_temperature": ["205"] },
//       "parts": [ { "stl": "v3/stl/Housing.stl", "count": 1 },
//                  { "stl": "v3/stl/Gear.stl", "settings": { "wall_loops": "4", "seam_position": "back" } } ] }
//   ]
// }
//
// Why the presets are flattened here: Bambu's system presets inherit from
// base files, and the CLI does not resolve `inherits` (a bare preset slices
// with 2 walls / 20 % infill). So the chain is merged into one file, and the
// result is saved as a user preset named "<preset> (<title>)". Studio then
// asks to confirm the custom preset's G-code when the project opens; that
// G-code is Bambu's own, unchanged (only the keys in the overrides change).
//
// Per-part settings (`settings`) cannot be given on the command line; they are
// written into Metadata/model_settings.config of the exported project.
//
// Exit codes: 0 all plates built, sliced and verified; 1 a check failed;
// 3 tool error (no Bambu Studio, preset missing, gate closed).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

// ---- tiny zip reader/writer (a .3mf is a zip) ------------------------------
function readZip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const out = [];
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    const lnl = buf.readUInt16LE(off + 26), lxl = buf.readUInt16LE(off + 28);
    const raw = buf.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
    out.push({ name, data: method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw) });
    p += 46 + nl + xl + cl;
  }
  return out;
}

function writeZip(entries) {
  const locals = [], centrals = [];
  let off = 0;
  for (const { name, data } of entries) {
    const nb = Buffer.from(name, 'utf8'), comp = zlib.deflateRawSync(data), crc = zlib.crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nb.length, 28);
    c.writeUInt32LE(off, 42);
    locals.push(h, nb, comp); centrals.push(c, nb);
    off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

// ---- presets ----------------------------------------------------------------
function loadPreset(SYS, kind, name, seen = new Set()) {
  const f = path.join(SYS, kind, name + '.json');
  if (!fs.existsSync(f)) throw new Error(`preset missing: ${f}`);
  if (seen.has(name)) throw new Error(`preset inherit loop at ${name}`);
  seen.add(name);
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  return { ...(j.inherits ? loadPreset(SYS, kind, j.inherits, seen) : {}), ...j };
}

function flatPreset(SYS, kind, name, over, machineName, tag) {
  const j = loadPreset(SYS, kind, name);
  delete j.inherits;
  if (kind !== 'machine') {
    Object.assign(j, { from: 'User', name: `${name} (${tag})`, compatible_printers: [machineName], compatible_printers_condition: '' });
  }
  const base = { ...j };
  Object.assign(j, over || {});
  return { flat: j, base };
}

// Display names for the settings people check most (Studio tab -> group -> label).
const LABEL = {
  layer_height: 'Quality → Layer height', initial_layer_print_height: 'Quality → Initial layer height',
  seam_position: 'Quality → Seam position', wall_loops: 'Strength → Wall loops',
  top_shell_layers: 'Strength → Top shell layers', bottom_shell_layers: 'Strength → Bottom shell layers',
  sparse_infill_density: 'Strength → Sparse infill density', sparse_infill_pattern: 'Strength → Sparse infill pattern',
  enable_support: 'Support → Enable support', support_type: 'Support → Type', support_style: 'Support → Style',
  support_threshold_angle: 'Support → Threshold angle', support_on_build_plate_only: 'Support → On build plate only',
  support_top_z_distance: 'Support → Advanced → Top Z distance',
  brim_type: 'Others → Brim type', brim_width: 'Others → Brim width', reduce_crossing_wall: 'Others → Avoid crossing wall',
  ironing_type: 'Quality → Ironing type', elefant_foot_compensation: 'Quality → Elephant foot compensation',
  xy_hole_compensation: 'Quality → X-Y hole compensation', xy_contour_compensation: 'Quality → X-Y contour compensation',
  nozzle_temperature: 'Filament → Nozzle (other layers)', nozzle_temperature_initial_layer: 'Filament → Nozzle (initial layer)',
  hot_plate_temp: 'Filament → Bed (Textured PEI / Hot plate)', hot_plate_temp_initial_layer: 'Filament → Bed, initial layer',
  textured_plate_temp: 'Filament → Bed (Textured PEI)', fan_min_speed: 'Filament → Cooling → Fan min speed',
  fan_max_speed: 'Filament → Cooling → Fan max speed', slow_down_layer_time: 'Filament → Cooling → Layer time (slow down)',
  close_fan_the_first_x_layers: 'Filament → Cooling → No cooling for the first', filament_type: 'Filament → Type',
};
const KEY_VALUES = ['layer_height', 'initial_layer_print_height', 'wall_loops', 'top_shell_layers', 'bottom_shell_layers',
  'sparse_infill_density', 'sparse_infill_pattern', 'seam_position', 'enable_support', 'brim_type', 'brim_width',
  'elefant_foot_compensation', 'xy_hole_compensation', 'reduce_crossing_wall', 'nozzle_temperature',
  'nozzle_temperature_initial_layer', 'hot_plate_temp', 'textured_plate_temp', 'fan_min_speed', 'fan_max_speed',
  'slow_down_layer_time', 'filament_type'];
const show = (v) => (Array.isArray(v) ? v.join(', ') : String(v));
const same = (a, b) => show(a).trim() === show(b).trim();

function gcodeConfig(g) {
  const cfg = {};
  const i = g.indexOf('; CONFIG_BLOCK_START'), j = g.indexOf('; CONFIG_BLOCK_END');
  const block = i >= 0 && j > i ? g.slice(i, j) : g.slice(0, 200000);
  for (const line of block.split('\n')) {
    const m = line.match(/^; ([a-z0-9_]+) = (.*)$/);
    if (m) cfg[m[1]] = m[2].trim();
  }
  return cfg;
}
// G-code writes arrays as "a,b" and percents as "25%"
const gEq = (want, got) => got !== undefined && show(want).replace(/\s/g, '') === String(got).replace(/\s/g, '');

function stlHeight(f) {
  const b = fs.readFileSync(f);
  if (b.length < 84) return 0;
  const n = b.readUInt32LE(80);
  if (84 + n * 50 !== b.length) return null;           // ASCII STL: not measured
  let lo = Infinity, hi = -Infinity;
  for (let t = 0; t < n; t++) for (let v = 0; v < 3; v++) {
    const z = b.readFloatLE(84 + t * 50 + 12 + v * 12 + 8);
    if (z < lo) lo = z; if (z > hi) hi = z;
  }
  return hi - lo;
}

// ---- main -------------------------------------------------------------------
export async function plates(specFile, { BAMBU, SYS, gate }) {
  if (!BAMBU || !SYS) { console.error('Bambu Studio or its presets not found: set bambu_studio / bambu_presets in config.yaml'); return 3; }
  specFile = path.resolve(specFile);
  const root = path.dirname(specFile);
  const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
  const rel = (p) => path.resolve(root, p);
  const out = rel(spec.out || '.');
  const title = spec.title || path.basename(specFile, '.json');
  const tag = (spec.tag || title).replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 30);
  const machineName = spec.machine || 'Bambu Lab P1S 0.4 nozzle';
  const processName = spec.process || '0.20mm Standard @BBL X1C';
  const filamentName = spec.filament || 'Bambu PLA Basic @BBL P1S 0.4 nozzle';

  // gate first: no project file for parts that were never validated
  const toMeasure = [];
  for (const d of spec.gate || []) {
    const g = gate(rel(d));
    if (!g.ok) { console.error(`GATE CLOSED for ${d}: ${g.why}. Validate first; no project files written.`); return 3; }
    const meas = Object.keys((g.rep && g.rep.measure) || {});
    if (meas.length) toMeasure.push(`${d}: ${meas.join('; ')}`);
  }
  fs.mkdirSync(out, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cadkit-plates-'));
  const sheet = [`# Print settings: ${title}`, '',
    `Printer **${machineName}**, process **${processName}**, filament **${filamentName}** (Bambu system presets, plus the changes below).`,
    `Built ${new Date().toISOString().slice(0, 16).replace('T', ' ')} by \`cadkit plates\`. Gate open for: ${(spec.gate || []).join(', ') || '(none listed)'}.`, '',
    ...(toMeasure.length ? ['**Still to measure (from the cadkit gate):** ' + toMeasure.join(' | '), ''] : []),
    '**How to use:** open each .3mf in Bambu Studio, choose *Open as project*, confirm the custom-preset notice ' +
    `(the presets are Bambu's own with only the listed values changed), press Slice, then compare with the tables below. ` +
    'The parts are already turned the right way up: do not rotate them. If Studio offers to repair a mesh, decline and say so.', ''];
  let bad = 0;

  for (const [pi, plate] of spec.plates.entries()) {
    const name = plate.name || `Plate ${pi + 1}`;
    const pw = path.join(work, `p${pi + 1}`);
    fs.mkdirSync(pw, { recursive: true });
    const m = flatPreset(SYS, 'machine', machineName, {}, machineName, tag);
    const pr = flatPreset(SYS, 'process', processName, plate.process, machineName, tag);
    const fi = flatPreset(SYS, 'filament', filamentName, plate.filament, machineName, tag);
    const files = { machine: path.join(pw, 'machine.json'), process: path.join(pw, 'process.json'), filament: path.join(pw, 'filament.json') };
    fs.writeFileSync(files.machine, JSON.stringify(m.flat, null, 1));
    fs.writeFileSync(files.process, JSON.stringify(pr.flat, null, 1));
    fs.writeFileSync(files.filament, JSON.stringify(fi.flat, null, 1));

    const stls = [], parts = [];
    for (const p of plate.parts) {
      const f = rel(p.stl);
      if (!fs.existsSync(f)) { console.error(`${name}: STL missing: ${p.stl}`); return 3; }
      const count = p.count ?? 1;
      for (let k = 0; k < count; k++) stls.push(f);
      parts.push({ ...p, file: f, count, base: path.basename(f, path.extname(f)), h: stlHeight(f) });
    }
    const args = ['--arrange', '1', '--orient', '0', '--load-settings', `${files.machine};${files.process}`,
      '--load-filaments', files.filament, '--outputdir', pw];
    const ex = spawnSync(BAMBU, [...args, '--export-3mf', 'raw.3mf', ...stls], { encoding: 'utf8', timeout: 15 * 60 * 1000 });
    const raw = path.join(pw, 'raw.3mf');
    if (!fs.existsSync(raw)) {
      const r = fs.existsSync(path.join(pw, 'result.json')) ? JSON.parse(fs.readFileSync(path.join(pw, 'result.json'), 'utf8')).error_string : '';
      console.error(`${name}: Bambu Studio wrote no project (exit ${ex.status}) ${r}`); return 3;
    }

    // short object names + per-part settings into model_settings.config
    const entries = readZip(fs.readFileSync(raw));
    const ms = entries.find((e) => e.name === 'Metadata/model_settings.config');
    let applied = 0, wanted = 0;
    if (ms) {
      let s = ms.data.toString('utf8');
      s = s.replace(/(<object id="\d+">\s*<metadata key="name" value=")[^"]*?([^"/\\]+)\.stl"/gi, '$1$2"');
      for (const p of parts) {
        const kv = Object.entries(p.settings || {});
        if (!kv.length) continue;
        const ins = kv.map(([k, v]) => `\n    <metadata key="${k}" value="${show(v)}"/>`).join('');
        const re = new RegExp(`(<object id="\\d+">\\s*<metadata key="name" value="${p.base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"/>\\s*<metadata key="extruder" value="\\d+"/>)`, 'g');
        wanted += p.count;
        s = s.replace(re, (mm) => { applied++; return mm + ins; });
      }
      ms.data = Buffer.from(s, 'utf8');
    }
    if (applied !== wanted) { console.error(`${name}: per-part settings reached ${applied} of ${wanted} objects`); bad++; }
    const file = path.join(out, `${name}.3mf`);
    fs.writeFileSync(file, writeZip(entries));

    // test-slice the finished project and verify
    const sw = path.join(pw, 'slice');
    fs.mkdirSync(sw, { recursive: true });
    spawnSync(BAMBU, ['--slice', '0', '--outputdir', sw, '--export-3mf', 'sliced.3mf', file], { encoding: 'utf8', timeout: 30 * 60 * 1000 });
    const rj = path.join(sw, 'result.json');
    const res = fs.existsSync(rj) ? JSON.parse(fs.readFileSync(rj, 'utf8')) : { return_code: -1, error_string: 'no result.json' };
    const pl = (res.sliced_plates || [])[0] || {};
    const checks = [];
    const chk = (ok, what, detail) => { checks.push(`| ${ok ? 'PASS' : 'FAIL'} | ${what} | ${detail} |`); if (!ok) bad++; };
    chk(res.return_code === 0, 'slices', res.error_string + (pl.warning_message ? ` - warning: ${pl.warning_message}` : ''));
    let gcfg = {};
    const sl = path.join(sw, 'sliced.3mf');
    if (fs.existsSync(sl)) {
      const ge = readZip(fs.readFileSync(sl)).find((e) => /Metadata\/plate_\d+\.gcode$/.test(e.name));
      if (ge) gcfg = gcodeConfig(ge.data.toString('utf8'));
      const sm = readZip(fs.readFileSync(sl)).find((e) => e.name === 'Metadata/model_settings.config');
      if (sm) {
        // Studio sorts the metadata keys when it saves, so look inside each <object> block
        const blocks = sm.data.toString('utf8').split('<object ').slice(1).map((b) => b.split('</object>')[0]);
        for (const p of parts) for (const [k, v] of Object.entries(p.settings || {})) {
          const n = blocks.filter((b) => b.includes(`<metadata key="name" value="${p.base}"/>`) &&
            b.includes(`<metadata key="${k}" value="${show(v)}"/>`)).length;
          chk(n >= p.count, `${p.base}: ${LABEL[k] || k} = ${show(v)}`, `on ${n} of ${p.count} in the sliced project`);
        }
      }
    }
    for (const [k, v] of [...Object.entries(plate.process || {}), ...Object.entries(plate.filament || {})]) {
      chk(gEq(v, gcfg[k]), `${LABEL[k] || k} = ${show(v)}`, `G-code says ${gcfg[k] ?? '(missing)'}`);
    }
    const objs = pl.objects || [];
    chk(objs.length === stls.length, 'every part is on the plate', `${objs.length} of ${stls.length}`);
    for (const o of objs) {
      const base = path.basename(String(o.name), '.stl').replace(/^.*[\\/]/, '');
      const p = parts.find((q) => q.base === base);
      if (p && p.h) chk(Math.abs(o.bbox.height - p.h) < 0.05, `${base} lies as exported (not rotated)`, `height ${o.bbox.height.toFixed(2)} vs STL ${p.h.toFixed(2)}`);
    }
    const min = Math.round((pl.total_predication || 0) / 60);
    const grams = ((pl.filaments || [])[0] || {}).total_used_g || 0;

    // sheet
    const diff = (base, flat, over) => Object.keys(over || {}).map((k) => `| ${LABEL[k] || k} | \`${k}\` | ${show(base[k] ?? 'Studio default')} | **${show(flat[k])}** |`);
    sheet.push(`## ${name}`, '', `File: \`${path.relative(root, file)}\`. Test slice: **${Math.floor(min / 60)} h ${min % 60} min, ${grams.toFixed(0)} g**.`, '',
      '| Part | Count | Own settings |', '|---|---|---|',
      ...parts.map((p) => `| ${p.base} | ${p.count} | ${Object.entries(p.settings || {}).map(([k, v]) => `${LABEL[k] || k} = ${show(v)}`).join('; ') || '-'} |`), '',
      '**Changed from the system presets** (whole plate):', '', '| Setting | Key | System preset | This plate |', '|---|---|---|---|',
      ...diff(pr.base, pr.flat, plate.process), ...diff(fi.base, fi.flat, plate.filament), '',
      '**Key values as the test slice used them** (read from the G-code):', '', '| Setting | Value |', '|---|---|',
      ...KEY_VALUES.filter((k) => gcfg[k] !== undefined).map((k) => `| ${LABEL[k] || k} | ${gcfg[k]} |`), '',
      '**Checks:**', '', '| | Check | Result |', '|---|---|---|', ...checks, '');
    console.log(`${name}: ${path.relative(process.cwd(), file)}  ${min} min, ${grams.toFixed(0)} g, ${checks.filter((c) => c.startsWith('| FAIL')).length} FAIL`);
  }
  sheet.push('## Not covered', '',
    '- Time and grams are the slicer\'s estimate with these presets; your filament preset (if you switch) changes them.',
    '- The slicer does not judge whether a part needs support: that is cadkit\'s `self-supporting` check.',
    '- Fits, function and anything the cadkit report lists as not verified.', '');
  const sp = path.join(out, `${spec.sheet || 'PRINT_SETTINGS'}.md`);
  fs.writeFileSync(sp, sheet.join('\n'));
  console.log(`sheet: ${sp}`);
  fs.rmSync(work, { recursive: true, force: true });
  return bad ? 1 : 0;
}
