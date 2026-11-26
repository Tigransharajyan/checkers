# Self-hosted fonts

| Family | Role | Subsets | License |
| --- | --- | --- | --- |
| Unbounded (500–800, variable) | Display: headings, numbers, brand | latin, latin-ext, cyrillic, cyrillic-ext | SIL OFL 1.1 — `unbounded-OFL.txt` |
| Manrope (400–800, variable) | Text and controls | latin, latin-ext, cyrillic, cyrillic-ext | SIL OFL 1.1 — `manrope-OFL.txt` |
| Noto Sans Armenian (400–700) | Armenian script for both roles | armenian, latin, latin-ext | SIL OFL 1.1 — `notosansarmenian-OFL.txt` |

The WOFF2 subsets were returned by the Google Fonts CSS API (requested with a modern Chromium user agent) on 2026-11-26 for Unbounded and Manrope; Noto Sans Armenian was downloaded on 2026-10-18. `/css/fonts.css` keeps the matching `unicode-range` values, so a browser downloads only the subsets a page uses. `font-display: swap` keeps text visible while fonts load.

No runtime request to Google Fonts or any third-party font CDN is made.
