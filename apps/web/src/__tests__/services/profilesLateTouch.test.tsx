// A page that saves on unmount (the play page's final flush) can finish after the whole
// ProfilesProvider is gone. Its late `touch` must then do nothing (#60).
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { freshStore } from '../consumerHarness';
import { ProfilesProvider, useProfiles, type ProfilesValue } from '../../services/profiles';

function Capture({ onValue }: { onValue: (v: ProfilesValue) => void }) {
  const value = useProfiles();
  onValue(value);
  return <p>ready</p>;
}

describe('ProfilesProvider after unmount', () => {
  afterEach(() => vi.restoreAllMocks());

  it('ignores a late touch and a late profile change without a state update', async () => {
    await freshStore();
    const errors = vi.spyOn(console, 'error');
    let captured: ProfilesValue | null = null;
    const { unmount } = render(
      <ProfilesProvider>
        <Capture onValue={(v) => (captured = v)} />
      </ProfilesProvider>,
    );
    await waitFor(() => expect(screen.getByText('ready')).toBeTruthy());
    const value = captured!;
    unmount();

    expect(() => value.touch()).not.toThrow();
    await expect(value.renameProfile(value.activeProfile.id, 'Player A')).resolves.toBeUndefined();
    expect(errors).not.toHaveBeenCalled();
  });
});
