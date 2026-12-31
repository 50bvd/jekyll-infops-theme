#!/usr/bin/env bash
# =============================================================================
# tools/doom/build.sh — build Doom (doomgeneric) to WebAssembly
#
#   ./tools/doom/build.sh
#
# Output: assets/vendor/doom/doom.js + doom.wasm, doom-js.js (fallback without
# WebAssembly), freedoom-e1.wad.gz and the licence / source notes.
# Needs the Emscripten SDK (emcc in PATH: `source emsdk/emsdk_env.sh`), git,
# python3, curl and unzip. Sources are fetched at the pinned versions below.
# =============================================================================
set -euo pipefail

DOOM_REPO="https://github.com/ozkl/doomgeneric.git"
DOOM_COMMIT="e257a09527062bfb986b6e5e0780839b6cbd5b71"
CHOCO_REPO="https://github.com/chocolate-doom/chocolate-doom.git"   # OPL music only
CHOCO_COMMIT="35fb1372d10756ca27eca05665bd8a7cebc71c05"             # 3.1.0
FREEDOOM_VERSION="0.13.0"
FREEDOOM_SHA256="3f9b264f3e3ce503b4fb7f6bdcb1f419d93c7b546f4df3e874dd878db9688f59"

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WORK="${WORK:-$HERE/.build}"
OUT="${OUT:-$ROOT/assets/vendor/doom}"

command -v emcc >/dev/null || { echo "emcc not found: source <emsdk>/emsdk_env.sh first" >&2; exit 1; }
mkdir -p "$WORK" "$OUT"

# ── Sources ──────────────────────────────────────────────────────────────────
fetch() {   # repository, commit, directory
  if [ ! -d "$3/.git" ]; then git init --quiet "$3"; git -C "$3" remote add origin "$1"; fi
  git -C "$3" cat-file -e "$2^{commit}" 2>/dev/null || git -C "$3" fetch --quiet --depth 1 origin "$2"
  git -C "$3" checkout --quiet --detach "$2"
}
fetch "$DOOM_REPO"  "$DOOM_COMMIT"  "$WORK/doomgeneric"
fetch "$CHOCO_REPO" "$CHOCO_COMMIT" "$WORK/chocolate-doom"

SRC="$WORK/src"; rm -rf "$SRC"; mkdir -p "$SRC"
cp "$WORK/doomgeneric/doomgeneric/"*.[ch] "$SRC"/
rm -f "$SRC"/doomgeneric_*.c "$SRC"/i_allegro*.c "$SRC"/i_sdl*.c \
      "$SRC"/i_video.c "$SRC"/i_input.c "$SRC"/i_timer.c "$SRC"/i_sound.c "$SRC"/gusconf.c "$SRC"/icon.c
CHOCO="$WORK/chocolate-doom"
cp "$CHOCO/opl/opl.h" "$CHOCO/opl/opl3.c" "$CHOCO/opl/opl3.h" "$CHOCO/opl/opl_queue.c" "$CHOCO/opl/opl_queue.h" \
   "$CHOCO/src/i_oplmusic.c" "$CHOCO/src/midifile.c" "$CHOCO/src/midifile.h" "$SRC"/
cp "$HERE/web_frontend.c" "$HERE/compat.h" "$SRC"/
python3 "$HERE/patch_doom.py" "$SRC"

# ── Compile ──────────────────────────────────────────────────────────────────
FLAGS=(-O3 -std=gnu99 -DNDEBUG -DNORMALUNIX -DLINUX -I"$SRC" -include "$SRC/compat.h" -w)
OBJ="$WORK/obj"; rm -rf "$OBJ"; mkdir -p "$OBJ"
export SRC OBJ
printf '%s\n' "$SRC"/*.c | xargs -P "$(nproc)" -I{} sh -c 'f="$1"; shift; emcc "$@" -c "$f" -o "$OBJ/$(basename "$f" .c).o"' _ {} "${FLAGS[@]}"

# ── Link (same choices as tools/gba-emulator/build.sh: no eval in the glue) ──
LINK=(-O3 -sMODULARIZE=1 -sENVIRONMENT=web -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB -sSTACK_SIZE=1MB
      -sDYNAMIC_EXECUTION=0 -sFILESYSTEM=1 -sFORCE_FILESYSTEM=1 -sEXIT_RUNTIME=0 -sASSERTIONS=0
      "-sINCOMING_MODULE_JS_API=locateFile,instantiateWasm,print,printErr"
      "-sEXPORTED_RUNTIME_METHODS=FS,HEAPU8,HEAP16,stringToNewUTF8" "-sEXPORTED_FUNCTIONS=_malloc,_free")
emcc "$OBJ"/*.o -o "$OUT/doom.js"    "${LINK[@]}" -sEXPORT_NAME=createDoom
emcc "$OBJ"/*.o -o "$OUT/doom-js.js" "${LINK[@]}" -sEXPORT_NAME=createDoomJs -sWASM=0

# ── Game data: episode 1 of Freedoom: Phase 1 ────────────────────────────────
ZIP="$WORK/freedoom-$FREEDOOM_VERSION.zip"
[ -f "$ZIP" ] || curl -fsSL -o "$ZIP" "https://github.com/freedoom/freedoom/releases/download/v$FREEDOOM_VERSION/freedoom-$FREEDOOM_VERSION.zip"
echo "$FREEDOOM_SHA256  $ZIP" | sha256sum -c --quiet
unzip -oq "$ZIP" -d "$WORK"
python3 "$HERE/make_wad.py" "$WORK/freedoom-$FREEDOOM_VERSION/freedoom1.wad" "$OUT/freedoom-e1.wad.gz"
cp "$WORK/freedoom-$FREEDOOM_VERSION/COPYING.txt" "$OUT/COPYING-freedoom"
cp "$WORK/freedoom-$FREEDOOM_VERSION/CREDITS.txt" "$OUT/CREDITS-freedoom"

cp "$WORK/doomgeneric/LICENSE" "$OUT/COPYING"
chmod 644 "$OUT"/*
cat > "$OUT/SOURCE.md" <<EOF
# Doom — WebAssembly build

- Engine: doomgeneric (Doom source code by id Software, Chocolate Doom), GPL-2.0 — see COPYING
- Source: $DOOM_REPO @ \`$DOOM_COMMIT\`
- Music: OPL player and Nuked OPL3 from Chocolate Doom (GPL-2.0), $CHOCO_REPO @ \`$CHOCO_COMMIT\`
- Game data: Freedoom: Phase 1 $FREEDOOM_VERSION, episode 1 only (\`tools/doom/make_wad.py\`), BSD-3-Clause — see COPYING-freedoom and CREDITS-freedoom
- Frontend, patches and build script: \`tools/doom/\` in this repository
- Rebuild: \`./tools/doom/build.sh\` (Emscripten $(emcc --version | head -1 | sed 's/.*) //'))
EOF
ls -la "$OUT"
