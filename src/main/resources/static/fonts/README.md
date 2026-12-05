# Self-hosted fonts

| Family | Role | Subsets | License |
| --- | --- | --- | --- |
| Alegreya (500–800, variable) | Display: headings, numbers, brand | latin, latin-ext, cyrillic, cyrillic-ext | SIL OFL 1.1 — `alegreya-OFL.txt` |
| Alegreya Sans (400, 500, 700) | Text and controls | latin, latin-ext, cyrillic, cyrillic-ext | SIL OFL 1.1 — `alegreyasans-OFL.txt` |
| Noto Sans Armenian (400–700) | Armenian script for both roles | armenian, latin, latin-ext | SIL OFL 1.1 — `notosansarmenian-OFL.txt` |

Alegreya and Alegreya Sans are one type family (serif and sans companions by Huerta Tipográfica), so headings and text share proportions and warmth. Their x-height is small, so `design-system.css` sets `font-size-adjust: .5` on the root to keep every pixel size in the stylesheets readable.

The WOFF2 subsets were returned by the Google Fonts CSS API (requested with a modern Chromium user agent) on 2026-12-05 for Alegreya and Alegreya Sans; Noto Sans Armenian was downloaded on 2026-10-18. `/css/fonts.css` keeps the matching `unicode-range` values, so a browser downloads only the subsets a page uses. `font-display: swap` keeps text visible while fonts load.

No runtime request to Google Fonts or any third-party font CDN is made.
