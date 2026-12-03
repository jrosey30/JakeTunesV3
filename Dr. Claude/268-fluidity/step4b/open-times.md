# Opening Artists and Albums: Step 4 build (main b7703275) vs Step 4b (scenarios/artists-open.mjs), medians of 2 runs, 2026-12-03
# paint = click to the new page's first paint; longest frame = the longest animation frame in the step; settled = the DOM quiet for 300 ms (after: includes the background drawing of the remaining cards)

| size | open | paint before | paint after | longest frame before | after | settled before | after | runs |
|---|---|---:|---:|---:|---:|---:|---:|---|
| 15k | artists-1 | 276 | 148 | 224 | 83 | 847 | 728 | 2/2 |
| 15k | artists-2 | 251 | 123 | 201 | 66 | 624 | 609 | 2/2 |
| 15k | albums-1 | 128 | 118 | 73 | 64 | 411 | 403 | 2/2 |
| 15k | albums-2 | 120 | 122 | 60 | 62 | 403 | 405 | 2/2 |
| 30k | artists-1 | 484 | 175 | 433 | 123 | 1180 | 963 | 2/2 |
| 30k | artists-2 | 440 | 161 | 388 | 107 | 788 | 946 | 2/2 |
| 30k | albums-1 | 158 | 155 | 102 | 103 | 444 | 442 | 2/2 |
| 30k | albums-2 | 151 | 150 | 96 | 96 | 437 | 437 | 2/2 |
| 50k | artists-1 | 713 | 241 | 661 | 180 | 1430 | 1419 | 2/2 |
| 50k | artists-2 | 676 | 214 | 626 | 161 | 1043 | 1399 | 2/2 |
| 50k | albums-1 | 212 | 216 | 156 | 158 | 497 | 501 | 2/2 |
| 50k | albums-2 | 223 | 219 | 165 | 158 | 506 | 503 | 2/2 |
