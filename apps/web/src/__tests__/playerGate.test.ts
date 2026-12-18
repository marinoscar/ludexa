// The sign-in gate's pure parts (#137): which routes a lock waits behind, and
// where the sign-in screen sends the player. The Android app has the same gate (#140).
import { isPlayPath, SIGN_IN_PATH } from '../account/PlayerGate';
import { serverName } from '../account/NativeAccountPage';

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

  it('names the Android app’s server by its host, and nothing for a missing or broken one', () => {
    expect(serverName('https://ludexa.example.test')).toBe('ludexa.example.test');
    expect(serverName('https://ludexa.example.test:8443')).toBe('ludexa.example.test:8443');
    expect(serverName(undefined)).toBeNull();
    expect(serverName('not a url')).toBeNull();
  });
});
