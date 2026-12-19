/*
 * Ludexa's DOOM player page (games/doom, #170).
 *
 * This page runs the DOOM engine (Chocolate Doom's WebAssembly port, GPL-2.0)
 * as a separate program inside its own frame. Ludexa's game talks to it only
 * through messages from the page that framed it, on the same origin:
 *
 *   parent -> player  { type: 'start', iwad: { name, bytes }, saves: [{ name, bytes }], args: [] }
 *                     { type: 'key', code, down }      a key from the on-screen controls
 *                     { type: 'saves' }                asks for the save files now
 *   player -> parent  { type: 'ready' }                the page is loaded and waits for 'start'
 *                     { type: 'started' }              the engine is running
 *                     { type: 'saves', saves: [{ name, bytes }] }   the save slots, when they change
 *                     { type: 'quit' }                 the player chose Quit in the game's menu
 *                     { type: 'failed', reason }       the engine could not start
 *
 * Nothing here reaches the network: the engine's files are served by the same
 * origin and the game's files arrive in the 'start' message.
 */
(function () {
  'use strict';
  var parentWindow = window.parent;
  var origin = window.location.origin;
  var SAVE_DIR = '/saves';
  var SAVE_FILE = /^doomsav[0-9]\.dsg$/;
  var started = false;
  var lastSaves = '';

  function post(message, transfer) {
    if (parentWindow && parentWindow !== window) parentWindow.postMessage(message, origin, transfer || []);
  }

  function readSaves(FS) {
    var out = [];
    var names;
    try { names = FS.readdir(SAVE_DIR); } catch (e) { return out; }
    names.sort();
    for (var i = 0; i < names.length; i += 1) {
      if (!SAVE_FILE.test(names[i])) continue;
      var bytes = FS.readFile(SAVE_DIR + '/' + names[i]);
      out.push({ name: names[i], bytes: bytes.slice().buffer });
    }
    return out;
  }

  function fingerprint(saves) {
    var parts = [];
    for (var i = 0; i < saves.length; i += 1) {
      var view = new Uint8Array(saves[i].bytes);
      var sum = 0;
      for (var j = 0; j < view.length; j += 1) sum = (sum * 31 + view[j]) >>> 0;
      parts.push(saves[i].name + ':' + view.length + ':' + sum);
    }
    return parts.join('|');
  }

  function sendSaves(force) {
    var FS = window.Module && window.Module.FS;
    if (!FS) return;
    var saves = readSaves(FS);
    var print = fingerprint(saves);
    if (!force && print === lastSaves) return;
    lastSaves = print;
    post({ type: 'saves', saves: saves }, saves.map(function (s) { return s.bytes; }));
  }

  var KEY_CODES = {
    ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, ControlLeft: 17, ControlRight: 17, ShiftLeft: 16, ShiftRight: 16,
    AltLeft: 18, AltRight: 18, Space: 32, Enter: 13, Escape: 27, Tab: 9, Backspace: 8, KeyY: 89, KeyN: 78, KeyA: 65, KeyD: 68,
    KeyW: 87, KeyS: 83, KeyE: 69, Digit1: 49, Digit2: 50, Digit3: 51, Digit4: 52, Digit5: 53, Digit6: 54, Digit7: 55, BracketRight: 221, BracketLeft: 219,
  };
  var KEY_NAMES = { ControlLeft: 'Control', ControlRight: 'Control', ShiftLeft: 'Shift', ShiftRight: 'Shift', AltLeft: 'Alt', AltRight: 'Alt', Space: ' ' };

  function pressKey(code, down) {
    if (!Object.prototype.hasOwnProperty.call(KEY_CODES, code)) return;
    var key = KEY_NAMES[code] || (code.indexOf('Key') === 0 ? code.slice(3).toLowerCase() : code.indexOf('Digit') === 0 ? code.slice(5) : code);
    var event = new KeyboardEvent(down ? 'keydown' : 'keyup', { code: code, key: key, bubbles: true, cancelable: true });
    Object.defineProperty(event, 'keyCode', { value: KEY_CODES[code] });
    Object.defineProperty(event, 'which', { value: KEY_CODES[code] });
    window.dispatchEvent(event);
  }

  function start(message) {
    if (started) return;
    started = true;
    var iwad = message.iwad;
    var saves = Array.isArray(message.saves) ? message.saves : [];
    var args = Array.isArray(message.args) ? message.args.filter(function (a) { return typeof a === 'string'; }) : [];
    if (!iwad || typeof iwad.name !== 'string' || !/^[a-z0-9]+\.wad$/.test(iwad.name) || !(iwad.bytes instanceof ArrayBuffer)) {
      post({ type: 'failed', reason: 'no_game_file' });
      return;
    }
    var canvas = document.getElementById('canvas');
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); }, false);
    window.Module = {
      noInitialRun: true,
      canvas: canvas,
      print: function () {},
      printErr: function () {},
      preRun: [function () {
        var FS = window.Module.FS;
        FS.mkdir(SAVE_DIR);
        FS.writeFile('/' + iwad.name, new Uint8Array(iwad.bytes));
        for (var i = 0; i < saves.length; i += 1) {
          if (typeof saves[i].name === 'string' && SAVE_FILE.test(saves[i].name) && saves[i].bytes instanceof ArrayBuffer) {
            FS.writeFile(SAVE_DIR + '/' + saves[i].name, new Uint8Array(saves[i].bytes));
          }
        }
      }],
      onRuntimeInitialized: function () {
        lastSaves = fingerprint(readSaves(window.Module.FS));
        try {
          window.callMain(['-iwad', '/' + iwad.name, '-window', '-nogui', '-config', '/default.cfg', '-extraconfig', '/extra.cfg', '-savedir', SAVE_DIR, '-nomusic'].concat(args));
        } catch (e) {
          // The engine hands control back to the browser while it waits ('unwind'): that is it running.
          if (e !== 'unwind' && !(e && e.name === 'ExitStatus')) {
            post({ type: 'failed', reason: 'engine_error' });
            return;
          }
        }
        post({ type: 'started' });
        setInterval(function () { sendSaves(false); }, 1000);
      },
      quit: function (status, toThrow) {
        sendSaves(true);
        post({ type: 'quit' });
        if (toThrow) throw toThrow;
      },
      onAbort: function (what) {
        post({ type: 'failed', reason: 'engine_error' });
      },
    };
    fetch('default.cfg').then(function (r) { return r.ok ? r.text() : ''; }).then(function (cfg) {
      return fetch('extra.cfg').then(function (r) { return r.ok ? r.text() : ''; }).then(function (extra) {
        window.Module.preRun.push(function () {
          window.Module.FS.writeFile('/default.cfg', cfg);
          window.Module.FS.writeFile('/extra.cfg', extra);
        });
        var script = document.createElement('script');
        script.src = 'websockets-doom.js';
        script.onerror = function () { post({ type: 'failed', reason: 'engine_missing' }); };
        document.body.appendChild(script);
      });
    }).catch(function () { post({ type: 'failed', reason: 'engine_missing' }); });
  }

  window.addEventListener('message', function (event) {
    if (event.source !== parentWindow || event.origin !== origin) return;
    var message = event.data;
    if (!message || typeof message.type !== 'string') return;
    if (message.type === 'start') start(message);
    else if (message.type === 'key' && typeof message.code === 'string') pressKey(message.code, message.down === true);
    else if (message.type === 'saves') sendSaves(true);
  });

  // Keep keys working after a tap on the frame: the canvas takes focus.
  document.addEventListener('pointerdown', function () { document.getElementById('canvas').focus(); });

  post({ type: 'ready' });
})();
