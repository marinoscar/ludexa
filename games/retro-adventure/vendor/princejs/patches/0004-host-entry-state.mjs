/**
 * 0004: the host chooses where a session enters the game.
 *
 * Upstream always waits on "Press to Start" and then plays the title sequence.
 * In Ludexa the player already pressed Play: a new campaign enters the title
 * sequence (the original intro), a resumed one enters its level directly. The
 * Web Audio unlock that upstream did on the first press is done by the host on
 * the Play gesture.
 */
export default {
  id: '0004-host-entry-state',
  edits: [
    {
      file: 'src/Preloader.js',
      find: `  create: function () {
    this.text.setText("Press to Start");
`,
      replace: `  create: function () {
    this.text.setText("Press to Start");
    if (PrinceJS.host.config().autoStart) {
      this.start();
      return;
    }
`,
    },
    {
      file: 'src/Preloader.js',
      find: `  start: function () {
    if (PrinceJS.SKIP_TITLE) {
      this.state.start("Game");
    } else {
      this.state.start("Title");
    }
  }`,
      replace: `  start: function () {
    this.input.keyboard.onDownCallback = null;
    let entry = PrinceJS.host.config().entryState;
    if (entry) {
      this.state.start(entry);
    } else if (PrinceJS.SKIP_TITLE) {
      this.state.start("Game");
    } else {
      this.state.start("Title");
    }
  }`,
    },
  ],
};
