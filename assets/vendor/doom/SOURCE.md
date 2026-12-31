# Doom — WebAssembly build

- Engine: doomgeneric (Doom source code by id Software, Chocolate Doom), GPL-2.0 — see COPYING
- Source: https://github.com/ozkl/doomgeneric.git @ `e257a09527062bfb986b6e5e0780839b6cbd5b71`
- Music: OPL player and Nuked OPL3 from Chocolate Doom (GPL-2.0), https://github.com/chocolate-doom/chocolate-doom.git @ `35fb1372d10756ca27eca05665bd8a7cebc71c05`
- Game data: Freedoom: Phase 1 0.13.0, episode 1 only (`tools/doom/make_wad.py`), BSD-3-Clause — see COPYING-freedoom and CREDITS-freedoom
- Frontend, patches and build script: `tools/doom/` in this repository
- Rebuild: `./tools/doom/build.sh` (Emscripten 7.0.5 (8a4769663e53a3b44b1da03809cb079b45e032a4))
