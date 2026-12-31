/**
 * terminal-commands/emu-core.js — what the emulators (`gba`, `doom`) share:
 *   · loadCore()   WebAssembly, whatever the browser or antivirus allows
 *   · makeAudio()  sound output (audio thread, or the page as a fallback)
 *   · store()      IndexedDB key-value storage, local to this browser
 *   · files        downloads with progress, file picker, zip
 *   · menus        DOM helpers, on-screen buttons for phones
 * Loaded by emu-loader.js before the first emulator. Exposes window.InfopsEmu.
 */
(function() {
  'use strict';
  var scriptSrc = (document.currentScript && document.currentScript.src) || '';
  var base = scriptSrc ? scriptSrc.replace(/js\/terminal-commands\/emu-core\.js.*$/, '') : '/assets/';
  // same ?v=<build> as this script: glue code and .wasm must always match
  var ver = (scriptSrc.match(/\?v=[\w.-]+/) || [''])[0];
  var abs = function(path) { return new URL(base + path, location.href).href; };

  // ── WebAssembly ──────────────────────────────────────────────────────────
  // The same core is built twice: WebAssembly, and plain JavaScript (slower).
  // Tried in this order, moving on whenever a step fails:
  //   1. WebAssembly compiled by the page;
  //   2. WebAssembly compiled by a worker: some antivirus products (Kaspersky…)
  //      replace the page's Content-Security-Policy with their own, without
  //      'wasm-unsafe-eval', but leave the worker's alone (gba-compile-worker.js);
  //   3. the JavaScript build, which needs no permission at all.
  var MINIMAL = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
  function message(e) { return String((e && e.message) || e); }

  // Policies that blocked WebAssembly (page and worker): they name the culprit
  var blockedBy = [];
  document.addEventListener('securitypolicyviolation', function(e) {
    if (/^wasm/.test(e.blockedURI) && e.originalPolicy) blockedBy.push(e.originalPolicy);
  });

  function pageRefusal() {                 // '' when this page may compile WebAssembly
    if (typeof WebAssembly !== 'object') return 'WebAssembly is disabled in this browser';
    try { new WebAssembly.Module(MINIMAL); return ''; } catch (e) { return message(e); }
  }
  function compileInPage(url) {
    var why = pageRefusal();
    if (why) return Promise.reject(new Error(why));
    var plain = function() {
      return fetch(url, { credentials: 'same-origin' }).then(function(r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.arrayBuffer();
      }).then(function(b) { return WebAssembly.compile(b); });
    };
    // compiles while downloading; needs the application/wasm type → else plain
    if (!WebAssembly.compileStreaming) return plain();
    return WebAssembly.compileStreaming(fetch(url, { credentials: 'same-origin' })).catch(plain);
  }
  function compileInWorker(url) {
    if (typeof WebAssembly !== 'object') return Promise.reject(new Error('WebAssembly is disabled in this browser'));
    return new Promise(function(resolve, reject) {
      var w = new Worker(abs('js/terminal-commands/gba-compile-worker.js') + ver);
      var done = function(fn, v) { clearTimeout(t); w.terminate(); fn(v); };
      var t = setTimeout(function() { done(reject, new Error('worker timeout')); }, 30000);
      w.onmessage = function(e) {
        if (e.data && e.data.module) done(resolve, e.data.module);
        else {
          if (e.data && e.data.policy) blockedBy.push(e.data.policy);
          done(reject, new Error((e.data && e.data.error) || 'worker error'));
        }
      };
      w.onmessageerror = function() { done(reject, new Error('the module could not be handed back')); };
      w.onerror = function(e) { e.preventDefault(); done(reject, new Error(e.message || 'worker error')); };
      w.postMessage(url);
    });
  }
  function loadScript(url, name) {
    return new Promise(function(resolve, reject) {
      if (typeof window[name] === 'function') { resolve(window[name]); return; }
      var s = document.createElement('script');
      s.src = url; s.async = true;
      s.onload = function() { typeof window[name] === 'function' ? resolve(window[name]) : reject(new Error('core did not load')); };
      s.onerror = function() { s.remove(); reject(new Error('cannot download ' + url.split('?')[0])); };
      document.head.appendChild(s);
    });
  }
  function merge(a, b) { var o = {}; [a, b].forEach(function(x) { Object.keys(x || {}).forEach(function(k) { o[k] = x[k]; }); }); return o; }

  // core = { dir: 'vendor/gpsp/', name: 'gpsp', factory: 'createGpsp' }: files
  // <name>.js + <name>.wasm, and <name>-js.js (factory + 'Js').
  // Resolves to a new instance with .coreKind = wasm | wasm-worker | js and,
  // for js, .wasmWhy = { page, worker }. The compiled module is kept, so
  // another instance starts instantly.
  var compiled = {};
  function instantiate(core, module, options) {
    return loadScript(abs(core.dir + core.name + '.js') + ver, core.factory).then(function(create) {
      return new Promise(function(resolve, reject) {
        create(merge(options, {
          instantiateWasm: function(imports, done) {
            // the glue code never reports a failure here: do it ourselves
            WebAssembly.instantiate(module, imports).then(function(i) { done(i, module); }).catch(reject);
            return {};
          }
        })).then(resolve, reject);
      });
    });
  }
  function loadCore(core, options) {
    var url = abs(core.dir + core.name + '.wasm') + ver, why = { page: '', worker: '' };
    var wasm = function(kind, compile) {
      return compile(url).then(function(module) {
        return instantiate(core, module, options).then(function(M) {
          compiled[core.name] = { module: module, kind: kind };
          M.coreKind = kind;
          return M;
        });
      });
    };
    var js = function() {
      return loadScript(abs(core.dir + core.name + '-js.js') + ver, core.factory + 'Js')
        .then(function(create) { return create(merge(options)); })
        .then(function(M) { M.coreKind = 'js'; M.wasmWhy = why; return M; });
    };
    var known = compiled[core.name];
    if (known) return wasm(known.kind, function() { return Promise.resolve(known.module); });
    return wasm('wasm', compileInPage)
      .catch(function(e) { why.page = message(e); return wasm('wasm-worker', compileInWorker); })
      .catch(function(e) { why.worker = message(e); return js(); });
  }

  // Rough check of the JavaScript engine: without a JIT (Edge "enhanced
  // security", iOS Lockdown Mode…) everything runs ~20× slower
  function jitLooksDisabled() {
    var t = performance.now(), x = 0;
    for (var i = 0; i < 3e6; i++) x = (x + i * 7) | 0;
    return performance.now() - t > 40 && x !== 1;
  }
  // Tell the visitor why the JavaScript build is used, and what to do. The
  // details are printed once per tab, then only the first line.
  function explainCore(M, name, print) {
    if (M.coreKind !== 'js') return;
    var why = M.wasmWhy, host = location.hostname;
    var all = [why.page, why.worker].concat(blockedBy).join(' ');
    var av = /kaspersky/i.test(all) ? 'Kaspersky' : (/eset|avast|avg|bitdefender|norton/i.exec(blockedBy.join(' ')) || [''])[0];
    var again = false;
    try { again = !!sessionStorage.getItem('infops-wasm-explained'); sessionStorage.setItem('infops-wasm-explained', '1'); } catch (e) { /* storage off */ }
    var csp = blockedBy.length > 0 || /content.security|\bcsp\b/i.test(all);
    print(name + ': JavaScript version, slower: ' + (av ? av + ' blocks WebAssembly on this site.'
      : csp ? 'WebAssembly is blocked by a security policy.' : 'WebAssembly is not available here.'), 'term-out-warn');
    console.info('[infops] WebAssembly refused:', { page: why.page, worker: why.worker, policies: blockedBy });
    if (again) return;
    if (/disabled in this browser/.test(all) || jitLooksDisabled()) {
      print('  This browser also runs JavaScript without its optimising compiler. Edge: Settings → Privacy → "Enhance your security on the web", ' +
        'add ' + host + ' to the exceptions. iPhone: Lockdown Mode, exclude this site. Then reload the page.', 'term-out-dim');
    }
    if (av === 'Kaspersky') {
      print('  To get full speed: Kaspersky → Settings → Network settings → untick "Inject script into web traffic", or add ' + host + ' to the trusted addresses, then reload.', 'term-out-dim');
    } else if (av) {
      print('  To get full speed: add ' + host + ' to the web protection exclusions of ' + av + ', then reload.', 'term-out-dim');
    } else if (blockedBy.length) {
      // both policies of this theme allow WebAssembly on terminal pages: this one comes from elsewhere
      var rule = (/(?:^|;)\s*(script-src [^;]*)/.exec(blockedBy[0]) || /(?:^|;)\s*(default-src [^;]*)/.exec(blockedBy[0]) || ['', blockedBy[0]])[1];
      print('  Added on the way by a proxy, an antivirus or an extension: ' + rule.slice(0, 200), 'term-out-dim');
    } else {
      print('  ' + (why.page || why.worker).slice(0, 200), 'term-out-dim');
    }
  }

  function cstr(M, str) {
    var b = new TextEncoder().encode(str + '\0'), p = M._malloc(b.length);
    M.HEAPU8.set(b, p);
    return p;
  }

  // ── Sound ────────────────────────────────────────────────────────────────
  // Must be created from a key press or a click (autoplay rules).
  function makeAudio(rate) {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    var ctx = new AC(), gain = ctx.createGain(), sink = null, wanted = true;
    gain.connect(ctx.destination);

    // on the page's own thread, for browsers without AudioWorklet
    function scriptSink() {
      var size = 1 << 15, ring = new Float32Array(size * 2), w = 0, r = 0, pos = 0, target = rate * 0.06;
      var node = ctx.createScriptProcessor(2048, 0, 2);
      node.onaudioprocess = function(e) {
        var L = e.outputBuffer.getChannelData(0), R = e.outputBuffer.getChannelData(1);
        var avail = (w - r + size) % size;
        var step = rate / ctx.sampleRate * Math.max(0.995, Math.min(1.005, 1 + (avail - target) / (target * 40)));
        for (var i = 0; i < L.length; i++) {
          if (((w - r + size) % size) < 3) { L[i] = R[i] = 0; continue; }
          var a = r * 2, b = ((r + 1) % size) * 2;
          L[i] = ring[a] + (ring[b] - ring[a]) * pos;
          R[i] = ring[a + 1] + (ring[b + 1] - ring[a + 1]) * pos;
          pos += step;
          while (pos >= 1) { pos -= 1; r = (r + 1) % size; }
        }
      };
      node.connect(gain);
      return {
        push: function(d) {
          for (var i = 0; i < d.length; i += 2) {
            if (((w + 1) % size) === r) break;
            ring[w * 2] = d[i] / 32768; ring[w * 2 + 1] = d[i + 1] / 32768;
            w = (w + 1) % size;
          }
        },
        clear: function() { r = w; pos = 0; }
      };
    }
    if (ctx.audioWorklet && window.AudioWorkletNode) {
      ctx.audioWorklet.addModule(abs('js/terminal-commands/emu-audio-worklet.js') + ver).then(function() {
        var node = new AudioWorkletNode(ctx, 'emu-output', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { rate: rate } });
        node.connect(gain);
        sink = {
          push: function(d) { node.port.postMessage(d, [d.buffer]); },
          clear: function() { node.port.postMessage('clear'); }
        };
      }).catch(function() { sink = scriptSink(); });
    } else sink = scriptSink();

    return {
      push: function(heap16, ptr, frames) { if (sink && wanted) sink.push(heap16.slice(ptr >> 1, (ptr >> 1) + frames * 2)); },
      clear: function() { if (sink) sink.clear(); },
      volume: function(v) { gain.gain.value = v; },
      // iOS also uses the state "interrupted" (phone call, other app)
      resume: function() { wanted = true; if (ctx.state !== 'running') ctx.resume().catch(function() {}); },
      suspend: function() { wanted = false; if (ctx.state === 'running') ctx.suspend().catch(function() {}); }
    };
  }

  // ── Storage (IndexedDB) — failures (private windows) are not fatal ───────
  function store(name) {
    var dbp = null;
    function open() {
      if (!dbp) dbp = new Promise(function(res, rej) {
        if (!window.indexedDB) { rej(new Error('no IndexedDB')); return; }
        var r = indexedDB.open(name, 1);
        r.onupgradeneeded = function() { r.result.createObjectStore('kv'); };
        r.onsuccess = function() { res(r.result); };
        r.onerror = function() { rej(r.error); };
      });
      return dbp;
    }
    function tx(mode, fn) {
      return open().then(function(d) {
        return new Promise(function(res, rej) {
          var t = d.transaction('kv', mode), req = fn(t.objectStore('kv'));
          t.oncomplete = function() { res(req && req.result); };
          t.onerror = t.onabort = function() { rej(t.error); };
        });
      });
    }
    return {
      get: function(k) { return tx('readonly', function(s) { return s.get(k); }).catch(function() { return null; }); },
      put: function(k, v) { return tx('readwrite', function(s) { return s.put(v, k); }).catch(function() {}); },
      del: function(k) { return tx('readwrite', function(s) { return s.delete(k); }).catch(function() {}); }
    };
  }

  // Settings in localStorage: only known keys, with the type of the default
  function loadSettings(key, defaults) {
    var s = JSON.parse(JSON.stringify(defaults));
    try {
      var saved = JSON.parse(localStorage.getItem(key) || '{}');
      Object.keys(defaults).forEach(function(k) {
        if (k === 'keys') Object.keys(defaults.keys).forEach(function(a) { if (saved.keys && typeof saved.keys[a] === 'string') s.keys[a] = saved.keys[a]; });
        else if (typeof saved[k] === typeof defaults[k]) s[k] = saved[k];
      });
    } catch (e) {}
    return s;
  }
  function saveSettings(key, s) { try { localStorage.setItem(key, JSON.stringify(s)); } catch (e) {} }

  // ── Files ────────────────────────────────────────────────────────────────
  function sameOrigin(url) {
    try { var u = new URL(url, location.href); return u.origin === location.origin ? u.href : null; } catch (e) { return null; }
  }
  // Reads a stream into memory, never more than `max` bytes
  function drain(stream, max, onProgress) {
    var reader = stream.getReader(), chunks = [], got = 0;
    function pump() {
      return reader.read().then(function(x) {
        if (x.done) {
          var out = new Uint8Array(got), p = 0;
          chunks.forEach(function(c) { out.set(c, p); p += c.length; });
          return out;
        }
        chunks.push(x.value); got += x.value.length;
        if (got > max) { reader.cancel(); throw new Error('file too large'); }
        if (onProgress) onProgress(got);
        return pump();
      });
    }
    return pump();
  }
  function download(url, max, onProgress, signal) {
    return fetch(url, { credentials: 'same-origin', signal: signal }).then(function(r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      // Content-Length counts compressed bytes when the server compresses
      var total = r.headers.get('content-encoding') ? 0 : +r.headers.get('content-length') || 0;
      if (!r.body) return r.arrayBuffer().then(function(b) { return new Uint8Array(b); });
      return drain(r.body, max, function(got) { onProgress(got, total); });
    });
  }
  function downloadError(e) {
    var msg = message(e);
    if (/HTTP 403/.test(msg)) return 'The server refused the file (HTTP 403): it is not readable by the web server — check its permissions (chmod 644).';
    if (/HTTP 404/.test(msg)) return 'File not found on the server (HTTP 404).';
    if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'Download failed (network, or blocked by an extension / antivirus).';
    return msg;
  }
  function inflate(bytes, format, max) {
    if (!window.DecompressionStream) return Promise.reject(new Error('this browser is too old to unpack compressed files'));
    return drain(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)), max);
  }
  function isZip(b) { return b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4; }
  // First file of the archive whose name matches `wanted` (stored or deflate)
  function unzip(bytes, wanted, max) {
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (var e = bytes.length - 22; e >= Math.max(0, bytes.length - 65557); e--) {
      if (dv.getUint32(e, true) !== 0x06054b50) continue;        // end of central directory
      var n = dv.getUint16(e + 10, true), off = dv.getUint32(e + 16, true);
      for (var i = 0; i < n && off + 46 <= bytes.length; i++) {
        if (dv.getUint32(off, true) !== 0x02014b50) break;
        var method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true);
        var nlen = dv.getUint16(off + 28, true), xlen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true);
        var local = dv.getUint32(off + 42, true);
        var name = new TextDecoder().decode(bytes.subarray(off + 46, off + 46 + nlen));
        off += 46 + nlen + xlen + clen;
        if (!wanted.test(name)) continue;
        if (local + 30 > bytes.length) break;
        var start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
        var data = bytes.subarray(start, start + csize);
        if (method === 0) return Promise.resolve({ name: name, data: data.slice() });
        if (method === 8) return inflate(data, 'deflate-raw', max).then(function(d) { return { name: name, data: d }; });
        return Promise.reject(new Error('unsupported zip compression'));
      }
      break;
    }
    return Promise.reject(new Error('no game file in this zip'));
  }
  function saveBlob(bytes, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function() { URL.revokeObjectURL(a.href); }, 5000);
  }
  function pickFile(accept) {
    return new Promise(function(resolve) {
      var input = document.createElement('input');
      input.type = 'file'; input.style.display = 'none';
      // iOS greys out files whose extension it does not know (.gba, .wad)
      if (!/iP(hone|ad|od)/.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform))) input.accept = accept;
      input.addEventListener('change', function() { resolve(input.files && input.files[0]); input.remove(); });
      input.addEventListener('cancel', function() { resolve(null); input.remove(); });
      document.body.appendChild(input);
      input.click();
    });
  }
  function fmtSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB'; }

  // ── Menus ────────────────────────────────────────────────────────────────
  function h(tag, cls, text, attrs) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (attrs) Object.keys(attrs).forEach(function(k) { e.setAttribute(k, attrs[k]); });
    return e;
  }
  function btn(text, onClick, cls) {
    var b = h('button', 'gba-mbtn' + (cls ? ' ' + cls : ''), text, { type: 'button' });
    b.addEventListener('click', onClick);
    return b;
  }
  function row(label, control) {
    var r = h('label', 'gba-row');
    r.appendChild(h('span', null, label));
    r.appendChild(control);
    return r;
  }
  // Form controls bound to a settings object; save() is called on change
  function controls(settings, save) {
    return {
      check: function(key, onChange) {
        var c = h('input', null, null, { type: 'checkbox' });
        c.checked = !!settings[key];
        c.addEventListener('change', function() { settings[key] = c.checked; save(); if (onChange) onChange(); });
        return c;
      },
      select: function(key, options, onChange) {
        var s = h('select');
        options.forEach(function(o) { var op = h('option', null, o[1], { value: String(o[0]) }); if (settings[key] === o[0]) op.selected = true; s.appendChild(op); });
        s.addEventListener('change', function() { settings[key] = typeof settings[key] === 'number' ? +s.value : s.value; save(); if (onChange) onChange(); });
        return s;
      },
      range: function(key, min, max, step, onChange) {
        var r = h('input', null, null, { type: 'range', min: String(min), max: String(max), step: String(step) });
        r.value = String(settings[key]);
        r.addEventListener('input', function() { settings[key] = +r.value; save(); if (onChange) onChange(); });
        return r;
      }
    };
  }
  // Download screen. dl = { name, size, ctrl: AbortController } → dl.update(got, total)
  function progress(body, dl) {
    var t0 = performance.now(), bar = h('div', 'gba-progress'), fill = h('div', 'gba-progress-fill'), txt = h('p', 'gba-muted gba-progress-text', '');
    body.appendChild(h('p', 'gba-progress-title', 'Downloading ' + dl.name));
    bar.appendChild(fill);
    dl.update = function(got, total) {
      total = total || dl.size || 0;
      fill.classList.toggle('is-indeterminate', !total);
      fill.style.width = total ? Math.min(100, got / total * 100).toFixed(1) + '%' : '';
      var el = (performance.now() - t0) / 1000;
      txt.textContent = (total ? Math.min(100, Math.floor(got / total * 100)) + ' % · ' : '') + fmtSize(got) + (total ? ' / ' + fmtSize(total) : '') +
                        (el > 0.3 && got ? ' · ' + fmtSize(got / el) + '/s' : '');
    };
    body.appendChild(bar); body.appendChild(txt);
    body.appendChild(btn('Cancel', function() { dl.ctrl.abort(); }));
    dl.update(0, 0);
  }

  // ── On-screen buttons (phones): buttons = [[label, class, id]…] ──────────
  // onButton(id, down). Several fingers at once; a finger sliding from one
  // button to the next changes button, like on a real pad.
  function touchPad(host, buttons, onButton) {
    var pad = h('div', 'gba-pad', null, { 'aria-hidden': 'true' }), held = {};
    var ids = {};
    buttons.forEach(function(b) {
      var e = h('button', 'gba-btn ' + b[1], b[0], { type: 'button', tabindex: '-1' });
      e._id = b[2]; ids[b[2]] = e;
      pad.appendChild(e);
    });
    function set(pointer, id) {
      var old = held[pointer];
      if (old === id) return;
      if (id == null) delete held[pointer]; else held[pointer] = id;
      var still = Object.keys(held).some(function(k) { return held[k] === old; });
      if (old != null && !still) { ids[old].classList.remove('is-down'); onButton(old, false); }
      if (id != null) { ids[id].classList.add('is-down'); onButton(id, true); }
    }
    function under(e) {
      var t = document.elementFromPoint(e.clientX, e.clientY);
      t = t && t.closest && t.closest('.gba-btn');
      return t && pad.contains(t) ? t._id : null;
    }
    pad.addEventListener('pointerdown', function(e) {
      if (!e.target._id) return;
      e.preventDefault(); e.stopPropagation();
      try { e.target.releasePointerCapture(e.pointerId); } catch (x) {}
      set(e.pointerId, e.target._id);
    });
    var move = function(e) { if (held[e.pointerId] != null) { var id = under(e); if (id != null) set(e.pointerId, id); } };
    var up = function(e) { set(e.pointerId, null); };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    pad.addEventListener('touchstart', function(e) { e.stopPropagation(); }, { passive: true });
    pad.addEventListener('contextmenu', function(e) { e.preventDefault(); });
    host.appendChild(pad);
    return {
      el: pad,
      remove: function() {
        Object.keys(held).forEach(function(k) { set(k, null); });
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        pad.remove();
      }
    };
  }

  window.InfopsEmu = {
    abs: abs, loadCore: loadCore, explainCore: explainCore, cstr: cstr, makeAudio: makeAudio, store: store,
    loadSettings: loadSettings, saveSettings: saveSettings,
    sameOrigin: sameOrigin, download: download, downloadError: downloadError, inflate: inflate, isZip: isZip, unzip: unzip,
    saveBlob: saveBlob, pickFile: pickFile, fmtSize: fmtSize, message: message,
    h: h, btn: btn, row: row, controls: controls, progress: progress, touchPad: touchPad
  };
})();
