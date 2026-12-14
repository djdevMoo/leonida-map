# Road graph report

Built by `pnpm graph` from fbritoferreira/gta6@7b56ff30c9e0 roads.json. Snap radius 0.5 units,
geometry simplified to 0.02 units. Lines that only cross mid-segment are never joined.

| | |
| --- | --- |
| Road lines | 6306 |
| Line ends | 12612 |
| Ends already shared exactly | 2529 (20.1%) |
| Snapped to a vertex | 7842 (62.2%) |
| Snapped onto a segment (split it) | 482 (3.8%) |
| …of those, joined by the careful second pass (≤ 0.75, straight ahead, no highways) | 107 (0.8%) |
| Left loose (dead ends) | 1759 (13.9%) |
| Left loose by data/no-junction.json | 0 |
| Nodes / edges | 10946 / 14411 |
| Points in / out | 231030 / 95600 |
| Connected pieces | 161; the largest holds 93.3% of nodes |
| graph.bin | 252.8 KB, 182.2 KB gzipped |

## Joins to review near "Under the bridge" spots

A loose end joined onto a different kind of road within 2 units of an upstream "Under the bridge" location. Some
of these may be a road passing under another one. Add wrong ones to `data/no-junction.json`.

| Bridge spot | Distance | Join | At |
| --- | --- | --- | --- |
| Under the Bridge: North Leonard County Overpass (`under-the-bridge-017`) | 0.10 | main end → highway (vertex) | 468.75, 318.51 |
| Under the Bridge: Raceway Overpass North (`under-the-bridge-094`) | 0.16 | street end → highway (vertex) | 314.08, 446.26 |
| Under the Bridge: Macalister Gold Mine (`under-the-bridge-006`) | 0.17 | street end → highway (vertex) | 404.21, 280.15 |
| Under the Bridge: Gellhorn International Raceway (`under-the-bridge-081`) | 0.20 | main end → street (vertex) | 315.31, 432.80 |
| Under the Bridge: Belville East Overpass (`under-the-bridge-076`) | 0.20 | main end → highway (vertex) | 511.70, 425.16 |
| Under the Bridge: Raceway Overpass East (`under-the-bridge-079`) | 0.21 | main end → highway (vertex) | 330.00, 426.45 |
| Under the Bridge: West Kalaga Overpass South (`under-the-bridge-011`) | 0.26 | street end → highway (vertex) | 375.34, 289.07 |
| Under the Bridge: Raceway Parking (`under-the-bridge-095`) | 0.27 | street end → main (vertex) | 307.52, 446.56 |
| Under the Bridge: Raceway Parking (`under-the-bridge-095`) | 0.27 | street end → main (vertex) | 307.16, 446.93 |
| Under the Bridge: Macalister Gold Mine (`under-the-bridge-006`) | 0.28 | minor end → highway (vertex) | 404.07, 280.46 |
| Under the Bridge: Waning Sands Overpass (`under-the-bridge-032`) | 0.28 | street end → highway (vertex) | 506.49, 353.26 |
| Under the Bridge: Belville East Railroad (`under-the-bridge-072`) | 0.28 | main end → highway (vertex) | 501.16, 422.31 |
| Under the Bridge: Raceway Overpass East (`under-the-bridge-079`) | 0.30 | main end → highway (vertex) | 330.45, 426.23 |
| Under the Bridge: West Vice-Dale County North (`under-the-bridge-143`) | 0.33 | street end → highway (vertex) | 419.79, 505.58 |
| Under the Bridge: East Lummox County Overpass (`under-the-bridge-008`) | 0.36 | street end → highway (vertex) | 473.34, 282.44 |
| Under the Bridge: Interstate 297 Overpass (`under-the-bridge-002`) | 0.40 | highway end → street (vertex) | 461.88, 277.88 |
| Under the Bridge: Raceway Overpass South (`under-the-bridge-116`) | 0.45 | street end → highway (vertex) | 312.77, 473.27 |
| Evergreen Mall Bridge (`under-the-bridge-060`) | 0.50 | minor end → street (vertex) | 506.46, 403.60 |
| Under the Bridge: Caledonia Boulevard (`under-the-bridge-088`) | 0.51 | minor end → main (vertex) | 472.67, 439.44 |
| Under the Bridge: Belville East Overpass (`under-the-bridge-076`) | 0.52 | street end → main (vertex) | 512.27, 425.56 |
| SND Station Footbridge (`under-the-bridge-169`) | 0.58 | street end → highway (vertex) | 374.79, 572.42 |
| Under the Bridge: Raceway Overpass South (`under-the-bridge-116`) | 0.59 | main end → highway (vertex) | 313.75, 473.19 |
| Under the Bridge: Richard Barebone Overpass West (`under-the-bridge-022`) | 0.60 | highway end → street (vertex) | 496.27, 333.08 |
| Under the Bridge: Belville East Railroad (`under-the-bridge-072`) | 0.64 | main end → highway (vertex) | 500.28, 422.06 |
| Under the Bridge: Interstate 297 Overpass (`under-the-bridge-002`) | 0.64 | highway end → street (vertex) | 461.39, 277.30 |
| Under the Bridge: County Route 62 (`under-the-bridge-078`) | 0.68 | street end → highway (segment) | 447.25, 425.39 |
| Under the Bridge: Kalaga River (`under-the-bridge-024`) | 0.70 | minor end → street (vertex) | 426.21, 336.58 |
| Under the Bridge: Macalister Gold Mine (`under-the-bridge-006`) | 0.71 | minor end → highway (vertex) | 404.83, 279.83 |
| Under the Bridge: Raceway Overpass South (`under-the-bridge-116`) | 0.72 | street end → highway (vertex) | 313.11, 472.69 |
| Under the Bridge: Belville Canal South (`under-the-bridge-070`) | 0.72 | minor end → street (vertex) | 445.42, 420.71 |
| Under the Bridge: Belville East Railroad (`under-the-bridge-072`) | 0.73 | street end → highway (vertex) | 501.63, 422.17 |
| Graffiti Bridge (`under-the-bridge-052`) | 0.76 | street end → minor (vertex) | 354.41, 388.84 |
| Under the Bridge: Raceway Overpass East (`under-the-bridge-079`) | 0.78 | main end → street (vertex) | 329.50, 426.06 |
| Under the Bridge: West Kalaga Overpass West (`under-the-bridge-019`) | 0.78 | highway end → street (vertex) | 352.50, 322.50 |
| Under the Bridge: Caledonia Boulevard (`under-the-bridge-088`) | 0.81 | minor end → main (vertex) | 472.96, 440.71 |
| Under the Bridge: Balsero Overpass East (`under-the-bridge-115`) | 0.83 | main end → street (vertex) | 449.33, 472.46 |
| Under the Bridge: Raceway Overpass South (`under-the-bridge-116`) | 0.85 | minor end → highway (vertex) | 313.95, 473.81 |
| Under the Bridge: East Lummox County Overpass (`under-the-bridge-008`) | 0.87 | street end → highway (vertex) | 473.45, 281.93 |
| Under the Bridge: Waning Sands Central (`under-the-bridge-051`) | 0.89 | street end → highway (vertex) | 516.25, 386.65 |
| Under the Bridge: Raceway Overpass South (`under-the-bridge-116`) | 0.89 | street end → highway (vertex) | 313.83, 472.77 |
| Under the Bridge: Caprice City Canal (`under-the-bridge-155`) | 0.90 | street end → main (vertex) | 380.84, 530.47 |
| Under the Bridge: Belville East Overpass (`under-the-bridge-076`) | 0.91 | main end → highway (vertex) | 511.04, 424.91 |
| Graffiti Bridge (`under-the-bridge-052`) | 0.93 | minor end → street (vertex) | 354.50, 388.69 |
| Under the Bridge: West Mall Drive (`under-the-bridge-055`) | 0.94 | minor end → street (vertex) | 496.53, 394.06 |
| Under the Bridge: Vineyard Drive West (`under-the-bridge-096`) | 0.94 | street end → main (vertex) | 555.97, 448.66 |
| Under the Bridge: Tisha-Wocka Flea Market Central (`under-the-bridge-127`) | 0.95 | street end → highway (vertex) | 420.06, 484.66 |
| Under the Bridge: Interstate 297 Overpass (`under-the-bridge-002`) | 0.95 | highway end → street (vertex) | 461.31, 278.16 |
| Under the Bridge: Raceway Overpass Central (`under-the-bridge-110`) | 0.96 | highway end → main (vertex) | 313.08, 463.88 |
| Under the Bridge: Raceway Overpass South (`under-the-bridge-116`) | 0.99 | street end → highway (vertex) | 313.73, 472.56 |
| Under the Bridge: Macalister River Central (`under-the-bridge-004`) | 1.00 | minor end → street (vertex) | 435.88, 278.20 |
| Under the Bridge: Seabell Avenue (`under-the-bridge-162`) | 1.06 | street end → main (vertex) | 408.01, 549.88 |
| SND Station Footbridge (`under-the-bridge-169`) | 1.10 | street end → highway (vertex) | 375.48, 573.79 |
| Under the Bridge: Emory Avenue (`under-the-bridge-188`) | 1.15 | street end → minor (vertex) | 447.67, 609.04 |
| Under the Bridge: Downtown Southeast (`under-the-bridge-156`) | 1.16 | street end → main (vertex) | 495.72, 534.10 |
| Under the Bridge: Leonida Canal Southeast (`under-the-bridge-114`) | 1.16 | minor end → street (vertex) | 426.55, 472.25 |
| Under the Bridge: Gellhorn International Raceway (`under-the-bridge-081`) | 1.16 | highway end → street (vertex) | 314.60, 433.53 |
| Under the Bridge: Raceway Parking (`under-the-bridge-095`) | 1.21 | minor end → street (vertex) | 308.52, 446.35 |
| Under the Bridge: Interstate 297 Overpass (`under-the-bridge-002`) | 1.21 | highway end → street (vertex) | 461.77, 278.69 |
| Under the Bridge: Gellhorn International Raceway (`under-the-bridge-081`) | 1.22 | street end → highway (vertex) | 314.77, 431.50 |
| Under the Bridge: Raceway Parking (`under-the-bridge-095`) | 1.22 | street end → main (vertex) | 307.91, 445.69 |
| Under the Bridge: Belville East Overpass (`under-the-bridge-076`) | 1.23 | street end → main (vertex) | 513.05, 425.64 |
| SND Station Footbridge (`under-the-bridge-169`) | 1.27 | highway end → street (vertex) | 374.75, 573.84 |
| Under the Bridge: Raceway Overpass South (`under-the-bridge-116`) | 1.27 | minor end → highway (vertex) | 313.74, 472.25 |
| Under the Bridge: Macalister Gold Mine (`under-the-bridge-006`) | 1.27 | minor end → highway (vertex) | 404.80, 279.13 |
| Under the Bridge: North Gellhorn Overpass (`under-the-bridge-061`) | 1.28 | highway end → main (vertex) | 349.63, 406.56 |
| Under the Bridge: Breakwater Quarry (`under-the-bridge-160`) | 1.30 | street end → main (vertex) | 371.07, 542.50 |
| Under the Bridge: Tish-Wocka Flea Market West (`under-the-bridge-128`) | 1.32 | street end → highway (vertex) | 418.98, 487.12 |
| Under the Bridge: Vineyard Drive West (`under-the-bridge-096`) | 1.32 | street end → main (vertex) | 556.38, 447.97 |
| Under the Bridge: West Kalaga Overpass West (`under-the-bridge-019`) | 1.32 | street end → highway (vertex) | 352.08, 324.31 |
| North Kalaga Bridge (`under-the-bridge-007`) | 1.35 | minor end → street (vertex) | 429.58, 279.06 |
| Under the Bridge: Gellhorn International Raceway (`under-the-bridge-081`) | 1.37 | main end → highway (vertex) | 315.83, 433.86 |
| Under the Bridge: Belville East Railroad (`under-the-bridge-072`) | 1.40 | main end → street (vertex) | 501.75, 421.09 |
| Under the Bridge: Gellhorn International Raceway (`under-the-bridge-081`) | 1.40 | highway end → street (vertex) | 316.02, 431.40 |
| Under the Bridge: Kalaga River (`under-the-bridge-024`) | 1.40 | minor end → street (vertex) | 425.86, 337.24 |
| Under the Bridge: Cargo Road (`under-the-bridge-141`) | 1.41 | street end → main (vertex) | 395.98, 500.60 |
| Under the Bridge: North Leonard County Railway (`under-the-bridge-018`) | 1.41 | minor end → street (vertex) | 457.38, 321.80 |
| Under the Bridge: Emory Avenue (`under-the-bridge-188`) | 1.44 | street end → minor (vertex) | 447.71, 608.71 |
| Bonita Court Footbridge (`under-the-bridge-097`) | 1.45 | minor end → street (vertex) | 564.54, 449.42 |
| Under the Bridge: East Watson Bay (`under-the-bridge-190`) | 1.46 | minor end → street (vertex) | 387.29, 610.65 |
| Under the Bridge: Kalaga River (`under-the-bridge-024`) | 1.49 | street end → highway (vertex) | 427.52, 334.90 |
| Under the Bridge: Caledonia Boulevard (`under-the-bridge-088`) | 1.51 | minor end → main (vertex) | 473.54, 441.27 |
| Under the Bridge: Bluegrass South (`under-the-bridge-179`) | 1.53 | minor end → street (segment) | 414.43, 586.67 |
| Under the Bridge: South Kelly County Overpass (`under-the-bridge-133`) | 1.57 | street end → highway (vertex) | 328.45, 491.47 |
| Under the Bridge: Ambrosia East Railroad North (`under-the-bridge-057`) | 1.58 | street end → minor (vertex) | 435.14, 394.14 |
| Under the Bridge: Saputka River Mouth (`under-the-bridge-040`) | 1.59 | minor end → highway (vertex) | 426.19, 358.72 |
| Under the Bridge: Caledonia Boulevard (`under-the-bridge-088`) | 1.59 | main end → minor (vertex) | 472.31, 438.42 |
| Under the Bridge: Catalan Boulevard (`under-the-bridge-084`) | 1.61 | main end → street (vertex) | 508.88, 435.22 |
| Under the Bridge: Ambrosia East Railroad South (`under-the-bridge-077`) | 1.61 | minor end → highway (vertex) | 427.94, 425.00 |
| Under the Bridge: Ambrosia East Railroad South (`under-the-bridge-077`) | 1.65 | minor end → highway (vertex) | 427.94, 425.95 |
| Under the Bridge: Caledonia Boulevard (`under-the-bridge-088`) | 1.67 | main end → minor (vertex) | 471.88, 438.58 |
| Under the Bridge: Gellhorn Rally X (`under-the-bridge-101`) | 1.68 | main end → street (vertex) | 289.93, 451.63 |
| Under the Bridge: Catalan Boulevard (`under-the-bridge-084`) | 1.68 | main end → street (vertex) | 510.90, 437.77 |
| Under the Bridge: Waning Sands Railroad (`under-the-bridge-030`) | 1.69 | minor end → street (vertex) | 503.15, 353.73 |
| S-17 Canal Drawbridge North (`under-the-bridge-091`) | 1.70 | minor end → street (vertex) | 489.50, 442.98 |
| Under the Bridge: Vineyard Drive East (`under-the-bridge-092`) | 1.72 | main end → street (vertex) | 563.74, 443.86 |
| Under the Bridge: Muspachee River East (`under-the-bridge-138`) | 1.73 | street end → main (vertex) | 396.17, 499.00 |
| Under the Bridge: Gellhorn Rally X (`under-the-bridge-101`) | 1.77 | street end → main (vertex) | 290.69, 451.77 |
| Under the Bridge: Salton Overpass (`under-the-bridge-142`) | 1.77 | street end → highway (vertex) | 427.23, 503.29 |
| Under the Bridge: Downtown Southeast (`under-the-bridge-156`) | 1.78 | main end → street (vertex) | 496.36, 534.88 |
| Under the Bridge: Oleander Boulevard (`under-the-bridge-100`) | 1.79 | minor end → street (vertex) | 561.85, 449.91 |
| Under the Bridge: Millport Overpass (`under-the-bridge-015`) | 1.81 | street end → highway (vertex) | 479.88, 298.28 |
| Under the Bridge: Omega Parkway (`under-the-bridge-125`) | 1.81 | street end → highway (segment) | 436.16, 483.56 |
| Under the Bridge: Chepalle Billboard (`under-the-bridge-111`) | 1.86 | minor end → street (vertex) | 315.81, 464.33 |
| Graffiti Bridge (`under-the-bridge-052`) | 1.86 | street end → minor (vertex) | 352.67, 390.79 |
| Under the Bridge: South Vice-Dale County Overpass (`under-the-bridge-180`) | 1.86 | highway end → main (vertex) | 449.25, 596.26 |
| Bonita Court Footbridge (`under-the-bridge-097`) | 1.87 | street end → minor (vertex) | 564.06, 449.39 |
| Under the Bridge: Ambrosia East Railroad South (`under-the-bridge-077`) | 1.88 | highway end → street (vertex) | 431.38, 425.30 |
| Under the Bridge: North Leonard County Overpass (`under-the-bridge-017`) | 1.88 | street end → highway (vertex) | 468.01, 316.89 |
| Under the Bridge: Vice River North (`under-the-bridge-136`) | 1.89 | main end → highway (vertex) | 467.32, 497.94 |
| Under the Bridge: Vice River North (`under-the-bridge-136`) | 1.91 | street end → main (vertex) | 467.78, 495.59 |
| Under the Bridge: Seabell Avenue (`under-the-bridge-162`) | 1.92 | street end → main (vertex) | 407.56, 550.61 |
| Under the Bridge: Bluegrass South (`under-the-bridge-179`) | 1.93 | minor end → street (vertex) | 414.81, 586.90 |
| Under the Bridge: RON Gas - Balsero (`under-the-bridge-118`) | 1.97 | main end → street (vertex) | 448.24, 476.94 |
| Under the Bridge: North Frogswater Railroad (`under-the-bridge-036`) | 1.99 | minor end → street (vertex) | 403.17, 356.02 |
