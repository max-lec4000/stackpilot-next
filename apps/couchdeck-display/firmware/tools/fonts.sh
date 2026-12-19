#!/bin/bash
# Schriften mit Umlauten und LVGL-Symbolen erzeugen (lv_font_conv, läuft in der Test-VM). Aufruf aus firmware/.
set -euo pipefail
LV=.pio/libdeps/cyd/lvgl/scripts/built_in_font
TXT=0x20-0x7E,0xA0-0xFF,0x2013,0x2014,0x2018,0x2019,0x201A,0x201C,0x201D,0x201E,0x2022,0x2026,0x20AC
SYM=61444,61441,61448,61451,61452,61453,61457,61459,61461,61465,61468,61473,61478,61479,61480,61502,61507,61512,61515,61516,61517,61521,61522,61523,61524,61543,61544,61550,61552,61553,61556,61559,61560,61561,61563,61587,61589,61636,61637,61639,61641,61664,61671,61674,61683,61724,61732,61787,61931,62016,62017,62018,62019,62020,62087,62099,62212,62189,62810,63426,63650
conv() { npx --yes lv_font_conv@1.5.2 --no-compress --no-prefilter --bpp 4 --format lvgl --lv-include lvgl.h "$@"; }
conv --size 14 --font $LV/Montserrat-Medium.ttf -r $TXT --font $LV/FontAwesome5-Solid+Brands+Regular.woff -r $SYM -o src/cd14.c
conv --size 18 --font $LV/Montserrat-Medium.ttf -r $TXT --font $LV/FontAwesome5-Solid+Brands+Regular.woff -r $SYM -o src/cd18.c
conv --size 26 --font $LV/Montserrat-Medium.ttf -r 0x20-0x7E,0xC4,0xD6,0xDC,0xE4,0xF6,0xFC,0xDF --font $LV/FontAwesome5-Solid+Brands+Regular.woff -r $SYM -o src/cd26.c
conv --size 40 --font $LV/Montserrat-Medium.ttf -r "0x25,0x2D,0x30-0x3A,0x20" -o src/cd40.c
ls -l src/cd*.c
