# -*- coding: utf-8 -*-
"""Test design 4: a round tube swept along a helix (makePipeShell).

Its faces are B-splines, and Shape.BoundBox bounds their control points: for
this tube it is 2 mm too low in z and 4 mm too tall. Up to 1.13.0 the print
pose was dropped with that loose box, so the STL floated above the bed and
"STL matches the CAD model" compared the tight mesh box with the loose one
and FAILed (found 2026-12-05 on a coil coupler swept like this).

    "C:/Program Files/FreeCAD 1.1/bin/freecadcmd.exe" tests/helix_tube/build.py
-> tests/helix_tube/out/clean/ (cadkit.yaml, parts/, stl/)
"""
import os, sys

_RAN = globals().get("_HELIXTUBE_RAN", False)
_HELIXTUBE_RAN = True

import yaml
import Part

HERE = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else \
    os.path.join(os.getcwd(), "tests", "helix_tube")
KIT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, KIT)
from lib.export import export_part
from lib import geom

R, PITCH, ARC, TUBE_R = 9.0, 10.0, 130.0, 2.3     # like the coil coupler


def tube():
    w = Part.Wire(Part.makeHelix(PITCH, PITCH * ARC / 360.0, R))
    e = w.Edges[0]
    prof = Part.Wire(Part.makeCircle(TUBE_R, e.valueAt(e.FirstParameter), e.tangentAt(e.FirstParameter)))
    ps = Part.BRepOffsetAPI.MakePipeShell(w)
    ps.setFrenetMode(True)
    ps.add(prof)
    ps.build()
    ps.makeSolid()
    return Part.Solid(ps.shape().Shells[0]) if not ps.shape().Solids else ps.shape().Solids[0]


def main():
    d = os.path.join(HERE, "out", "clean")
    s = tube()
    lb, tb = s.BoundBox, geom.tight_bbox(s)       # the same box the validator uses
    # the test only means something if the loose box really is off
    assert lb.ZLength - tb.ZLength > 1.0, "helix tube box is not loose - test is void"
    entries = [export_part(s, "Tube", d)]
    man = dict(
        project="cadkit-test-helix-tube", version="v1", material="PLA", printer="Bambu Lab P1S 0.4",
        purpose="A tube swept along a helix: B-spline faces whose BoundBox is loose.",
        sources=["../../build.py"], parts=entries, components="none", contacts="none",
        fasteners="none", fits="none", access="none", motions="none")
    with open(os.path.join(d, "cadkit.yaml"), "w", encoding="utf-8") as fh:
        yaml.safe_dump(man, fh, sort_keys=False)


if not _RAN:
    main()
