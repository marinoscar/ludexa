/**
 * 0002: one monotonic active campaign clock and no URL state.
 *
 * Upstream derives the countdown from `Date` (wall time, including pauses and
 * time in the background) and keeps progress in the URL query
 * (`history.replaceState`). The host owns an active clock that advances only with
 * the simulation (spec §7.2) and receives progress as typed events (spec §8).
 * `PrinceJS.startTime` / `endTime` stay as flags so the rest of the code reads
 * the same; their values are never dates.
 */
export default {
  id: '0002-host-clock-and-progress',
  edits: [
    {
      file: 'src/Utils.js',
      find: `  setRemainingMinutesTo15() {
    if (PrinceJS.Utils.getRemainingMinutes() > 15) {
      PrinceJS.Utils.minutes = 15;
      let date = new Date();
      date.setMinutes(date.getMinutes() - (60 - PrinceJS.Utils.minutes));
      PrinceJS.startTime = date;
      PrinceJS.Utils.updateQuery();
    }
  },

  resetRemainingMinutesTo60() {
    PrinceJS.Utils.minutes = 60;
    PrinceJS.startTime = undefined;
    PrinceJS.endTime = undefined;
    PrinceJS.Utils.updateQuery();
  },

  getDeltaTime: function () {
    if (!PrinceJS.startTime) {
      return {
        minutes: -1,
        seconds: -1
      };
    }
    let diff = (PrinceJS.endTime || new Date()).getTime() - PrinceJS.startTime.getTime();`,
      replace: `  setRemainingMinutesTo15() {
    // Ludexa: level skips are not part of scored play; the host decides (practice only).
    PrinceJS.host.emit("skipTimePenalty", {});
  },

  resetRemainingMinutesTo60() {
    PrinceJS.host.emit("timerReset", {});
  },

  getDeltaTime: function () {
    if (!PrinceJS.startTime) {
      return {
        minutes: -1,
        seconds: -1
      };
    }
    let diff = PrinceJS.host.elapsedMs();`,
    },
    {
      file: 'src/Utils.js',
      find: `  getRemainingMinutes: function () {
    let deltaTime = PrinceJS.Utils.getDeltaTime();
    return Math.min(60, Math.max(0, 60 - deltaTime.minutes));
  },`,
      replace: `  getRemainingMinutes: function () {
    if (!PrinceJS.host.timed()) {
      return 60;
    }
    let deltaTime = PrinceJS.Utils.getDeltaTime();
    return Math.min(60, Math.max(0, 60 - deltaTime.minutes));
  },`,
    },
    {
      file: 'src/Utils.js',
      find: `  applyQuery: function () {
    let query = new URLSearchParams(window.location.search);`,
      replace: `  applyQuery: function () {
    // Ludexa: the campaign's checkpoint, not the address bar, sets the start.
    let config = PrinceJS.host.config();
    PrinceJS.currentLevel = config.level;
    PrinceJS.maxHealth = config.maxHealth;
    PrinceJS.currentHealth = config.health;
    PrinceJS.strength = config.strength;
    PrinceJS.startTime = config.clockStarted ? true : undefined;
    return;
    let query = new URLSearchParams(window.location.search);`,
    },
    {
      file: 'src/Utils.js',
      find: `  applyScreenWidth() {
    if (PrinceJS.screenWidth > 0) {`,
      replace: `  applyScreenWidth() {
    // Ludexa: the view sizes the canvas (spec §6.2).
    return;
    if (PrinceJS.screenWidth > 0) {`,
    },
    {
      file: 'src/Utils.js',
      find: `  updateQuery: function () {
    PrinceJS.minutes = PrinceJS.Utils.getRemainingMinutes();`,
      replace: `  updateQuery: function () {
    PrinceJS.host.progress({
      level: PrinceJS.currentLevel,
      maxHealth: PrinceJS.maxHealth,
      strength: PrinceJS.strength
    });
    return;
    PrinceJS.minutes = PrinceJS.Utils.getRemainingMinutes();`,
    },
    {
      file: 'src/Utils.js',
      find: `  restoreQuery: function () {
    if (PrinceJS.Utils.getRemainingMinutes() < PrinceJS.minutes) {`,
      replace: `  restoreQuery: function () {
    return;
    if (PrinceJS.Utils.getRemainingMinutes() < PrinceJS.minutes) {`,
    },
    {
      file: 'src/Utils.js',
      find: `  clearQuery: function () {
    if (PrinceJS.shortcut) {`,
      replace: `  clearQuery: function () {
    return;
    if (PrinceJS.shortcut) {`,
    },
    {
      file: 'src/Utils.js',
      find: `  setHistoryState(state) {
    history.replaceState(`,
      replace: `  setHistoryState(state) {
    return;
    history.replaceState(`,
    },
    {
      file: 'src/Game.js',
      find: `    if (!PrinceJS.startTime) {
      let date = new Date();
      date.setMinutes(date.getMinutes() - (60 - PrinceJS.minutes));
      PrinceJS.startTime = date;
    }`,
      replace: `    if (!PrinceJS.startTime) {
      PrinceJS.startTime = true;
      PrinceJS.host.startClock();
    }`,
    },
    {
      file: 'src/Game.js',
      find: `          if (!jaffar.alive && !PrinceJS.endTime) {
            PrinceJS.endTime = new Date();`,
      replace: `          if (!jaffar.alive && !PrinceJS.endTime) {
            PrinceJS.endTime = true;
            PrinceJS.host.stopClock();`,
    },
    {
      file: 'src/Game.js',
      find: `  updateWorld: function () {
    this.level.update();`,
      replace: `  updateWorld: function () {
    PrinceJS.host.tick(80);
    this.level.update();`,
    },
    {
      file: 'src/Interface.js',
      find: `    if (PrinceJS.Utils.getRemainingMinutes() === 0) {
      this.showRemainingSeconds();
      this.delegate.timeUp();`,
      replace: `    if (!PrinceJS.host.timed()) {
      return;
    }
    if (PrinceJS.Utils.getRemainingMinutes() === 0) {
      this.showRemainingSeconds();
      this.delegate.timeUp();`,
    },
    {
      file: 'src/Interface.js',
      find: `    let minutes = PrinceJS.Utils.getRemainingMinutes();
    this.showText(minutes + (minutes === 1 ? " MINUTE " : " MINUTES ") + "LEFT", "minutes");`,
      replace: `    if (!PrinceJS.host.timed()) {
      this.showText("LEVEL " + PrinceJS.currentLevel, "minutes");
      this.hideTextTimer = 30;
      return;
    }
    let minutes = PrinceJS.Utils.getRemainingMinutes();
    this.showText(minutes + (minutes === 1 ? " MINUTE " : " MINUTES ") + "LEFT", "minutes");`,
    },
  ],
};
