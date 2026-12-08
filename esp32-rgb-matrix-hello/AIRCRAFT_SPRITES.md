# Aircraft sprite reference

The complete fallback art library lives in
[`assets/aircraft-sprites/`](assets/aircraft-sprites/). It contains exactly
sixteen editable **33×33px** PNGs. Every silhouette is top-down with the nose
pointing up. Pure white means a lit LED; pure black means transparent/off.
Keep the canvas exactly 33×33 and use no anti-aliasing, greyscale, padding, or
resizing.

[`assets/aircraft-type-sprites.json`](assets/aircraft-type-sprites.json) is
the complete source of truth for assigning an incoming **exact ICAO type
designator** to one of these sprites. It is deliberately not a prefix or
substring matcher: an unfamiliar code gets the neutral globe rather than a
plausible but incorrect aircraft. The build-time generator converts it to the
small PROGMEM table consumed by the firmware.

The JSON may also contain exact, documented feed aliases such as `738M` or
`738W`. They are not inferred at runtime: each is intentionally listed beside
its canonical type so winglet, combi, and feed-specific suffixes still resolve
to the same silhouette.

## Categories

1. `single_engine_private` — Cirrus Vision Jet
2. `single_engine_prop` — Cessna Caravan/piston singles, Piper, Cirrus and Diamond
3. `twin_engine_private` — Citation, Challenger, Gulfstream, Learjet and similar jets
4. `twin_engine_prop` — Dash 8, ATR, Saab, Beech and other commuter twins
5. `four_engine_prop` — C-130, P-3, DHC-7 and similar four-prop aircraft
6. `twin_engine_jet` — conventional wing-mounted commercial jets
7. `twin_engine_jet_rear_mounted` — CRJ/Embraer/DC-9 family and trijets
8. `quad_engine_jet` — 747, A340, A380, Il-96, An-124/An-225 and C-5
9. `single_rotor_helicopter` — conventional helicopter
10. `dual_rotor_helicopter` — Chinook/Sea Knight-style tandem rotor helicopter
11. `stratofortress` — B-52-style strategic bomber
12. `osprey` — V-22/CV-22 tiltrotor
13. `glider` — sailplane
14. `b2_dorito` — B-2 flying wing
15. `fighter_jet` — generic fast military jet
16. `balloon` — balloon

At this size, engine count, rotor layout, and broad wing geometry are more
useful than model-specific detail. One-pixel propeller discs are deliberately
preserved on turboprops.

## Edit and import

Open the individual PNGs in a pixel/sprite editor, edit them in place, then
regenerate the firmware masks:

```bash
cd /Users/cameronhildebrandt/Desktop/LED\ Plane\ Display/esp32-rgb-matrix-hello
python3 tools/png_to_aircraft_sprites.py assets/aircraft-sprites include/aircraft_sprites.h
python3 tools/json_to_aircraft_type_sprites.py assets/aircraft-type-sprites.json include/aircraft_type_sprites.h
```

To restore the editable PNGs from the compiled source:

```bash
python3 tools/aircraft_sprites_to_png.py include/aircraft_sprites.h assets/aircraft-sprites
```

You can send me any edited PNGs, or the whole `assets/aircraft-sprites` folder,
and I can import, build, and flash them.
