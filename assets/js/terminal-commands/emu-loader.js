/**
 * terminal-commands/emu-loader.js — registers the heavy commands (`gba`,
 * `doom`) and downloads their code only when it can be needed: when one is
 * typed, or when a ROM / WAD / save is dropped on the terminal.
 * The page therefore renders without them, which matters on phones; on a
 * computer the small frontends are also fetched once the page is idle
 * (never the emulators themselves), so the first command starts at once.
 *
 * The files are found next to this script: …/js/terminal.bundle.js?v=…
 * (bundled) or …/js/terminal-commands/emu-loader.js?v=…
 */
(function() {
  'use strict';
  var me = document.currentScript;
  var m = me && /^(.*\/js\/)(?:terminal\.bundle|terminal-commands\/emu-loader)\.js(\?v=\d+)?$/.exec(me.src || '');
  if (!window.Terminal || !m) return;
  var dir = m[1] + 'terminal-commands/', ver = m[2] || '';

  var loading = {};
  function script(name, global) {
    if (window[global]) return Promise.resolve(window[global]);
    if (!loading[name]) {
      loading[name] = new Promise(function(resolve, reject) {
        var s = document.createElement('script');
        s.src = dir + name + '.js' + ver;
        s.async = true;
        s.onload = function() {
          if (window[global]) resolve(window[global]);
          else reject(new Error(name + '.js did not start'));
        };
        s.onerror = function() {
          loading[name] = null;                    // a retry downloads it again
          s.remove();
          reject(new Error('cannot download ' + name + '.js'));
        };
        document.head.appendChild(s);
      });
    }
    return loading[name];
  }
  // shared code first (WebAssembly loading, sound, storage, menus)
  function load(app) {
    return script('emu-core', 'InfopsEmu').then(function() { return script(app.file, app.global); });
  }

  var GBA  = { file: 'gba',  global: 'InfopsGBA' };
  var DOOM = { file: 'doom', global: 'InfopsDoom' };

  function command(app, def) {
    def.run = function(args, ctx) {
      if (window[app.global]) { window[app.global].run(args, ctx); return; }
      ctx.printLine(def.name + ': loading…', 'term-out-dim');
      load(app).then(function(a) { a.run(args, ctx); },
                     function(e) { ctx.printLine(def.name + ': ' + e.message, 'term-out-error'); });
    };
    window.Terminal.register(def);
  }
  command(GBA,  { name: 'gba',  aliases: ['gameboy'],  help: ['gba [last|settings]', 'Game Boy Advance emulator', 'games'], touch: { drag: true } });
  command(DOOM, { name: 'doom', aliases: ['freedoom'], help: ['doom [1-9]', 'Doom: Freedoom episode 1, or your own WAD', 'games'], touch: { drag: true } });

  // Files dropped on the terminal: .wad → doom; .gba / .sav → gba; .zip → the
  // one that is open, gba by default
  var term = document.getElementById('hero-terminal');
  function appFor(file) {
    if (/\.wad$/i.test(file.name)) return DOOM;
    if (/\.zip$/i.test(file.name) && window.InfopsDoom && window.InfopsDoom.isOpen()) return DOOM;
    return GBA;
  }
  if (term) {
    var hasFiles = function(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; };
    term.addEventListener('dragover', function(e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      term.classList.add('is-dropping');
    });
    term.addEventListener('dragleave', function(e) {
      if (!term.contains(e.relatedTarget)) term.classList.remove('is-dropping');
    });
    term.addEventListener('drop', function(e) {
      term.classList.remove('is-dropping');
      if (!hasFiles(e)) return;
      e.preventDefault();
      var f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      var app = appFor(f);
      load(app).then(function(a) { a.openFile(f); }, function(err) {
        window.Terminal.ctx.printLine(app.file + ': ' + err.message, 'term-out-error');
      });
    });
  }

  // Idle preload of the frontends: computers only, not on slow / metered links
  var c = navigator.connection;
  if (window.Terminal.ctx.isTouch() || (c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || '')))) return;
  var later = function() {
    var idle = window.requestIdleCallback || function(fn) { return setTimeout(fn, 1500); };
    idle(function() { [GBA, DOOM].forEach(function(a) { load(a).catch(function() {}); }); }, { timeout: 5000 });
  };
  if (document.readyState === 'complete') later();
  else window.addEventListener('load', later, { once: true });
})();
