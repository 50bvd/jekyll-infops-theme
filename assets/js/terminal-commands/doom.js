/**
 * terminal-commands/doom.js — Doom (doomgeneric → WebAssembly).
 *
 *   doom            menu: play, use your own WAD, settings
 *   doom 1 … 9      start Freedoom directly on that level
 *   doom settings   video, sound, controls
 *   doom help       keys
 *
 * The site ships episode 1 of Freedoom, a free game made for the Doom engine
 * (BSD licence, ~5 MB, downloaded when you press Play). The original games
 * work too with your own WAD file (doom.wad, doom2.wad…): it is read by the
 * browser and never uploaded. Built by tools/doom/build.sh (GPL-2.0).
 * Saved games and Doom's settings are kept per WAD in IndexedDB.
 * Loaded by emu-loader.js, after emu-core.js.
 */
(function() {
  'use strict';
  var E = window.InfopsEmu;
  if (!E) return;
  var h = E.h, btn = E.btn, row = E.row;
  var W = 320, H = 240;                    // 320×200 pixels shown in 4:3, as on a CRT
  var PW = 320, PH = 200, TIC = 1 / 35, MAX_WAD = 64 * 1024 * 1024;
  var FREEDOOM = { name: 'Freedoom — episode 1', file: 'freedoom1.wad', url: 'vendor/doom/freedoom-e1.wad.gz?v=1300', size: 4917142 };
  var SKEY = 'infops-doom-settings';
  var settings = E.loadSettings(SKEY, { smooth: false, run: true, mouse: 4, volume: 0.8, mute: false, skill: 3 });
  function saveSettings() { E.saveSettings(SKEY, settings); }
  var db = E.store('infops-doom');

  // ── Keys: physical position (e.code) → Doom key code ─────────────────────
  // WASD = the same places on an AZERTY keyboard (ZQSD)
  var K = { up: 0xad, down: 0xaf, left: 0xac, right: 0xae, fire: 0xa3, use: 0xa2, stepL: 0xa0, stepR: 0xa1,
            enter: 13, esc: 27, tab: 9, shift: 0xb6, alt: 0xb8, prev: 0x5b, next: 0x5d };
  var CODES = {
    ArrowUp: K.up, ArrowDown: K.down, ArrowLeft: K.left, ArrowRight: K.right,
    KeyW: K.up, KeyS: K.down, KeyA: K.stepL, KeyD: K.stepR,
    ControlLeft: K.fire, ControlRight: K.fire, KeyF: K.fire, Space: K.use, KeyE: K.use,
    ShiftLeft: K.shift, ShiftRight: K.shift, AltLeft: K.alt, AltRight: K.alt,
    Enter: K.enter, NumpadEnter: K.enter, Escape: K.esc, Tab: K.tab, Backspace: 0x7f, Pause: 0xff,
    Digit1: 0x31, Digit2: 0x32, Digit3: 0x33, Digit4: 0x34, Digit5: 0x35, Digit6: 0x36, Digit7: 0x37,
    Minus: 0x2d, Equal: 0x3d,
    F1: 0xbb, F2: 0xbc, F3: 0xbd, F4: 0xbe, F6: 0xc0, F7: 0xc1, F8: 0xc2, F9: 0xc3, F10: 0xc4   // F5, F11, F12: browser
  };
  // Phones: the letters on the buttons are the class names of the GBA pad
  var PAD = [['▲', 'gba-up', 'up'], ['▼', 'gba-down', 'down'], ['◀', 'gba-left', 'left'], ['▶', 'gba-right', 'right'],
             ['⇤', 'gba-l', 'stepL'], ['⇥', 'gba-r', 'stepR'], ['FIRE', 'gba-a', 'fire'], ['USE', 'gba-b', 'use'],
             ['WEAPON', 'gba-select', 'next'], ['OK', 'gba-start', 'enter'], ['☰', 'gba-menu-btn', 'esc']];

  // ── WAD files ────────────────────────────────────────────────────────────
  // Names tell the engine which game it is; otherwise the maps do
  var KNOWN = /^(doom|doom1|doom2|plutonia|tnt|freedoom1|freedoom2|freedm|chex|hacx)\.wad$/;
  function wadInfo(b, name) {
    var magic = String.fromCharCode(b[0], b[1], b[2], b[3]);
    if (magic === 'PWAD') throw new Error('this WAD is an add-on (PWAD): a complete game file is needed (doom.wad, doom2.wad…)');
    if (magic !== 'IWAD') throw new Error('not a WAD file');
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength), n = dv.getUint32(4, true), off = dv.getUint32(8, true), lumps = {};
    if (off + n * 16 > b.length) throw new Error('this WAD file is incomplete');
    for (var i = 0; i < n; i++) {
      var s = '';
      for (var k = 0; k < 8 && b[off + i * 16 + 8 + k]; k++) s += String.fromCharCode(b[off + i * 16 + 8 + k]);
      lumps[s.toUpperCase()] = true;
    }
    if (!lumps.STBAR || !lumps.PLAYPAL || !(lumps.E1M1 || lumps.MAP01)) throw new Error('this WAD is not a Doom game (Heretic, Hexen and Strife are not supported)');
    var file = name.replace(/^.*[\\/]/, '').toLowerCase();
    return { file: KNOWN.test(file) ? file : lumps.MAP01 ? 'doom2.wad' : 'doom.wad', episodes: !lumps.MAP01 };
  }

  // ── Session (one game window at a time) ──────────────────────────────────
  var session = null, audio = null;
  function applyVolume() { if (audio) audio.volume(settings.mute ? 0 : settings.volume); }
  function ensureAudio() {
    if (!audio) try { audio = E.makeAudio(44100); } catch (e) { audio = null; }
    applyVolume();
    if (audio) audio.resume();
  }

  function openDoom(ctx, opts) {
    ensureAudio();                         // from this key press or click (autoplay rules)
    if (session) { if (opts.play) opts.play(session); else session.showMenu(opts.screen); return; }

    var win = document.getElementById('hero-terminal'), canvas = ctx.canvas;
    var S = session = { M: null, running: false, acc: 0, id: '', stamp: '', saveT: 0, error: '', busy: '', dx: 0, buttons: 0,
                        pad: null, g: null, quiet: null, unlockAt: 0, tick0: 0, cost: 0 };
    var off = document.createElement('canvas'); off.width = PW; off.height = PH;
    var octx = off.getContext('2d'), img = octx.createImageData(PW, PH);

    // ── saved games: files of the engine's virtual disk ⇄ IndexedDB ──
    var DIR = '/.savegame';
    function files() {
      var fs = S.M.FS, out = ['/.default.cfg', '/.doomgenericdoom.cfg'];
      try { fs.readdir(DIR).forEach(function(f) { if (/^doomsav\d\.dsg$/.test(f)) out.push(DIR + '/' + f); }); } catch (e) {}
      return out.filter(function(p) { return fs.analyzePath(p).exists; });
    }
    function persist() {
      if (!S.M || !S.id) return;
      var stamp = '', data = {};
      files().forEach(function(p) { var st = S.M.FS.stat(p); stamp += p + +st.mtime + ':' + st.size + ' '; });
      if (stamp === S.stamp) return;
      S.stamp = stamp;
      files().forEach(function(p) { data[p] = S.M.FS.readFile(p); });
      db.put('saves:' + S.id, data);
    }
    function restore(M, data) {
      try { M.FS.mkdir(DIR); } catch (e) {}
      Object.keys(data || {}).forEach(function(p) { M.FS.writeFile(p, data[p]); });
    }

    // ── engine life cycle: each game is a new instance (Doom cannot restart) ──
    function stopEngine() {
      if (!S.M) return;
      if (S.running && !S.ended) { try { S.M._doom_save_config(); } catch (e) {} }
      try { persist(); } catch (e) {}
      S.M = null; S.running = false; S.id = '';
      release();
      if (audio) audio.clear();
    }
    // Called by the engine: quit from Doom's menu (no message) or fatal error
    function onExit(msg) { S.ended = true; S.exitMsg = msg; }
    // Runs engine code; false when the engine ended during the call
    function guard(fn) {
      try { fn(); } catch (e) { if (!S.ended) { S.ended = true; S.exitMsg = E.message(e); } }
      if (!S.ended) return true;
      var msg = S.exitMsg;
      stopEngine();
      if (msg) fail(new Error('Doom stopped: ' + msg));
      else setTimeout(function() { if (session === S) ctx.stopGame(); }, 0);
      return false;
    }

    function play(bytes, name, own, map) {
      S.error = ''; S.busy = 'Starting ' + name + '…'; screen = 'busy'; render();
      var ready = E.isZip(bytes) ? E.unzip(bytes, /\.wad$/i, MAX_WAD).then(function(z) { name = z.name; return z.data; })
        : bytes[0] === 0x1f && bytes[1] === 0x8b ? E.inflate(bytes, 'gzip', MAX_WAD) : Promise.resolve(bytes);
      var info, id;
      return ready.then(function(wad) {
        info = own ? wadInfo(wad, name) : { file: FREEDOOM.file, episodes: true };
        id = info.file + '-' + wad.length;
        return Promise.all([
          E.loadCore({ dir: 'vendor/doom/', name: 'doom', factory: 'createDoom' }, { onDoomExit: onExit, print: function() {}, printErr: function() {} }),
          db.get('saves:' + id)
        ]).then(function(r) {
          if (session !== S) return;                       // closed while loading
          var M = r[0];
          stopEngine();
          E.explainCore(M, 'doom', ctx.printLine);
          restore(M, r[1]);
          M.FS.writeFile('/' + info.file, wad);
          if (own) db.put('lastwad', { name: name, data: wad });
          S.M = M; S.id = id; S.ended = false; S.exitMsg = ''; S.stamp = ''; S.acc = 0;
          var p = E.cstr(M, '/' + info.file);
          if (!guard(function() { M._doom_start(p, map && info.episodes ? 1 : 0, map || 0, settings.skill); })) return;
          M._doom_always_run(settings.run ? 1 : 0);
          S.running = true;
          closeMenu();
          ctx.printLine('doom: ' + name, 'term-out-bold');
        });
      }).catch(fail);
    }
    function playFreedoom(map) {
      S.error = '';
      dl = { name: FREEDOOM.name, size: FREEDOOM.size, ctrl: new AbortController(), update: function() {} };
      screen = 'progress'; showMenu(screen);
      return E.download(E.abs(FREEDOOM.url), MAX_WAD, function(got) { dl.update(got, 0); }, dl.ctrl.signal)
        .then(function(b) { if (session === S) return play(b, FREEDOOM.name, false, map); })
        .catch(function(e) {
          if (session !== S) return;
          if (e && e.name === 'AbortError') { screen = 'home'; render(); } else fail(e);
        });
    }
    function readLocal(f) {
      if (!/\.(wad|zip)$/i.test(f.name)) { fail(new Error('expected a .wad or .zip file')); return; }
      if (f.size > MAX_WAD) { fail(new Error('file too large')); return; }
      f.arrayBuffer().then(function(b) { return play(new Uint8Array(b), f.name, true); }).catch(fail);
    }
    function fail(e) {
      if (session !== S) return;
      S.error = E.downloadError(e);
      ctx.printLine('doom: ' + S.error, 'term-out-error');
      showMenu('home');
    }

    // ── menu (HTML panel over the game; Doom's own menu is on Esc) ──
    var menu = h('div', 'gba-menu', null, { role: 'dialog', 'aria-label': 'Doom' }), screen = 'home', dl = null;
    function isOpen() { return menu.classList.contains('is-open'); }
    function render() {
      menu.replaceChildren();
      var box = h('div', 'gba-menu-box'), head = h('div', 'gba-menu-head'), body = h('div', 'gba-menu-body');
      menu.appendChild(box); box.appendChild(head); box.appendChild(body);
      head.appendChild(h('strong', null, '👹 Doom'));
      head.appendChild(btn('✕', function() { if (S.running) closeMenu(); else ctx.stopGame(); }, 'gba-close'));
      head.lastChild.setAttribute('aria-label', 'Close');
      if (S.error) {
        var err = h('div', 'gba-error', null, { role: 'alert' });
        err.appendChild(h('strong', null, 'Could not start the game'));
        err.appendChild(h('span', null, S.error));
        body.appendChild(err);
      }
      if (screen === 'progress') { E.progress(body, dl); return; }
      if (screen === 'busy') { body.appendChild(h('p', 'gba-progress-title', S.busy)); return; }
      if (screen === 'settings') { renderSettings(body); return; }

      var g = h('div', 'gba-grid');
      if (S.running) g.appendChild(btn('▶ Resume', closeMenu, 'is-primary'));
      g.appendChild(btn('▶ Play Freedoom', function() { playFreedoom(); }, S.running ? '' : 'is-primary'));
      var own = btn('📂 Your own WAD…', function() { E.pickFile('.wad,.zip').then(function(f) { if (f && session === S) readLocal(f); }); });
      g.appendChild(own);
      g.appendChild(btn('⚙ Settings', function() { screen = 'settings'; render(); }));
      db.get('lastwad').then(function(r) {
        if (r && r.data && own.isConnected) g.insertBefore(btn('▶ ' + r.name, function() { play(new Uint8Array(r.data), r.name, true); }), own);
      });
      body.appendChild(g);
      body.appendChild(h('h4', null, 'Controls'));
      body.appendChild(keysTable(ctx.isTouch()));
      body.appendChild(h('p', 'gba-muted gba-foot', 'Freedoom is a free game for the Doom engine (' + E.fmtSize(FREEDOOM.size) +
        ' download). Your own doom.wad or doom2.wad works too: it stays in your browser, nothing is uploaded.'));
    }
    function renderSettings(body) {
      var form = E.controls(settings, saveSettings);
      body.appendChild(h('h4', null, 'Game'));
      body.appendChild(row('Always run', form.check('run', function() { if (S.M) S.M._doom_always_run(settings.run ? 1 : 0); })));
      body.appendChild(row('Mouse sensitivity', form.range('mouse', 1, 12, 0.5)));
      body.appendChild(row('Difficulty of “doom 1” … “doom 9”', form.select('skill', [[1, 'Very easy'], [2, 'Easy'], [3, 'Normal'], [4, 'Hard'], [5, 'Nightmare']])));
      body.appendChild(h('h4', null, 'Video & sound'));
      body.appendChild(row('Smoothing', form.check('smooth')));
      body.appendChild(row('Volume', form.range('volume', 0, 1, 0.05, applyVolume)));
      body.appendChild(row('Mute', form.check('mute', applyVolume)));
      body.appendChild(btn('← Back', function() { screen = 'home'; render(); }, 'is-primary'));
    }
    function showMenu(scr) {
      screen = scr || 'home';
      release();
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      render();
      menu.classList.add('is-open');
      var first = menu.querySelector('.is-primary');
      if (first) try { first.focus({ preventScroll: true }); } catch (e) {}
    }
    function closeMenu() {
      menu.classList.remove('is-open');
      if (menu.contains(document.activeElement)) document.activeElement.blur();
      if (audio) audio.resume();
    }
    S.showMenu = showMenu; S.readLocal = readLocal; S.playFreedoom = playFreedoom;

    // keys while the panel is open: never reach the game
    function onMenuKey(e) {
      if (!isOpen()) return;
      e.stopPropagation();
      if (e.type !== 'keydown' || e.key !== 'Escape') return;
      e.preventDefault();
      if (screen === 'progress') dl.ctrl.abort();
      else if (screen === 'settings') { screen = 'home'; render(); }
      else if (S.running) closeMenu();
      else if (screen !== 'busy') ctx.stopGame();
    }
    window.addEventListener('keydown', onMenuKey, true);
    window.addEventListener('keyup', onMenuKey, true);

    // ── input ──
    var held = {};
    function key(code, down, ch) {
      if (!S.running || (!down && !held[code])) return;
      if (down) held[code] = true; else delete held[code];
      S.M._doom_key(down ? 1 : 0, code, ch || 0);
    }
    function tap(code) { key(code, true); key(code, false); }
    function release() {
      if (S.M && S.running) Object.keys(held).forEach(function(c) { S.M._doom_key(0, +c, 0); });
      held = {}; S.buttons = 0; S.dx = 0;
    }
    // Mouse: click the picture to capture it, Esc gives it back
    function locked() { return document.pointerLockElement === canvas; }
    function onMouseDown(e) {
      if (!S.running || isOpen()) return;
      e.preventDefault();
      if (audio) audio.resume();
      if (!locked()) {
        if (ctx.isTouch() || !canvas.requestPointerLock) return;
        var p = canvas.requestPointerLock();
        if (p && p.catch) p.catch(function() {});         // refused just after Esc: click again
        return;
      }
      if (e.button === 0) S.buttons |= 1;
      else if (e.button === 2) key(K.use, true);
    }
    function onMouseUp(e) { if (e.button === 0) S.buttons &= ~1; else if (e.button === 2) key(K.use, false); }
    function onMouseMove(e) { if (locked()) S.dx += e.movementX * settings.mouse; }
    function onWheel(e) { if (S.running && locked()) { e.preventDefault(); tap(e.deltaY > 0 ? K.next : K.prev); } }
    function onContext(e) { if (S.running) e.preventDefault(); }
    function onLock() {
      if (locked() || !S.running) return;
      release();
      S.unlockAt = performance.now();
      if (!isOpen() && !document.hidden && S.M._doom_in_level() && !S.M._doom_in_menu()) tap(K.esc);   // Esc = pause menu
    }
    // Phones: drag on the picture to look around
    var tx = null;
    function onTouch(e) {
      var t = e.touches[0];
      if (e.type === 'touchmove' && tx != null && t) S.dx += (t.clientX - tx) * settings.mouse;
      tx = t ? t.clientX : null;
    }
    canvas.addEventListener('mousedown', onMouseDown);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContext);
    ['touchstart', 'touchmove', 'touchend'].forEach(function(t) { canvas.addEventListener(t, onTouch, { passive: true }); });
    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('pointerlockchange', onLock);
    // Ctrl (fire) + W (forward) is also "close the tab": ask before losing the game
    function onLeave(e) { if (S.running && !S.ended && S.M._doom_in_level()) { e.preventDefault(); e.returnValue = ''; } }
    function onHide() { try { persist(); } catch (e) {} }
    window.addEventListener('beforeunload', onLeave);
    window.addEventListener('pagehide', onHide);

    S.g = ctx.createGame({
      name: 'doom', title: '👹 Doom', controls: 'doom help for the keys · Ctrl+C quit',
      width: W, height: H, rawKeys: true, touchTop: true, pauseOverlay: false,

      init: function() {
        if (win) { win.appendChild(menu); win.classList.add('is-doom'); }
        if (ctx.isTouch() && win) S.pad = E.touchPad(win, PAD, function(id, down) { key(K[id], down); });
        showMenu(opts.screen);
        if (opts.play) opts.play(S);
      },

      onKey: function(g, k, down, e) {
        if (!S.running || isOpen() || (e.metaKey && down)) return;
        var code = CODES[e.code];
        if (!code) {                                     // other letters: cheats, "press Y"
          if (k.length !== 1 || k.charCodeAt(0) > 126) return;
          code = k.toLowerCase().charCodeAt(0);
        }
        e.preventDefault();
        if (down && e.repeat && !S.M._doom_in_menu()) return;
        // Esc also releases the mouse, which has already opened the menu
        if (code === K.esc && performance.now() - S.unlockAt < 300) return;
        key(code, down, down && k.length === 1 && k.charCodeAt(0) < 127 ? k.charCodeAt(0) : 0);
      },

      onBlur: release,
      onHidden: function(g, hidden) { g.paused = hidden; if (hidden) { release(); onHide(); } },

      update: function(g, dt) {
        if (!S.running || isOpen()) return;
        S.acc += dt;
        if (!S.tick0) S.tick0 = performance.now();
        while (S.acc >= TIC) {
          S.acc -= TIC;
          // too slow (JavaScript core, no JIT): drop the late time instead of
          // piling it up, the game slows down but stays responsive
          if (performance.now() - S.tick0 > 25) { S.acc = 0; break; }
          if (S.dx || S.buttons !== S.sent) {
            S.M._doom_mouse(S.buttons, Math.round(S.dx));
            S.sent = S.buttons; S.dx = 0;
          }
          if (!guard(S.M._doom_tick)) return;
          if (audio) audio.push(S.M.HEAP16, S.M._doom_audio_ptr(), S.M._doom_audio_frames());
        }
        if ((S.saveT += dt) > 2) { S.saveT = 0; persist(); }
      },

      render: function(c, g) {
        S.tick0 = 0;
        if (S.running) {
          var id = S.M._doom_frame_id();
          if (id !== S.frame) {
            S.frame = id;
            var p = S.M._doom_frame_ptr();
            img.data.set(S.M.HEAPU8.subarray(p, p + PW * PH * 4));
            octx.putImageData(img, 0, 0);
          }
          c.imageSmoothingEnabled = settings.smooth;
          c.drawImage(off, 0, 0, W, H);
        } else {
          c.fillStyle = '#120606'; c.fillRect(0, 0, W, H);
          c.fillStyle = '#d43b2a'; c.textAlign = 'center'; c.font = 'bold 44px "JetBrains Mono", monospace';
          c.fillText('DOOM', W / 2, H / 2 + 10); c.textAlign = 'left';
        }
        var quiet = g.paused || !S.running || isOpen();
        if (audio && quiet !== S.quiet) { S.quiet = quiet; if (quiet) { audio.clear(); audio.suspend(); } else audio.resume(); }
      },

      exit: function() {
        if (dl) dl.ctrl.abort();
        stopEngine();
        session = null;
        if (locked()) document.exitPointerLock();
        if (audio) audio.suspend();
        if (S.pad) S.pad.remove();
        menu.remove();
        if (win) win.classList.remove('is-doom');
        window.removeEventListener('keydown', onMenuKey, true);
        window.removeEventListener('keyup', onMenuKey, true);
        canvas.removeEventListener('mousedown', onMouseDown);
        canvas.removeEventListener('wheel', onWheel);
        canvas.removeEventListener('contextmenu', onContext);
        ['touchstart', 'touchmove', 'touchend'].forEach(function(t) { canvas.removeEventListener(t, onTouch); });
        document.removeEventListener('mouseup', onMouseUp);
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('pointerlockchange', onLock);
        window.removeEventListener('beforeunload', onLeave);
        window.removeEventListener('pagehide', onHide);
      }
    });
  }

  var KEYS = [
    ['Move', 'WASD (ZQSD) or ↑ ↓'], ['Turn', 'mouse (click the picture) or ← →'], ['Fire', 'left click, Ctrl or F'],
    ['Open doors, switches', 'E, Space or right click'], ['Weapons', '1 – 7 or mouse wheel'], ['Map', 'Tab'],
    ['Save / load', 'F2 / F3 (quick: F6 / F9)'], ['Doom menu, pause', 'Esc']
  ];
  var TOUCH = [['Move and turn', 'arrows'], ['Look around', 'drag on the picture'], ['Step aside', '⇤ ⇥'], ['Menu, pause', '☰, then arrows and OK']];
  function keysTable(touch) {
    var dl = h('dl', 'gba-keys');
    (touch ? TOUCH : KEYS).forEach(function(k) { dl.appendChild(h('dt', null, k[0])); dl.appendChild(h('dd', null, k[1])); });
    return dl;
  }

  // ── Entry points for emu-loader.js ───────────────────────────────────────
  function openFile(f) {
    openDoom(window.Terminal.ctx, { play: function(S) { S.readLocal(f); } });
  }
  function run(args, ctx) {
    var sub = (args[0] || '').toLowerCase();
    if (sub === 'help') {
      ctx.printLines(['Doom — doomgeneric compiled to WebAssembly (GPL-2.0)',
        '  doom            menu: Freedoom episode 1, or your own WAD (doom.wad, doom2.wad…)',
        '  doom 1 … 9      start Freedoom on that level',
        '  doom settings   mouse, difficulty, sound'].concat(KEYS.map(function(k) { return '  ' + (k[0] + '                      ').slice(0, 22) + k[1]; }),
        ['Quit: Ctrl+C, or Quit Game in the Doom menu. Saved games stay in this browser.']), 'term-out');
      return;
    }
    if (sub && sub !== 'settings' && !/^[1-9]$/.test(sub)) { ctx.printLine('doom: unknown option "' + sub + '" — try doom help', 'term-out-error'); return; }
    openDoom(ctx, /^\d$/.test(sub) ? { play: function(S) { S.playFreedoom(+sub); } } : { screen: sub === 'settings' ? 'settings' : 'home' });
  }

  window.InfopsDoom = { run: run, openFile: openFile, isOpen: function() { return !!session; } };
})();
