/**
 * 0003: input from Ludexa's unified input state, typed events out, no skips.
 *
 * - The Kid's five held signals (`keyL/R/U/D/S`) read the host's normalised
 *   input (spec §5.1). Upstream combined Phaser's window-wide keyboard, screen
 *   regions and its own gamepad polling; Ludexa's input core owns all three.
 *   The original screen-region gestures stay available as the optional
 *   "Classic gestures" control style (spec §5.3).
 * - "Continue" and "info" are edge-triggered host actions.
 * - The developer shortcuts (Shift/Ctrl+R, A, L, the bottom-edge tap zones and
 *   gamepad Plus/Minus that skip or restart levels) are removed from play;
 *   Ludexa's confirmed menus restart a level (spec §5.2).
 * - Level, death, timer and campaign events go to the host (spec §4.4).
 * - Running out of the "press button to continue" wait restarts the level, not
 *   the whole campaign (spec §7.3).
 */
export default {
  id: '0003-host-input-and-events',
  edits: [
    // --- Kid: held signals ------------------------------------------------
    {
      file: 'src/Kid.js',
      find: `PrinceJS.Kid.prototype.keyL = function () {
  return this.cursors.left.isDown || this.pointerL() || PrinceJS.Utils.gamepadLeftPressed(this.game);
};`,
      replace: `PrinceJS.Kid.prototype.keyL = function () {
  return PrinceJS.host.held("left") || (PrinceJS.host.classicGestures() && this.pointerL());
};`,
    },
    {
      file: 'src/Kid.js',
      find: `PrinceJS.Kid.prototype.keyR = function () {
  return this.cursors.right.isDown || this.pointerR() || PrinceJS.Utils.gamepadRightPressed(this.game);
};`,
      replace: `PrinceJS.Kid.prototype.keyR = function () {
  return PrinceJS.host.held("right") || (PrinceJS.host.classicGestures() && this.pointerR());
};`,
    },
    {
      file: 'src/Kid.js',
      find: `PrinceJS.Kid.prototype.keyU = function () {
  return this.cursors.up.isDown || this.pointerU() || PrinceJS.Utils.gamepadUpPressed(this.game);
};`,
      replace: `PrinceJS.Kid.prototype.keyU = function () {
  return PrinceJS.host.held("up") || (PrinceJS.host.classicGestures() && this.pointerU());
};`,
    },
    {
      file: 'src/Kid.js',
      find: `PrinceJS.Kid.prototype.keyD = function () {
  return this.cursors.down.isDown || this.pointerD() || PrinceJS.Utils.gamepadDownPressed(this.game);
};`,
      replace: `PrinceJS.Kid.prototype.keyD = function () {
  return PrinceJS.host.held("down") || (PrinceJS.host.classicGestures() && this.pointerD());
};`,
    },
    {
      file: 'src/Kid.js',
      find: `PrinceJS.Kid.prototype.keyS = function () {
  return this.shiftKey.isDown || this.pointerS() || PrinceJS.Utils.gamepadActionPressed(this.game);
};`,
      replace: `PrinceJS.Kid.prototype.keyS = function () {
  return PrinceJS.host.held("action") || (PrinceJS.host.classicGestures() && this.pointerS());
};`,
    },
    // --- Continue / any button --------------------------------------------
    {
      file: 'src/Utils.js',
      find: `  continueGame: function (game) {
    return PrinceJS.Utils.pointerPressed(game) || PrinceJS.Utils.gamepadAnyPressed(game);
  },`,
      replace: `  continueGame: function (game) {
    // Ludexa: Continue is an edge from the input core (Enter, tap on the game, South).
    return PrinceJS.host.consume("continue") || PrinceJS.Utils.pointerPressed(game);
  },`,
    },
    {
      file: 'src/Preloader.js',
      find: `    this.game.input.gamepad.start();
`,
      replace: ``,
    },
    // --- Game: no developer shortcuts, info via the host ------------------
    {
      file: 'src/Game.js',
      find: `    this.input.keyboard.addKey(Phaser.Keyboard.R).onDown.add(this.restartGameEvent, this);
    this.input.keyboard.addKey(Phaser.Keyboard.A).onDown.add(this.restartLevelEvent, this);
    this.input.keyboard.addKey(Phaser.Keyboard.L).onDown.add(this.nextLevelEvent, this);
    this.input.keyboard.addKey(Phaser.Keyboard.SPACEBAR).onDown.add(this.showRemainingMinutes, this);
`,
      replace: ``,
    },
    {
      file: 'src/Game.js',
      find: `  update: function () {
    if (PrinceJS.Utils.continueGame(this.game)) {
      this.buttonPressed();
      let pos = PrinceJS.Utils.effectivePointer(this.game);
      let size = PrinceJS.Utils.effectiveScreenSize(this.game);
      if (
        (PrinceJS.Utils.isScreenFlipped() && pos.y >= 0 && pos.y <= 0.04 * size.height) ||
        (!PrinceJS.Utils.isScreenFlipped() && pos.y >= 0.96 * size.height && pos.y <= size.height)
      ) {
        if (this.isRemainingMinutesShown() || this.isLevelShown()) {
          if (pos.x >= 0 && pos.x <= 0.2 * size.width) {
            this.previousLevel(PrinceJS.currentLevel, true);
          } else if (pos.x >= 0.8 * size.width && pos.x <= size.width) {
            this.nextLevel(PrinceJS.currentLevel, true, true);
          } else if (pos.x >= 0.4 * size.width && pos.x <= 0.6 * size.width) {
            this.restartLevel(true);
          }
        }
        if (pos.x >= 0 && pos.x <= size.width) {
          this.showRemainingMinutes();
        }
      }
      if (PrinceJS.Utils.gamepadInfoPressed(this.game)) {
        if (this.isRemainingMinutesShown() || this.isLevelShown()) {
          this.restartLevel(true);
        } else {
          this.showRemainingMinutes();
        }
      } else if (PrinceJS.Utils.gamepadPreviousPressed(this.game)) {
        this.previousLevel(PrinceJS.currentLevel, true);
      } else if (PrinceJS.Utils.gamepadNextPressed(this.game)) {
        this.nextLevel(PrinceJS.currentLevel, true, true);
      }
    }
  },`,
      replace: `  update: function () {
    if (PrinceJS.Utils.continueGame(this.game)) {
      this.buttonPressed();
    }
    if (PrinceJS.host.consume("info")) {
      this.showRemainingMinutes();
    }
    let command = PrinceJS.host.takeCommand();
    if (command === "restartLevel") {
      this.restartLevel(true);
    }
  },`,
    },
    // --- Events -----------------------------------------------------------
    {
      file: 'src/Game.js',
      find: `    PrinceJS.Utils.resetFlipScreen();
    PrinceJS.Utils.updateQuery();
  },`,
      replace: `    PrinceJS.Utils.resetFlipScreen();
    PrinceJS.Utils.updateQuery();
    PrinceJS.host.emit("levelStarted", {
      level: PrinceJS.currentLevel,
      health: this.kid.health,
      maxHealth: this.kid.maxHealth
    });
  },`,
    },
    {
      file: 'src/Game.js',
      find: `  restartGame() {
    this.input.keyboard.onDownCallback = null;
    PrinceJS.Restart();
    this.state.start("Title");
  },`,
      replace: `  restartGame() {
    // Ludexa: never drop the campaign back to the title; restart this level.
    this.input.keyboard.onDownCallback = null;
    this.reset(true);
  },`,
    },
    {
      file: 'src/Game.js',
      find: `    PrinceJS.danger = null;
    PrinceJS.currentLevel++;
    PrinceJS.currentHealth = PrinceJS.currentLevel === 13 ? this.kid.health : null;
    PrinceJS.maxHealth = this.kid.maxHealth;`,
      replace: `    PrinceJS.danger = null;
    let completedLevel = PrinceJS.currentLevel;
    PrinceJS.currentLevel++;
    PrinceJS.currentHealth = PrinceJS.currentLevel === 13 ? this.kid.health : null;
    PrinceJS.maxHealth = this.kid.maxHealth;
    PrinceJS.host.emit("levelCompleted", {
      level: completedLevel,
      nextLevel: PrinceJS.currentLevel,
      health: this.kid.health,
      maxHealth: this.kid.maxHealth,
      skipped: skipped
    });`,
    },
    {
      file: 'src/Game.js',
      find: `  handleDead: function () {
    this.continueTimer = 10;
  },`,
      replace: `  handleDead: function () {
    this.continueTimer = 10;
    PrinceJS.host.emit("died", { level: PrinceJS.currentLevel });
  },`,
    },
    {
      file: 'src/Game.js',
      find: `  timeUp() {
    PrinceJS.Utils.delayed(() => {`,
      replace: `  timeUp() {
    PrinceJS.host.emit("timerExpired", { level: PrinceJS.currentLevel });
    PrinceJS.Utils.delayed(() => {`,
    },
    {
      file: 'src/Cutscene.js',
      find: `    } else if (PrinceJS.currentLevel === 15) {
      PrinceJS.Restart();
      this.state.start("EndTitle");`,
      replace: `    } else if (PrinceJS.currentLevel === 15) {
      PrinceJS.host.emit("campaignCompleted", { level: PrinceJS.currentLevel });
      PrinceJS.Restart();
      this.state.start("EndTitle");`,
    },
    {
      file: 'src/Cutscene.js',
      find: `    } else if (PrinceJS.currentLevel === 16) {
      PrinceJS.Restart();
      this.state.start("Title");`,
      replace: `    } else if (PrinceJS.currentLevel === 16) {
      PrinceJS.host.emit("campaignEnded", { reason: "timerExpired" });
      PrinceJS.Restart();
      this.state.start("Title");`,
    },
    {
      file: 'src/EndTitle.js',
      find: `  next: function () {
    this.input.keyboard.onDownCallback = null;
    this.state.start("Title");`,
      replace: `  next: function () {
    this.input.keyboard.onDownCallback = null;
    PrinceJS.host.emit("campaignEnded", { reason: "completed" });
    this.state.start("Title");`,
    },
  ],
};
