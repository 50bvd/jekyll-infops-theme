# Doom — doomgeneric compiled to WebAssembly

The terminal's `doom` command runs the original Doom engine in the browser.

- **Engine**: [doomgeneric](https://github.com/ozkl/doomgeneric) (GPL-2.0), with the
  OPL music player of Chocolate Doom: the soundtrack is synthesised like on a
  Sound Blaster.
- **Game**: episode 1 (9 levels) of [Freedoom](https://freedoom.github.io), a free
  game made for the Doom engine (BSD licence). No commercial data is included.
- **Your own WAD**: `doom.wad`, `doom2.wad`, `plutonia.wad`, `tnt.wad`… are read by
  the browser and never uploaded. Saved games stay in IndexedDB, per WAD.

| File | Role |
|---|---|
| `web_frontend.c` | video, sound mixer, input and the small C API used by JavaScript |
| `patch_doom.py` | changes to the engine: screen wipe without a blocking loop, exit and errors reported to the page, higher limits, settings saved |
| `compat.h` | what Chocolate Doom's music player expects and doomgeneric lacks |
| `make_wad.py` | extracts episode 1 of Freedoom (28 MB → 5 MB compressed) |
| `build.sh` | fetches pinned, checked sources and builds `assets/vendor/doom/` |
| `../../assets/js/terminal-commands/doom.js` | the terminal command: menu, keyboard / mouse / touch, saves |
| `../../assets/js/terminal-commands/emu-core.js` | shared with the GBA emulator: WebAssembly loading and its fallbacks, sound, storage |

## Rebuild

With [Emscripten](https://emscripten.org) in the `PATH`, git, curl, unzip and Python 3:

```sh
./tools/doom/build.sh
```

If the WAD changes, also change `FREEDOOM.url` (`?v=`) and `FREEDOOM.size` in
`doom.js`: browsers cache the file for a year.
