// Project log for `projkit log` and the session-start hook. Writes to the project's logbook
// (logbok/YYYY-MM.md next to project.yaml, see skills/log/logbook.mjs); an older single-file
// LOG.md is still read, first, so its history and open problems keep showing.
import path from 'node:path';
import * as LB from '../../log/logbook.mjs';

export const KINDS = LB.KINDS;
export const openProblems = LB.openProblems;

const root = (projectFile) => path.dirname(path.resolve(projectFile));

export function logFile(projectFile, when = new Date()) { return LB.monthFile(root(projectFile), when); }

export function append(projectFile, p, text, kind = 'note', when = new Date()) {
  return LB.append(root(projectFile), text, { kind, tag: p && p.phase ? p.phase : undefined, when });
}

export function entries(projectFile) {
  return LB.entries(root(projectFile), path.join(root(projectFile), 'LOG.md'));
}
