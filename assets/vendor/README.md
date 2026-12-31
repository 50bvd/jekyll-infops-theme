# Vendored front-end libraries

Served from the site itself (no CDN at runtime): works behind DNS/ad blockers,
under a strict CSP, offline, and without sending visitors' IPs to third parties.

| Library | Version | Source | License |
|---|---|---|---|
| Font Awesome Free | 6.7.2 | npm `@fortawesome/fontawesome-free` (`css/all.min.css`, `webfonts/`) | see `fontawesome/LICENSE.txt` |
| Prism | 1.30.0 | npm `prismjs` (core, autoloader plugin, `components/*.min.js`, themes) | MIT, `prism/LICENSE` |
| Inter (variable) | 5.3.0 | npm `@fontsource-variable/inter` (`latin` + `latin-ext`, `wght-normal`) | SIL OFL 1.1, `fonts/LICENSE-inter.txt` |
| JetBrains Mono (variable) | 5.3.0 | npm `@fontsource-variable/jetbrains-mono` (same subsets) | SIL OFL 1.1, `fonts/LICENSE-jetbrains-mono.txt` |
| JetBrains Mono, symbols | 2.304 | GitHub `JetBrains/JetBrainsMono` (`fonts/variable/`), subset with `pyftsubset` to the ranges listed in `_sass/_fonts.scss` | SIL OFL 1.1, same file |
| JetBrains Mono, covers | 2.304 | Same source, basic Latin subset, weights 400 to 800: `_plugins/cover_font.woff2`, embedded in the generated covers | SIL OFL 1.1, same file |
| GoatCounter `count.js` | 2026-12-31 | GitHub `arp242/goatcounter` (`public/count.js`) | ISC (header of the file) |

Files are copied unmodified from their source (the `@font-face` rules live in `_sass/_fonts.scss`). To update:
`npm pack <package>@<version>`, extract, and replace the files here.
