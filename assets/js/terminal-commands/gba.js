/**
 * terminal-commands/gba.js — Game Boy Advance emulator (gpSP → WebAssembly).
 *
 *   gba            open the emulator: ROM library (if the site has one),
 *                  a ROM from your computer, settings
 *   gba last       reload the last ROM (kept in this browser only)
 *   gba settings   controls, video, audio, saves
 *   gba help       controls
 *
 * Everything runs locally: ROMs are read / downloaded by the browser and
 * emulated on the visitor's machine. gpSP (the GP2X / PSP scene emulator,
 * GPL-2.0) is built to WebAssembly by tools/gba-emulator/build.sh, with its
 * open-source BIOS. The core (~500 KB) is only downloaded when `gba` is used.
 * This file is loaded by emu-loader.js (which registers the command), after
 * emu-core.js: WebAssembly loading, sound, storage, menus, touch buttons.
 *
 * Saves: battery saves are kept per game in IndexedDB, can be exported /
 * imported as .sav files, and — in Chromium browsers — linked to a .sav file
 * on the computer that is updated automatically while playing.
 * Optional server library: theme_config.gba.library in _config.yml points to
 * a JSON list of ROMs (see tools/gba-emulator/README.md).
 */
(function() {
  'use strict';
  var E = window.InfopsEmu;
  if (!E) return;
  var h = E.h, btn = E.btn, row = E.row, fmtSize = E.fmtSize, cstr = E.cstr;
  var W = 240, H = 160, MAX_ROM = 32 * 1024 * 1024;
  // libretro joypad ids
  var BIT = { b: 0, select: 2, start: 3, up: 4, down: 5, left: 6, right: 7, a: 8, l: 10, r: 11 };
  var ACTIONS = [
    ['up', 'Up'], ['down', 'Down'], ['left', 'Left'], ['right', 'Right'],
    ['a', 'A'], ['b', 'B'], ['l', 'L'], ['r', 'R'], ['start', 'Start'], ['select', 'Select'],
    ['fast', 'Fast forward (hold)'], ['save', 'Save state'], ['load', 'Load state'], ['menu', 'Menu']
  ];
  var DEFAULTS = {
    keys: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', a: 'KeyX', b: 'KeyZ',
            l: 'KeyA', r: 'KeyS', start: 'Enter', select: 'Backspace', fast: 'Space', save: 'F2', load: 'F4', menu: 'F1' },
    smooth: false, integer: false, scanlines: 0, color: true, blend: false, fps: false,
    volume: 0.8, mute: false, ffSpeed: 3
  };
  var SKEY = 'infops-gba-settings';
  // Emulation time allowed per displayed frame (see update): 75 % of the real
  // time since the previous one, at least 12 ms
  var BUDGET_MS = 12, BUDGET_SHARE = 0.75;

  var libMeta = document.querySelector('meta[name="gba-library"]');
  var libraryUrl = libMeta ? libMeta.getAttribute('content') : '';

  // ── Settings ─────────────────────────────────────────────────────────────
  var settings = E.loadSettings(SKEY, DEFAULTS);
  function saveSettings() { E.saveSettings(SKEY, settings); }
  function keyLabel(code) {
    if (!code) return '—';
    return code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Arrow/, '').replace(/^Numpad/, 'Num ');
  }

  // ── Emulator core (downloaded on first use, then kept) ───────────────────
  var modulePromise = null;
  function loadCore() {
    if (!modulePromise) {
      modulePromise = E.loadCore({ dir: 'vendor/gpsp/', name: 'gpsp', factory: 'createGpsp' })
        .then(function(M) { M._gba_init(); return M; })
        .catch(function(e) { modulePromise = null; throw e; });
    }
    return modulePromise;
  }

  function setOption(M, key, value) {
    var k = cstr(M, key), v = cstr(M, value);
    M._gba_set_option(k, v); M._free(k); M._free(v);
  }
  function applyCoreOptions(M) {
    setOption(M, 'gpsp_color_correction', settings.color ? 'enabled' : 'disabled');
    setOption(M, 'gpsp_frame_mixing', settings.blend ? 'enabled' : 'disabled');
  }

  // Saves, states and the last ROM: IndexedDB, local to this browser
  var db = E.store('infops-gba'), get = db.get, put = db.put, del = db.del;

  var audio = null;
  function applyVolume() { if (audio) audio.volume(settings.mute ? 0 : settings.volume); }
  function ensureAudio() {
    if (!audio) try { audio = E.makeAudio(32768); } catch (e) { audio = null; }
    applyVolume();
    if (audio) audio.resume();
  }

  // RGB565 → RGBA lookup table (built once)
  var LUT = null;
  function lut() {
    if (LUT) return LUT;
    LUT = new Uint32Array(65536);
    var le = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
    for (var v = 0; v < 65536; v++) {
      var r = (v >> 11) & 31, g = (v >> 5) & 63, b = v & 31;
      r = (r << 3) | (r >> 2); g = (g << 2) | (g >> 4); b = (b << 3) | (b >> 2);
      LUT[v] = le ? (0xff000000 | (b << 16) | (g << 8) | r) : ((r << 24) | (g << 16) | (b << 8) | 0xff);
    }
    return LUT;
  }

  function romInfo(bytes) {
    var title = '', code = '';
    for (var i = 0xA0; i < 0xAC; i++) if (bytes[i] >= 32 && bytes[i] < 127) title += String.fromCharCode(bytes[i]);
    for (i = 0xAC; i < 0xB0; i++) if (bytes[i] >= 32 && bytes[i] < 127) code += String.fromCharCode(bytes[i]);
    title = title.trim();
    return { title: title || 'GBA ROM', id: (code || 'XXXX') + '-' + title.replace(/\W+/g, '_') + '-' + bytes.length, valid: bytes[0xB2] === 0x96 };
  }

  function fileName(t) { return String(t).replace(/[^\w .-]+/g, '').trim() || 'game'; }

  // ── The emulator session (one at a time) ─────────────────────────────────
  var session = null;

  function openEmulator(ctx, opts) {
    opts = opts || {};
    ensureAudio();
    loadCore().catch(function() {});                         // start downloading now
    if (session) {
      if (opts.rom) session.start(opts.rom.data, opts.rom.name); else session.showMenu(opts.screen);
      return;
    }

    var win = document.getElementById('hero-terminal');
    var S = session = {
      M: null, info: null, keys: 0, running: false, fast: false, acc: 0, frameTime: 1 / 59.7275,
      fpsCount: 0, fpsT: 0, fps: 0, toast: '', toastT: 0, sramSnap: null, saveTimer: 0,
      tick0: 0, prevTick0: 0, budget: 12, ticked: false, cost: 0, costN: 0, skip: 0,
      fileHandle: null, pendingHandle: null, g: null, pad: null, capture: null, error: ""
    };
    var off = document.createElement('canvas'); off.width = W; off.height = H;
    var octx = off.getContext('2d'), img = octx.createImageData(W, H), pix = new Uint32Array(img.data.buffer), table = lut();

    function note(t) { S.toast = t; S.toastT = 2; }
    function setBit(bit, down) { S.keys = down ? (S.keys | (1 << bit)) : (S.keys & ~(1 << bit)); if (S.M) S.M._gba_set_keys(S.keys); }

    // ── saves ──
    function sram() {
      if (!S.M || !S.running) return null;
      var p = S.M._gba_sram_ptr(), n = S.M._gba_sram_size();
      return p && n ? S.M.HEAPU8.subarray(p, p + n) : null;
    }
    function persistSram(force) {
      var cur = sram();
      if (!cur) return;
      if (!force && S.sramSnap && cur.length === S.sramSnap.length && cur.every(function(v, i) { return v === S.sramSnap[i]; })) return;
      S.sramSnap = cur.slice();
      put('sram:' + S.info.id, S.sramSnap.buffer.slice(0));
      if (S.fileHandle) writeHandle(S.fileHandle, S.sramSnap);
    }
    function writeHandle(hd, bytes) {
      return hd.createWritable().then(function(w) { return w.write(bytes).then(function() { return w.close(); }); })
        .catch(function() { note('could not write the .sav file'); });
    }
    function importSave(bytes) {
      var cur = sram();
      if (!cur) { note('start a game first'); return; }
      cur.set(bytes.subarray(0, cur.length));
      S.M._gba_reset();
      persistSram(true);
      note('save imported');
    }
    function linkSaveFile() {
      if (!window.showSaveFilePicker) return;
      window.showSaveFilePicker({ suggestedName: fileName(S.info.title) + '.sav',
        types: [{ description: 'GBA save', accept: { 'application/octet-stream': ['.sav'] } }] })
        .then(function(hd) {
          S.fileHandle = hd; S.pendingHandle = null;
          put('fsh:' + S.info.id, hd);
          persistSram(true);
          note('saving to ' + hd.name);
          render();
        }).catch(function() {});
    }

    // ── game loading ──
    function loadRom(bytes, name) {
      var p0 = E.isZip(bytes) ? E.unzip(bytes, /\.(gba|agb|bin)$/i, MAX_ROM).then(function(z) { name = z.name; return z.data; }) : Promise.resolve(bytes);
      var info;
      return p0.then(function(rom) {
        if (rom.length > MAX_ROM || rom.length < 0xC0) throw new Error('not a GBA ROM');
        info = romInfo(rom);
        return loadCore().then(function(M) {
          if (session !== S) throw new Error('closed');     // the window was closed meanwhile
          if (S.running) persistSram(true);
          S.running = false;
          S.M = M;
          if (!M.explained) { M.explained = true; E.explainCore(M, 'gba', ctx.printLine); }
          M.FS.writeFile('/rom.gba', rom);
          var p = cstr(M, '/rom.gba'), ok = M._gba_load(p);
          M._free(p);
          try { M.FS.unlink('/rom.gba'); } catch (e) {}
          if (!ok) throw new Error('this ROM could not be loaded');
          applyCoreOptions(M);
          S.skip = 0; S.cost = 0; S.costN = 0;
          setOption(M, 'gpsp_frameskip', 'disabled');
          S.info = info; S.frameTime = 1 / M._gba_fps(); S.keys = 0; M._gba_set_keys(0);
          put('lastrom', { name: name || info.title, data: rom });
          return Promise.all([get('sram:' + info.id), get('fsh:' + info.id)]);
        });
      }).then(function(r) {
        if (session !== S) throw new Error('closed');
        var saved = r[0], handle = r[1];
        S.fileHandle = null; S.pendingHandle = null; S.sramSnap = null;
        S.running = true;
        var restore = function(bytes, from) {
          var cur = sram();
          if (cur && bytes && bytes.byteLength) { cur.set(new Uint8Array(bytes).subarray(0, cur.length)); S.M._gba_reset(); note('save loaded (' + from + ')'); }
        };
        if (handle && handle.queryPermission) {
          return handle.queryPermission({ mode: 'readwrite' }).then(function(state) {
            if (state === 'granted') {
              S.fileHandle = handle;
              return handle.getFile().then(function(f) { return f.size ? f.arrayBuffer() : null; })
                .then(function(buf) { restore(buf || saved, buf ? handle.name : 'browser'); });
            }
            S.pendingHandle = handle;                       // needs a click: offered in the menu
            restore(saved, 'browser');
          }).catch(function() { restore(saved, 'browser'); });
        }
        restore(saved, 'browser');
      }).then(function() {
        if (audio) audio.clear();
        closeMenu();
        S.g.paused = false;
        ctx.printLine('gba: ' + (name || info.title) + ' — ' + info.title, 'term-out-bold');
      });
    }

    // ── menu (HTML overlay inside the terminal window) ──
    var menu = document.createElement('div');
    menu.className = 'gba-menu';
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', 'GBA emulator');
    var screen = 'home', library = null, dl = null;

    var form = E.controls(settings, saveSettings), check = form.check, select = form.select;

    function render() {
      menu.replaceChildren();
      var box = h('div', 'gba-menu-box');
      menu.appendChild(box);
      var head = h('div', 'gba-menu-head');
      head.appendChild(h('strong', null, S.running ? '🎮 ' + S.info.title : '🎮 Game Boy Advance'));
      head.appendChild(btn('✕', function() { if (S.running) resume(); else window.Terminal.ctx.stopGame(); }, 'gba-close'));
      box.appendChild(head);
      var body = h('div', 'gba-menu-body');
      box.appendChild(body);

      if (S.error) {
        var err = h('div', 'gba-error', null, { role: 'alert' });
        err.appendChild(h('strong', null, 'Could not start the game'));
        err.appendChild(h('span', null, S.error));
        body.appendChild(err);
      }
      if (screen === 'progress') { E.progress(body, dl); return; }
      if (screen === 'settings') { renderSettings(body); return; }

      if (S.running) {
        var g1 = h('div', 'gba-grid');
        g1.appendChild(btn('▶ Resume', resume, 'is-primary'));
        g1.appendChild(btn('💾 Save state', function() { quickSave(); resume(); }));
        g1.appendChild(btn('📂 Load state', function() { quickLoad(); resume(); }));
        g1.appendChild(btn('↺ Reset', function() { S.M._gba_reset(); resume(); }));
        body.appendChild(g1);
        body.appendChild(h('h4', null, 'Game save (.sav)'));
        var g2 = h('div', 'gba-grid');
        g2.appendChild(btn('⬇ Download .sav', function() { var s = sram(); if (s) E.saveBlob(s.slice(), fileName(S.info.title) + '.sav'); else note('this game has no save memory'); }));
        g2.appendChild(btn('⬆ Import .sav', function() { E.pickFile('.sav,.srm').then(function(f) { if (f) f.arrayBuffer().then(function(b) { importSave(new Uint8Array(b)); render(); }); }); }));
        if (window.showSaveFilePicker) {
          if (S.pendingHandle) g2.appendChild(btn('🔗 Use ' + S.pendingHandle.name, function() {
            var hd = S.pendingHandle;
            hd.requestPermission({ mode: 'readwrite' }).then(function(st) {
              if (st !== 'granted') return;
              S.fileHandle = hd; S.pendingHandle = null;
              return hd.getFile().then(function(f) { return f.arrayBuffer(); }).then(function(b) { if (b.byteLength) importSave(new Uint8Array(b)); render(); });
            });
          }));
          g2.appendChild(btn(S.fileHandle ? '🔗 Saving to ' + S.fileHandle.name : '🔗 Keep the save in a file on this PC…', linkSaveFile));
          if (S.fileHandle) g2.appendChild(btn('Unlink the file', function() { S.fileHandle = null; del('fsh:' + S.info.id); render(); }));
        }
        body.appendChild(g2);
        body.appendChild(h('p', 'gba-muted', S.fileHandle
          ? 'The save is written to “' + S.fileHandle.name + '” on this computer every few seconds, and kept in this browser.'
          : 'The save is kept automatically in this browser. Download it — or link a file — to keep it on your computer.'));
        body.appendChild(h('h4', null, 'Other game'));
      }

      var g3 = h('div', 'gba-grid');
      g3.appendChild(btn('📂 ROM from this computer…', function() {
        E.pickFile('.gba,.agb,.bin,.zip').then(function(f) { if (f) readLocal(f); });
      }, S.running ? '' : 'is-primary'));
      var settingsBtn = btn('⚙ Settings', function() { screen = 'settings'; render(); });
      g3.appendChild(settingsBtn);
      if (!S.running) get('lastrom').then(function(r) {
        if (r && r.data && !S.running && g3.isConnected) g3.insertBefore(btn('▶ Continue: ' + r.name, function() { start(new Uint8Array(r.data), r.name); }), settingsBtn);
      });
      body.appendChild(g3);

      if (libraryUrl) renderLibrary(body);
      body.appendChild(h('p', 'gba-muted gba-foot', 'Runs entirely in your browser — nothing is uploaded. You can also drop a .gba, .zip or .sav file on the terminal. gpSP (GPL-2.0) with its open-source BIOS.'));
    }

    function renderLibrary(body) {
      body.appendChild(h('h4', null, 'Library'));
      var list = h('div', 'gba-library');
      body.appendChild(list);
      if (!library) {
        list.appendChild(h('p', 'gba-muted', 'Loading the list…'));
        var url = E.sameOrigin(libraryUrl);
        (url ? fetch(url, { credentials: 'same-origin', cache: 'no-cache' }).then(function(r) { if (!r.ok) throw new Error(r.status); return r.json(); })
             : Promise.reject(new Error('the library must be on this site')))
          .then(function(j) {
            var arr = Array.isArray(j) ? j : (j && j.roms) || [];
            library = arr.filter(function(x) { return x && x.file; }).map(function(x) {
              return { name: String(x.name || x.file), file: E.sameOrigin(new URL(String(x.file).replace(/%(?![0-9a-f]{2})/gi, '%25').replace(/#/g, '%23').replace(/\?/g, '%3F'), url).href), size: +x.size || 0, info: String(x.info || '') };
            }).filter(function(x) { return x.file; });
          }).catch(function() { library = []; })
          .then(function() { if (screen === 'home' && menu.classList.contains('is-open')) render(); });
        return;
      }
      if (!library.length) { list.appendChild(h('p', 'gba-muted', 'No ROM available on this site.')); return; }
      var filter = h('input', 'gba-filter', null, { type: 'search', placeholder: 'Filter ' + library.length + ' games…', 'aria-label': 'Filter the library' });
      list.appendChild(filter);
      var ul = h('ul');
      library.forEach(function(x) {
        var li = h('li');
        var b = btn('', function() { fetchRom(x); }, 'gba-lib-item');
        b.appendChild(h('span', 'gba-lib-name', x.name));
        b.appendChild(h('span', 'gba-muted', [x.info, x.size ? fmtSize(x.size) : ''].filter(Boolean).join(' · ')));
        li.appendChild(b); ul.appendChild(li);
      });
      list.appendChild(ul);
      filter.addEventListener('input', function() {
        var q = filter.value.toLowerCase();
        Array.prototype.forEach.call(ul.children, function(li, i) { li.hidden = !!q && library[i].name.toLowerCase().indexOf(q) === -1; });
      });
    }

    function renderSettings(body) {
      body.appendChild(h('h4', null, 'Controls'));
      body.appendChild(h('p', 'gba-muted', 'Click a control, then press the key to use (Esc cancels).'));
      var grid = h('div', 'gba-binds');
      ACTIONS.forEach(function(a) {
        var b = btn(S.capture === a[0] ? 'press a key…' : keyLabel(settings.keys[a[0]]), function(e) { e.preventDefault(); S.capture = a[0]; render(); }, 'gba-bind' + (S.capture === a[0] ? ' is-capturing' : ''));
        grid.appendChild(row(a[1], b));
      });
      body.appendChild(grid);
      body.appendChild(btn('Reset controls', function() { settings.keys = JSON.parse(JSON.stringify(DEFAULTS.keys)); saveSettings(); render(); }));

      body.appendChild(h('h4', null, 'Video'));
      var relayout = function() { if (S.g && S.g.relayout) S.g.relayout(); };
      var core = function() { if (S.M) applyCoreOptions(S.M); };
      body.appendChild(row('Smoothing (anti-aliasing)', check('smooth')));
      body.appendChild(row('Pixel-perfect scaling (whole multiples)', check('integer', relayout)));
      body.appendChild(row('Scanlines', select('scanlines', [[0, 'Off'], [1, 'Light'], [2, 'Strong']])));
      body.appendChild(row('GBA screen colours (colour correction)', check('color', core)));
      body.appendChild(row('Frame blending (smooths flicker effects)', check('blend', core)));
      body.appendChild(row('Show FPS', check('fps')));

      body.appendChild(h('h4', null, 'Audio & speed'));
      body.appendChild(row('Volume', form.range('volume', 0, 1, 0.05, applyVolume)));
      body.appendChild(row('Mute', check('mute', applyVolume)));
      body.appendChild(row('Fast-forward speed', select('ffSpeed', [[2, '×2'], [3, '×3'], [4, '×4'], [6, '×6']])));
      body.appendChild(btn('← Back', function() { screen = 'home'; S.capture = null; render(); }, 'is-primary'));
    }

    function showMenu(scr) {
      screen = scr || 'home';
      if (S.g) S.g.paused = true;
      if (audio && S.running) audio.clear();
      render();
      menu.classList.add('is-open');
      var first = menu.querySelector('.is-primary') || menu.querySelector('.gba-menu-body button');
      if (first) try { first.focus({ preventScroll: true }); } catch (e) {}
    }
    function closeMenu() { menu.classList.remove('is-open'); S.capture = null; }
    function resume() { if (!S.running) return; closeMenu(); S.g.paused = false; if (audio) audio.resume(); }

    function quickSave() {
      if (S.M._gba_state_save()) { put('state:' + S.info.id, S.M.HEAPU8.slice(S.M._gba_state_ptr(), S.M._gba_state_ptr() + S.M._gba_state_size()).buffer); note('state saved'); }
    }
    function quickLoad() {
      get('state:' + S.info.id).then(function(st) {
        if (!st) { note('no saved state'); return; }
        S.M.HEAPU8.set(new Uint8Array(st).subarray(0, S.M._gba_state_size()), S.M._gba_state_ptr());
        note(S.M._gba_state_load() ? 'state loaded' : 'state failed');
      });
    }

    // Automatic frame skipping: when a frame costs too much to hold 60 fps
    // (JavaScript core, slow machine), gpSP skips drawing 1–3 frames out of
    // every few (emulation, sound and input keep running); back to all frames
    // as soon as it is fast enough again.
    function adaptFrameskip() {
      var avg = S.cost / S.costN, skip = S.skip;
      S.cost = 0; S.costN = 0;
      if (avg > 10 && skip < 3) skip++;
      else if (avg < 5 && skip > 0) skip--;
      if (skip === S.skip) return;
      S.skip = skip;
      setOption(S.M, 'gpsp_frameskip', skip ? 'fixed_interval' : 'disabled');
      setOption(S.M, 'gpsp_frameskip_interval', String(skip));
    }

    function fail(e) {
      if (session !== S) return;
      var msg = E.downloadError(e);
      S.error = msg;
      note(msg);
      ctx.printLine('gba: ' + msg, 'term-out-error');
      screen = 'home';
      if (!menu.classList.contains('is-open')) showMenu(); else render();
    }
    function start(bytes, name) { S.error = ''; return loadRom(bytes, name).catch(fail); }
    function readLocal(f) {
      if (/\.(sav|srm)$/i.test(f.name)) { f.arrayBuffer().then(function(b) { importSave(new Uint8Array(b)); if (menu.classList.contains('is-open')) render(); }); return; }
      if (!/\.(gba|agb|bin|mb|zip)$/i.test(f.name)) { fail('expected a .gba or .zip file'); return; }
      if (f.size > MAX_ROM * 2) { fail('file too large for a GBA ROM'); return; }
      f.arrayBuffer().then(function(b) { start(new Uint8Array(b), f.name); });
    }
    function fetchRom(x) {
      S.error = '';
      dl = { name: x.name, size: x.size, ctrl: new AbortController(), update: function() {} };
      screen = 'progress'; render();
      E.download(x.file, MAX_ROM * 2, function(got, total) { dl.update(got, total); }, dl.ctrl.signal)
        .then(function(bytes) { return start(bytes, x.name); })
        .catch(function(e) { if (e && e.name === 'AbortError') { if (session === S) { screen = 'home'; render(); } } else fail(e); });
    }
    S.showMenu = showMenu; S.start = start; S.readLocal = readLocal;

    // Keys while the menu is open: handled here, before the game engine sees them
    function onMenuKey(e) {
      if (!menu.classList.contains('is-open')) return;
      if (S.capture) {
        e.preventDefault(); e.stopPropagation();
        if (e.key !== 'Escape') { settings.keys[S.capture] = e.code || e.key; saveSettings(); }
        S.capture = null; render();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        if (screen !== 'home' && screen !== 'progress') { screen = 'home'; render(); }
        else if (S.running) resume(); else window.Terminal.ctx.stopGame();
        return;
      }
      if (e.code === settings.keys.menu && S.running) { e.preventDefault(); e.stopPropagation(); resume(); return; }
      e.stopPropagation();          // Tab / Enter / Space / arrows drive the menu, not the game
    }
    function onMenuKeyUp(e) { if (menu.classList.contains('is-open')) e.stopPropagation(); }
    window.addEventListener('keydown', onMenuKey, true);
    window.addEventListener('keyup', onMenuKeyUp, true);

    // ── game engine ──
    function bound(code, key) {
      var k = settings.keys;
      for (var a in k) if (k[a] === code) return a;
      return null;
    }
    S.g = ctx.createGame({
      name: 'gba', title: '🎮 GBA', controls: keyLabel(settings.keys.menu) + ' menu · gba help for the keys',
      width: W, height: H, touchTop: true, pauseOverlay: false,
      integerScale: function() { return settings.integer; },
      keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Backspace', ' ', 'F1', 'F2', 'F4', 'Tab'],

      onBlur: function() { S.keys = 0; S.fast = false; if (S.M) S.M._gba_set_keys(0); },

      init: function(g) {
        if (win) win.appendChild(menu);
        if (ctx.isTouch() && win) S.pad = E.touchPad(win, PAD, function(id, down) { if (id !== 'menu') setBit(BIT[id], down); else if (down) showMenu(); });
        showMenu(opts.screen);
        if (opts.rom) start(opts.rom.data, opts.rom.name);
      },

      onKey: function(g, key, down, e) {
        if (!S.running) return;
        var a = bound(e && e.code, key);
        if (!a) return;
        if (e && e.preventDefault) e.preventDefault();
        if (a === 'fast') { S.fast = down; return; }
        if (!down) { if (BIT[a] != null) setBit(BIT[a], false); return; }
        if (a === 'menu') { showMenu(); return; }
        if (a === 'save') { quickSave(); return; }
        if (a === 'load') { quickLoad(); return; }
        if (BIT[a] != null) setBit(BIT[a], true);
      },

      update: function(g, dt) {
        if (S.toastT > 0) S.toastT -= dt;
        if (!S.running) return;
        var speed = S.fast ? settings.ffSpeed : 1;
        S.acc += dt * speed;
        // Time budget per displayed frame: the engine may call update() many
        // times to catch up after a slow frame; when the core cannot keep up
        // (slow machine, JavaScript core) emulating all of it would make every
        // frame slower still, down to a few fps. Past the budget the late time
        // is dropped: the game slows down a little instead.
        if (!S.tick0) {                                   // first update of this display frame
          S.tick0 = performance.now();
          S.budget = Math.max(BUDGET_MS, BUDGET_SHARE * (S.tick0 - (S.prevTick0 || S.tick0)));
          S.prevTick0 = S.tick0;
        }
        var n = 0;
        while (S.acc >= S.frameTime && n < speed + 1) {
          if (S.ticked && performance.now() - S.tick0 > S.budget) { S.acc = 0; break; }
          var ts = performance.now();
          S.M._gba_run_frame(); S.acc -= S.frameTime; n++; S.fpsCount++; S.ticked = true;
          if (!S.fast) {
            S.cost += performance.now() - ts;
            if (++S.costN === 60) adaptFrameskip();
          }
          if (audio && !S.fast) audio.push(S.M.HEAP16, S.M._gba_audio_ptr(), S.M._gba_audio_frames());
        }
        if (S.acc > S.frameTime * 4) S.acc = 0;
        if ((S.fpsT += dt) >= 1) { S.fps = S.fpsCount / S.fpsT; S.fpsCount = 0; S.fpsT = 0; }
        if ((S.saveTimer += dt) > 3) { S.saveTimer = 0; persistSram(false); }
      },

      render: function(c, g) {
        S.tick0 = 0; S.ticked = false;                  // new display frame: new time budget
        if (S.running) {
          var fp = S.M._gba_frame_ptr() >> 1, src = S.M.HEAPU16;
          for (var i = 0; i < W * H; i++) pix[i] = table[src[fp + i]];
          octx.putImageData(img, 0, 0);
          c.imageSmoothingEnabled = !!settings.smooth;
          c.imageSmoothingQuality = 'high';
          c.drawImage(off, 0, 0, W, H);
          if (settings.scanlines) {
            c.fillStyle = settings.scanlines === 2 ? 'rgba(0,0,0,.32)' : 'rgba(0,0,0,.16)';
            for (var y = 0; y < H; y++) c.fillRect(0, y + 0.55, W, 0.45);
          }
        } else {
          c.fillStyle = '#0a1020'; c.fillRect(0, 0, W, H);
          c.fillStyle = g.color(0.9); c.font = 'bold 20px "JetBrains Mono", monospace'; c.textAlign = 'center';
          c.fillText('GAME BOY ADVANCE', W / 2, H / 2 - 4);
          c.fillStyle = 'rgba(230,237,243,.6)'; c.font = '9px "JetBrains Mono", monospace';
          c.fillText('choose a game in the menu', W / 2, H / 2 + 14);
          c.textAlign = 'left';
        }
        c.font = '9px "JetBrains Mono", monospace';
        if (settings.fps && S.running) { c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(2, 2, 46, 12); c.fillStyle = '#7ee787'; c.fillText(S.fps.toFixed(1) + ' fps', 5, 11); }
        if (S.fast && S.running) { c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(W - 32, 2, 30, 12); c.fillStyle = '#fff'; c.fillText('▶▶ ×' + settings.ffSpeed, W - 30, 11); }
        if (g.paused && S.running && !menu.classList.contains('is-open')) {
          c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(0, 0, W, H);
          c.fillStyle = '#fff'; c.textAlign = 'center'; c.font = 'bold 16px "JetBrains Mono", monospace';
          c.fillText('PAUSED', W / 2, H / 2); c.font = '9px "JetBrains Mono", monospace';
          c.fillText('P to resume · ' + keyLabel(settings.keys.menu) + ' for the menu', W / 2, H / 2 + 14);
          c.textAlign = 'left';
        }
        if (S.toastT > 0) {
          c.fillStyle = 'rgba(0,0,0,.65)'; c.fillRect(0, H - 15, W, 15);
          c.fillStyle = '#fff'; c.fillText(S.toast, 4, H - 4);
        }
        var quiet = g.paused || !S.running;
        if (audio && quiet !== S.quiet) { S.quiet = quiet; if (quiet) audio.suspend(); else audio.resume(); }
      },

      exit: function() {
        persistSram(true);
        if (dl) dl.ctrl.abort();
        if (audio) { audio.clear(); audio.suspend(); }
        if (S.pad) S.pad.remove();
        if (menu.parentNode) menu.parentNode.removeChild(menu);
        window.removeEventListener('keydown', onMenuKey, true);
        window.removeEventListener('keyup', onMenuKeyUp, true);
        window.removeEventListener('pagehide', onHide);
        if (S.M) S.M._gba_set_keys(0);
        session = null;
      }
    });
    function onHide() { persistSram(true); }
    window.addEventListener('pagehide', onHide);
  }

  // Buttons on the screen of phones and tablets
  var PAD = [['L', 'gba-l', 'l'], ['R', 'gba-r', 'r'], ['▲', 'gba-up', 'up'], ['◀', 'gba-left', 'left'], ['▶', 'gba-right', 'right'],
             ['▼', 'gba-down', 'down'], ['B', 'gba-b', 'b'], ['A', 'gba-a', 'a'], ['SELECT', 'gba-select', 'select'],
             ['START', 'gba-start', 'start'], ['☰', 'gba-menu-btn', 'menu']];

  // ── Entry points for emu-loader.js (command, ROM dropped on the terminal) ──
  function openFile(f) {
    if (!session) openEmulator(window.Terminal.ctx);
    if (session) session.readLocal(f);
  }

  function run(args, ctx) {
    var sub = (args[0] || '').toLowerCase();
    if (sub !== 'help') ensureAudio();                 // needs this key press (autoplay rules)
    if (sub === 'help') {
      var k = settings.keys;
      ctx.printLines([
        'Game Boy Advance emulator — gpSP compiled to WebAssembly (GPL-2.0), open-source BIOS',
        '  gba            menu: ' + (libraryUrl ? 'ROM library, ' : '') + 'ROM from your computer, settings',
        '  gba last       reload the last ROM',
        '  gba settings   controls, video, audio',
        'Everything runs in your browser: nothing is uploaded.',
        'Keys: arrows · ' + keyLabel(k.a) + ' = A · ' + keyLabel(k.b) + ' = B · ' + keyLabel(k.l) + ' / ' + keyLabel(k.r) + ' = L / R · ' +
          keyLabel(k.start) + ' = Start · ' + keyLabel(k.select) + ' = Select',
        '      ' + keyLabel(k.fast) + ' (hold) = fast forward · ' + keyLabel(k.save) + ' / ' + keyLabel(k.load) + ' = save / load state · ' +
          keyLabel(k.menu) + ' = menu · Esc = quit',
        'Saves: kept in this browser; download / import .sav or link a .sav file on your PC from the menu.'
      ], 'term-out');
      return;
    }
    if (sub === 'last') {
      get('lastrom').then(function(r) {
        if (!r || !r.data) { ctx.printLine('gba: no previous ROM in this browser — type gba', 'term-out-dim'); return; }
        openEmulator(ctx, { rom: { data: new Uint8Array(r.data), name: r.name } });
      });
      return;
    }
    openEmulator(ctx, { screen: sub === 'settings' ? 'settings' : 'home' });
  }

  window.InfopsGBA = { run: run, openFile: openFile };
})();
