/**
 * 0005: the host owns the countdown's length (#205).
 *
 * Upstream's countdown is always 60 minutes. In Ludexa the player can add 15
 * minutes to a Classic campaign in progress, so the remaining minutes and the
 * "every 5 minutes" banner read the limit from the host, live, in whole
 * minutes (`PrinceJS.host.limitMinutes()`; 60 unless the player added time).
 * Untimed modes still return early through 0002's `host.timed()` checks.
 */
export default {
  id: '0005-host-time-limit',
  edits: [
    {
      file: 'src/Utils.js',
      find: `    let deltaTime = PrinceJS.Utils.getDeltaTime();
    return Math.min(60, Math.max(0, 60 - deltaTime.minutes));`,
      replace: `    let deltaTime = PrinceJS.Utils.getDeltaTime();
    let limit = PrinceJS.host.limitMinutes();
    return Math.min(limit, Math.max(0, limit - deltaTime.minutes));`,
    },
    {
      file: 'src/Interface.js',
      find: `      (PrinceJS.Utils.getRemainingMinutes() < 60 &&`,
      replace: `      (PrinceJS.Utils.getRemainingMinutes() < PrinceJS.host.limitMinutes() &&`,
    },
  ],
};
