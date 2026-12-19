/*
 * Ludexa's ScummVM player page (games/scummvm, #171).
 *
 * This page runs ScummVM (2026.4.0, GPL-3.0-or-later, built by engine/build/build.sh)
 * as a separate program inside its own frame. Ludexa's game talks to it only
 * through messages from the page that framed it, on the same origin:
 *
 *   parent -> player  { type: 'start', files: [{ path, bytes }], saves: [{ name, bytes }], load? }
 *                       load: the name of a save to continue from (its slot is the number at its end)
 *                     { type: 'key', code, down }       a key from the on-screen controls
 *                     { type: 'mouse', button, down }   a click at the pointer's place (button 2: right)
 *                     { type: 'menu' }                  opens ScummVM's menu (save, load, options, quit)
 *                     { type: 'saves' }                 asks for the save files now
 *   player -> parent  { type: 'ready' }                 the page is loaded and waits for 'start'
 *                     { type: 'started' }               the engine is running
 *                     { type: 'saves', saves: [{ name, bytes }] }   the save files, when they change
 *                     { type: 'quit' }                  the player chose Quit in the game
 *                     { type: 'failed', reason }        the engine could not start
 *
 * The game's files arrive in the 'start' message and are written to /game; saves live in
 * /saves and are handed back to Ludexa, which keeps them. ScummVM finds the game itself
 * (--auto-detect). Its own data (engine tables, one theme) is read from this folder.
 * Nothing here reaches the network beyond this folder on the same origin.
 */
(function () {
  'use strict';
  var parentWindow = window.parent;
  var origin = window.location.origin;
  var GAME_DIR = '/game';
  var SAVE_DIR = '/saves';
  var CONFIG = '/ludexa/scummvm.ini';
  var SAVE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
  var SAFE_PART = /^[A-Za-z0-9][A-Za-z0-9 ._()+-]{0,127}$/;
  var started = false;
  var lastSaves = '';
  var pointer = { x: 0, y: 0 };

  function post(message, transfer) {
    if (parentWindow && parentWindow !== window) parentWindow.postMessage(message, origin, transfer || []);
  }

  function readSaves(FS) {
    var out = [];
    var names;
    try { names = FS.readdir(SAVE_DIR); } catch (e) { return out; }
    names.sort();
    for (var i = 0; i < names.length; i += 1) {
      if (!SAVE_FILE.test(names[i]) || names[i] === '.' || names[i] === '..') continue;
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

  /** A game file's place under /game, or null when its path is not a plain relative path. */
  function gamePath(path) {
    if (typeof path !== 'string') return null;
    var parts = path.split('/');
    if (parts.length > 4) return null;
    for (var i = 0; i < parts.length; i += 1) if (!SAFE_PART.test(parts[i])) return null;
    return parts;
  }

  var KEYS = {
    Escape: [27, 'Escape'], Enter: [13, 'Enter'], Space: [32, ' '], F5: [116, 'F5'], Period: [190, '.'],
    ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'], ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'],
  };

  function pressKey(code, down, ctrl) {
    if (!Object.prototype.hasOwnProperty.call(KEYS, code)) return;
    var event = new KeyboardEvent(down ? 'keydown' : 'keyup', { code: code, key: KEYS[code][1], ctrlKey: ctrl === true, bubbles: true, cancelable: true });
    Object.defineProperty(event, 'keyCode', { value: KEYS[code][0] });
    Object.defineProperty(event, 'which', { value: KEYS[code][0] });
    window.dispatchEvent(event);
    document.getElementById('canvas').dispatchEvent(event);
  }

  function click(button, down) {
    var canvas = document.getElementById('canvas');
    canvas.dispatchEvent(new MouseEvent(down ? 'mousedown' : 'mouseup', {
      button: button, buttons: down ? (button === 2 ? 2 : 1) : 0, clientX: pointer.x, clientY: pointer.y, bubbles: true, cancelable: true,
    }));
  }

  var finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    sendSaves(true);
    post({ type: 'quit' });
  }

  /** The save slot a save's name ends with ('lure.001' -> 1, 'queen.s03' -> 3), or -1. */
  function slotOf(name) {
    var match = typeof name === 'string' && SAVE_FILE.test(name) ? /\.s?([0-9]{1,3})$/.exec(name) : null;
    return match ? Number(match[1]) : -1;
  }

  function start(message) {
    if (started) return;
    started = true;
    var files = Array.isArray(message.files) ? message.files : [];
    var saves = Array.isArray(message.saves) ? message.saves : [];
    var good = [];
    for (var i = 0; i < files.length; i += 1) {
      var parts = gamePath(files[i] && files[i].path);
      if (parts && files[i].bytes instanceof ArrayBuffer) good.push({ parts: parts, bytes: files[i].bytes });
    }
    if (good.length === 0) {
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
        FS.mkdir(GAME_DIR);
        FS.mkdir(SAVE_DIR);
        FS.mkdir('/ludexa');
        for (var i = 0; i < good.length; i += 1) {
          var dir = GAME_DIR;
          for (var j = 0; j < good[i].parts.length - 1; j += 1) {
            dir += '/' + good[i].parts[j];
            try { FS.mkdir(dir); } catch (e) { /* exists */ }
          }
          FS.writeFile(dir + '/' + good[i].parts[good[i].parts.length - 1], new Uint8Array(good[i].bytes));
        }
        for (var k = 0; k < saves.length; k += 1) {
          if (typeof saves[k].name === 'string' && SAVE_FILE.test(saves[k].name) && saves[k].bytes instanceof ArrayBuffer) {
            FS.writeFile(SAVE_DIR + '/' + saves[k].name, new Uint8Array(saves[k].bytes));
          }
        }
        FS.writeFile(CONFIG, [
          '[scummvm]',
          'savepath=' + SAVE_DIR,
          'gui_theme=scummremastered',
          'aspect_ratio=true',
          'gfx_mode=normal',
          'stretch_mode=fit',
          'filtering=false',
          'confirm_exit=false',
          'gui_return_to_launcher_at_exit=false',
          'gui_check_for_updates=0',
          'music_driver=adlib',
          'subtitles=true',
          '',
        ].join('\n'));
      }],
      onRuntimeInitialized: function () {
        lastSaves = fingerprint(readSaves(window.Module.FS));
        try {
          var args = ['--config=' + CONFIG, '--path=' + GAME_DIR, '--auto-detect'];
          var slot = slotOf(message.load);
          if (slot >= 0) args.push('--save-slot=' + slot);
          // Which save the engine was started from, for the page's own tests (no game data).
          document.body.setAttribute('data-save-slot', String(slot));
          window.callMain(args);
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
      // The game ended (its own Quit, or ScummVM's menu): hand back the saves, then tell Ludexa once.
      onExit: function () { finish(); },
      quit: function (status, toThrow) {
        finish();
        if (toThrow) throw toThrow;
      },
      onAbort: function () {
        post({ type: 'failed', reason: 'engine_error' });
      },
    };
    var script = document.createElement('script');
    script.src = 'scummvm.js';
    script.onerror = function () { post({ type: 'failed', reason: 'engine_missing' }); };
    document.body.appendChild(script);
  }

  window.addEventListener('message', function (event) {
    if (event.source !== parentWindow || event.origin !== origin) return;
    var message = event.data;
    if (!message || typeof message.type !== 'string') return;
    if (message.type === 'start') start(message);
    else if (message.type === 'key' && typeof message.code === 'string') pressKey(message.code, message.down === true, false);
    else if (message.type === 'menu') { pressKey('F5', true, true); pressKey('F5', false, true); }
    else if (message.type === 'mouse' && (message.button === 0 || message.button === 2)) click(message.button, message.down === true);
    else if (message.type === 'saves') sendSaves(true);
  });

  // No browser menu on a long press or right click over the game.
  document.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  document.addEventListener('pointermove', function (e) { pointer.x = e.clientX; pointer.y = e.clientY; }, true);
  document.addEventListener('pointerdown', function (e) {
    pointer.x = e.clientX; pointer.y = e.clientY;
    document.getElementById('canvas').focus();
  }, true);

  post({ type: 'ready' });
})();
