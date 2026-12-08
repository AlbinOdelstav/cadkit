---
name: print-settings
description: Produce ready-to-open Bambu Studio project files (.3mf, one per plate, settings already in them, test-sliced and checked) plus a settings sheet for a set of STLs — plate split, global settings, per-object overrides and hardware list. Use when the user asks for print settings, slicer settings, "how do I print this", or is about to send parts to a Bambu printer.
model: sonnet
---

# /print-settings — Bambu Studio sheet

`<skill dir>` below is this skill's base directory, shown when the skill loads.

The values below are for a **Bambu Lab P1S, 0.4 mm nozzle, PLA**; if the
user's CLAUDE.md or project names another printer, nozzle or material, adjust
them and say so. Produce the sheet from
the *current build output*, never from memory — which parts need support and
how big they are changes every rebuild.

## Gate first (no exceptions)

Run `node <skill dir>/../cad-validation/cadkit/cadkit.mjs gate <version folder>`.
If it says **GATE CLOSED**, stop: tell the user why (the reason line) and run
`cadkit.mjs validate` first, or report the FAILs. Do not produce a settings
sheet for STLs that were never validated or changed since. If the gate is
open but lists "Still to measure", say so at the top of the sheet.
Optionally run `cadkit.mjs slice <folder>` for time and grams per part
(`validation/slice/slice.md`). The CLI uses Bambu's system presets, so give
the times as estimates.

## Gather first

1. **Find the STLs** (usually `<version>/test/stl/` or `<version>/machine/stl/`).
2. **Read the build report** (`test/build_report.txt`) for the OVERHANGS
   section — that says which parts need support and why. If there is no
   report, run the build script. Do not guess.
3. **Sizes and weights** come from the report's PRINTABILITY and SOLID SANITY
   sections.
4. **Screw sizes** come from the report's fastener-length checks, not habit.

## Split into plates by support requirement

Support is per-plate in practice — per-object overrides are fiddly and easy to
get wrong. So:

- **Plate 1:** the parts needing support
- **Plate 2:** everything else

If nothing needs support, one plate.

## The settings

State **Expert mode** up front — Ironing and Support→Advanced are hidden
otherwise, which is an easy way to miss a setting.

**Plate with supports**

| Tab → group | Setting | Value |
|---|---|---|
| Quality | Layer height | 0.20 mm |
| Strength | Wall loops | 4 |
| Strength | Sparse infill density | 25 % |
| Strength | Sparse infill pattern | Gyroid |
| Support | Enable support | ON |
| Support | Type | Normal (auto) |
| Support | Style | Snug |
| Support | Threshold angle | 45° |
| Support | On build plate only | **OFF** if the overhang is internal |
| Support → Advanced | Top Z distance | 0.2 mm |

**Plate without**

Same, but supports OFF and 3 walls. Add these when the plate holds small
parts (under ~40 mm), because heat soak costs more than stringing does:

| Tab → group | Setting | Value |
|---|---|---|
| Filament | Nozzle temp | 205 °C |
| Filament | Fan | 100 % |
| Filament → Cooling | Min layer time | 8 s |
| Others | Avoid crossing wall | ON |

**Per-object overrides** only where the geometry demands it — e.g. a rotating
part gets 4 walls and seam *Back* (Studio's name; PrusaSlicer says Rear) to
keep the seam off a sealing face, or a part with a small first layer gets its
own brim (Others → Brim type *Outer brim only*, 3 mm) while the plate has none.

## Build the project files (do this, don't make the user click)

The user should not import STLs and set values by hand. Write the plates and
settings above into a `plates.json` next to the parts and run

```
node <skill dir>/../cad-validation/cadkit/cadkit.mjs plates path/to/plates.json
```

(format in the header of `cadkit/plates.mjs`). Keys are Bambu's own setting
keys (`wall_loops`, `sparse_infill_density` "25%", `sparse_infill_pattern`,
`enable_support` "0"/"1", `brim_type` no_brim / outer_only, `brim_width`,
`reduce_crossing_wall`, `seam_position` back; filament values are lists,
`nozzle_temperature` ["205"], `fan_min_speed`, `fan_max_speed`,
`slow_down_layer_time`). Per-part values go under the part's `settings`;
list every gate folder under `gate`.

It refuses if a gate is closed. For each plate it writes `<name>.3mf`
(presets flattened from Bambu's system presets plus your changes, parts
arranged, never rotated), test-slices it, and checks that every value reached
the G-code / project, that every part is on the plate and lies as exported.
It writes a sheet (`sheet` in the json, default PRINT_SETTINGS.md) with time
and grams, every change against the system preset, and the key values read
back from the G-code. Exit 1 = a check failed: fix the json, don't hand the
user a file that failed.

Then give the user, in their language: the .3mf paths, time and grams, the
table of changes (so they can compare with what Studio shows), the per-part
settings, the hardware list, the fit checks and what is not covered. Tell
them: *Open as project*, confirm the custom-preset notice (Bambu's own G-code,
only the listed values changed; don't tick "Don't show again"), Slice.
If they use another filament than Bambu PLA Basic, set `filament` in the json
to their system preset name, or tell them which values to re-check.

## Always include

- **"All STLs are pre-rotated — do not rotate them."** The build poses them.
- **"If the slicer offers to repair a mesh, decline."** The build checks
  watertightness; a repair prompt means something is wrong.
- **Hardware list** with the screw lengths from the report.
- **Post-print fit checks** for any running fit, and which part to reprint
  with what X-Y compensation if it is tight or loose.

## Say what is not covered

End with what the settings cannot guarantee — an untested mechanism, an
assumed dimension. "All checks pass" reads as "safe to print", and filament has
been lost to that before.
