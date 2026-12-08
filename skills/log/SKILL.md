---
name: log
description: Keep the maker project's logbook (logbok/YYYY-MM.md in the project root, one file per month, a time on every line) - decisions with their reasons, measured values, problems and their fixes, what was done, parts bought and printed - and answer "what did we do last time?", "where was I?", "when did we decide X?", "vad gjorde vi sist?", "när bestämde vi...?", "vad mätte jag?", "what's still broken?". Use WITHOUT being asked whenever a decision is made in a CAD / Arduino / 3D-print / electronics project that will run for days or longer (an option chosen, a dimension, part, material or method fixed, something dropped or postponed), when the user reports a result or a measurement, says something broke or got fixed, finishes a work session, or returns after a break; also when the user runs /log or the logbook Stop hook asks for it.
model: sonnet
---

# /log: the project's logbook

Projects last weeks or months. The logbook keeps what happened between sessions and
*when*: decisions and why, readings, problems tried and solved, what was printed and
bought. `project.yaml` (if the project has one) holds the current truth; the logbook
holds the history. Write entries in the language the user writes in.

## Where

`<project root>/logbok/`, one file per month (`2026-12.md`), a `## 2026-12-08 tisdag`
heading per day and one line per entry with the time:

```
- 14:32 **decided** (v3) Locket fästs med magneter. *Varför:* skruvar syns utifrån. *I stället för:* M3-skruvar, snäppfästen
```

The tag in brackets is the project's phase (project.yaml) or its newest `vN` folder.
The project root is the nearest folder with a `logbok/`, else with `project.yaml`, else the
git root. A new project gets its `logbok/` (with a README explaining the format) on the
first entry; if the root found is wrong, pass `--dir <project folder>` once and it sticks,
since the folder then exists.

`<skill dir>` below is this skill's base directory, shown when the skill loads.

```
node <skill dir>/logbook.mjs add "what happened" --kind <kind> [--why "..."] [--instead "..."] [--dir <folder>]
node <skill dir>/logbook.mjs add "..." --at 2026-09-27 [--tag v5]   # written afterwards: sorted into its day, time --:--, marked (i efterhand)
node <skill dir>/logbook.mjs show [--last 30] [--kind decided]      # latest entries + open problems
node <skill dir>/logbook.mjs root                                    # which folder would be used
```

In a project with `project.yaml`, `projkit.mjs log <project> "text" --kind <kind>` writes to
the same logbook (and with `--kind bought --item <id>` also books the purchase in the inventory).

Kinds: `note` · `done` · `measured` · `problem` · `fixed` · `decided` · `bought` · `printed`
(Swedish aliases work too: beslut, mätt, löst, klart, köpt, utskrivet, notis).

## What to log, without being asked

- **decided**: every project decision the moment it is made: what was chosen, `--why`,
  and `--instead` what was rejected. Decisions are what is hardest to reconstruct later.
  Also a decision *not* to do something ("skip the lid until the bench test"). In a
  project with `project.yaml`, also write it in `decisions`. Don't ask before logging.
- **measured**: every number from the real world, with units and conditions
  ("TT shaft 5.7 across the flats, 3.9 across the D").
- **problem** and **fixed**: what went wrong, then what fixed it, using the same
  key words, so `show` can tell which problems are still open.
- **done**: plan steps finished, versions released ("v16 exported, cad-review READY").
- **printed** (part, material, grams, settings that mattered) and **bought** (part, shop, price).
  Filament used: `inv.mjs adjust <filament id> -<grams>` (inventory skill).

One fact per entry, short, specific. Never log guesses as measurements, never invent a
time: log something that happened earlier with `--at <date>` (time `--:--` unless known,
marked *(i efterhand)*, tagged with `--tag` of the version it belonged to, not today's).

A Stop hook (`hooks/decision_reminder.mjs`) notices decision words in the user's messages
and answered AskUserQuestions and asks for this when nothing was logged; logging as you
go keeps it quiet.

## When the user comes back

The session start hook shows the latest decisions, the last entry and open problems. For
"where was I?": read `show --last 30` (and `projkit status` and the plan if there is a
project.yaml), then answer with what was done last, what is open, and the next step, in
three or four lines. For "when did we decide X?": `show --kind decided --last 200` or grep
`logbok/`.

## At the end of a work session

Log what was done and anything left half-finished (a `note`: "pump wired, not
tested yet"). Update `next_step` in `project.yaml` if there is one.
