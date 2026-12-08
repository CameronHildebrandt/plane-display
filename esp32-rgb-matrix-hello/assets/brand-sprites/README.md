# Editable brand logos

Edit the transparent, full-colour PNGs in this folder. The filenames are used
by the neighbouring `brand-sprites.json` catalog, for example:

```json
"WJA": {"fullName": "WestJet", "brandColor": "#00AAA6", "logo": "westjet.png"},
"WS": {"fullName": "WestJet", "brandColor": "#00AAA6", "logo": "westjet.png"}
```

PNG artwork must be 32×32 or 33×33 pixels. Alpha transparency and all RGB
colours are preserved; the 33×33 format can use the extra pixel for a centred
design. Give each callsign prefix its own row; multiple rows may share a PNG.
Add `tailNumbers` for aircraft whose registration should take priority over
their callsign.

For a group that has no callsign prefix, start its key with `@`, such as
`"@AHS"`. These reserved keys are matched **only** through `tailNumbers` and
cannot claim airline codes. You can add as many such groups as
needed; regular airline codes such as `"AHS"` remain available separately.

PlatformIO regenerates `include/brand-sprites/<same-name>.h` and
`include/brand_sprites.h` from the JSON and PNGs before a firmware build.
The display stores these compact compiled sprites in flash; it does not load
PNG or JSON files. Install Pillow (`python3 -m pip install Pillow`) if needed.
To regenerate and verify the files without building the firmware, run:

```sh
python3 tools/generate_brand_sprites.py
python3 tools/test_brand_sprites.py
```

Run those commands from the `esp32-rgb-matrix-hello` directory.
