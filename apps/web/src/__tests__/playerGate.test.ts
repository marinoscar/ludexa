// The sign-in gate's pure parts (#137): which routes a lock waits behind, and
// that inside the Android app the gate waits for E03.6 (#140).
import { gateDeferredOnThisOrigin, isPlayPath, SIGN_IN_PATH } from '../account/PlayerGate';

describe('PlayerGate', () => {
  it('lets a running game play on: only /play routes are spared a lock', () => {
    expect(isPlayPath('/play')).toBe(true);
    expect(isPlayPath('/play/test-game')).toBe(true);
    expect(isPlayPath('/')).toBe(false);
    expect(isPlayPath('/player')).toBe(false);
    expect(isPlayPath('/games/test-game')).toBe(false);
  });

  it('sends the sign-in screen to Settings → Account with next=/', () => {
    expect(SIGN_IN_PATH).toBe('/account?next=%2F');
  });

  it('waits only on the Android app-local origin', () => {
    expect(gateDeferredOnThisOrigin('appassets.androidplatform.net')).toBe(true);
    expect(gateDeferredOnThisOrigin('localhost')).toBe(false);
    expect(gateDeferredOnThisOrigin('ludexa.example.test')).toBe(false);
  });
});
