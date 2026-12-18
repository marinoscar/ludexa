// Plays Retro Adventure's Practice pack (games/retro-adventure/fixtures/pack-original) to its
// end through the game's own keyboard source: key events on the game screen, nothing hooked.
// One script for the Android OFF-02/OFF-07 driver (GameDrivers, read from the test APK's
// assets) and for the library e2e (apps/web/e2e/retro-adventure.e2e.mjs), which proves it in
// headful Chromium. The hero's place is read from the stage's data attributes (GameView).
// An expression: a promise of a log line; it rejects with what went wrong.
(async () => {
  const log = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const stage = () => document.querySelector('[data-adventure-stage]');
  const hero = () => {
    const raw = stage()?.getAttribute('data-hero');
    return raw ? JSON.parse(raw) : null;
  };
  const action = () => stage()?.getAttribute('data-hero-action') ?? '';
  const won = () => /You finished the practice levels/.test(document.querySelector('[data-game="retro-adventure"]')?.textContent ?? '');
  const until = async (test, ms, what) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (test()) return true;
      await sleep(50);
    }
    throw new Error(`timed out waiting for ${what} (hero ${JSON.stringify(hero())}, ${action()})`);
  };
  const key = (type, code) => stage().dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true }));
  const press = (code) => key('keydown', code);
  const release = (code) => key('keyup', code);
  const releaseAll = () => ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'ShiftLeft'].forEach(release);
  const tap = async (code, ms = 600) => {
    press(code);
    await sleep(ms);
    release(code);
  };
  const settle = () => until(() => ['stand', 'crouch', 'stoop'].includes(action()), 6000, 'the hero to stand');

  // Level started: the hero exists, alive, on this level.
  const atLevel = (n) => until(() => hero()?.level === n && hero()?.alive, 30000, `level ${n}`);

  // Run right until the test holds; a death restarts the level and is reported.
  const runRight = async (test, ms, what) => {
    press('ArrowRight');
    try {
      await until(() => test(hero()) || hero()?.alive === false, ms, what);
    } finally {
      release('ArrowRight');
    }
    if (hero()?.alive === false) return false;
    return true;
  };

  // Careful steps (Shift and right) until the test holds; false when the hero died.
  const carefulSteps = async (test, max) => {
    for (let step = 0; step < max && !test(hero()); step += 1) {
      press('ShiftLeft');
      await tap('ArrowRight', 150);
      release('ShiftLeft');
      await sleep(700);
      if (hero()?.alive === false) return false;
    }
    return true;
  };

  // Up at the open exit climbs the stairs; the engine then plays its fanfare and moves on.
  const climbExit = async (level) => {
    await settle();
    await tap('ArrowUp', 600);
    await until(() => action() === 'climbstairs' || hero()?.level !== level, 4000, `the stairs on level ${level}`);
  };

  // The header's New game (PlayPage), confirmed when ending this game asks first.
  const newGame = async () => {
    const find = (root, label) => [...(root?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === label);
    const button = find(document.querySelector('header'), 'New game');
    if (!button) throw new Error("the shell's New game button is missing");
    button.click();
    await sleep(500);
    const confirm = find(document.querySelector('[role=dialog]'), 'New game');
    if (confirm) confirm.click();
    await until(() => !won() && !document.querySelector('[role=dialog]'), 10000, 'a new game');
  };

  const levels = {
    // Level 1, the training room: run right over the button (it opens the exit) to the exit.
    1: async () => {
      await settle();
      await runRight((h) => h.room === 2 && h.x >= 7, 15000, 'the exit of level 1');
    },
    // Level 2, the spike hall: walk up to the spikes, cross them with careful steps (a careful
    // step never springs them), then run to the exit.
    2: async () => {
      for (let attempt = 1; ; attempt += 1) {
        await atLevel(2);
        await settle();
        await runRight((h) => h.x >= 3, 6000, 'the run-up on level 2');
        await settle();
        const alive = await carefulSteps((h) => h.x >= 8, 12);
        if (alive && (await runRight((h) => h.room === 2 && h.x >= 7, 15000, 'the exit of level 2'))) return;
        log.push(`level 2: the spikes (attempt ${attempt})`);
        if (attempt >= 3) throw new Error('crossing the spikes failed 3 times');
      }
    },
    // Level 3, the gate room: the button (the next tile: careful steps press it, a running start
    // strides over it) raises the gate and opens the exit, which comes before the gate.
    3: async () => {
      await settle();
      await carefulSteps((h) => h.x >= 3, 4);
      await settle();
      await sleep(3000); // the exit door rises
      await runRight((h) => h.x >= 6, 15000, 'the exit of level 3');
    },
  };

  // A game finished earlier (an earlier test on this profile) starts over: the driver plays a whole one.
  await until(() => won() || (stage() && hero()), 60000, 'the game to start');
  if (won()) {
    await newGame();
    log.push('new game');
  }
  await until(() => stage() && hero(), 60000, 'the game to start');
  stage().focus({ preventScroll: true });
  releaseAll();

  // A saved game resumes on its level: play from there to the end.
  for (let guard = 0; !won() && guard < 6; guard += 1) {
    await until(() => won() || hero()?.alive, 30000, 'the next level');
    if (won()) break;
    const level = hero().level;
    const play = levels[level];
    if (!play) throw new Error(`no route for level ${level}`);
    await play();
    await climbExit(level);
    log.push(`level ${level} done`);
    await until(() => won() || (hero()?.level ?? level) !== level, 30000, `the end of level ${level}`);
  }

  // OFF-01 evidence (#97): the Web Audio state the game reached on this device (logged, not asserted:
  // an emulator may keep audio suspended).
  log.push(`audio ${stage()?.getAttribute('data-audio') || 'none'}`);
  await until(won, 40000, 'the end of the practice levels');
  log.push('won');
  return log.join('; ');
})()
