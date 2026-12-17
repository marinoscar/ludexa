/**
 * 0001: timers and DOM lookups go through the Ludexa host.
 *
 * Upstream schedules game logic with `setTimeout` (wall time, keeps running while
 * paused or after exit) and finds its canvas with document-wide queries. The
 * host gives a pausable scheduler that is cleared on destroy, and the instance's
 * own canvas and container.
 */
export default {
  id: '0001-host-timers-and-dom',
  edits: [
    {
      file: 'src/Utils.js',
      find: `      setTimeout(() => {
        Promise.resolve()
          .then(() => {
            return fn && fn();
          })
          .then((result) => {
            resolve(result);
          });
      }, millis);
    });
  },

  delayedCancelable`,
      replace: `      PrinceJS.host.setTimeout(() => {
        Promise.resolve()
          .then(() => {
            return fn && fn();
          })
          .then((result) => {
            resolve(result);
          });
      }, millis);
    });
  },

  delayedCancelable`,
    },
    {
      file: 'src/Utils.js',
      find: `      cancel: () => {
        clearTimeout(timeout);
      },
      promise: new Promise((resolve) => {
        timeout = setTimeout(() => {`,
      replace: `      cancel: () => {
        PrinceJS.host.clearTimeout(timeout);
      },
      promise: new Promise((resolve) => {
        timeout = PrinceJS.host.setTimeout(() => {`,
    },
    {
      file: 'src/Utils.js',
      find: `      let result = fn && fn();
      setTimeout(() => {`,
      replace: `      let result = fn && fn();
      PrinceJS.host.setTimeout(() => {`,
    },
    {
      file: 'src/Utils.js',
      find: `  effectivePointer: function (game) {
    let width = document.getElementsByTagName("canvas")[0].getBoundingClientRect().width;
    let height = document.getElementsByTagName("canvas")[0].getBoundingClientRect().height;`,
      replace: `  effectivePointer: function (game) {
    let width = PrinceJS.host.canvas().getBoundingClientRect().width;
    let height = PrinceJS.host.canvas().getBoundingClientRect().height;`,
    },
    {
      file: 'src/Utils.js',
      find: `  effectiveScreenSize: function (game) {
    let width = document.getElementsByTagName("canvas")[0].getBoundingClientRect().width;
    let height = document.getElementsByTagName("canvas")[0].getBoundingClientRect().height;`,
      replace: `  effectiveScreenSize: function (game) {
    let width = PrinceJS.host.canvas().getBoundingClientRect().width;
    let height = PrinceJS.host.canvas().getBoundingClientRect().height;`,
    },
    {
      file: 'src/Utils.js',
      find: `    return document.getElementById("gameContainer");`,
      replace: `    return PrinceJS.host.container();`,
    },
    {
      file: 'src/Utils.js',
      find: `  random: function (max) {
    return Math.floor(Math.random() * Math.floor(max));`,
      replace: `  random: function (max) {
    return Math.floor(PrinceJS.host.random() * Math.floor(max));`,
    },
  ],
};
