// Settings → About (#67): the version and the short build commit this device
// runs, read from the bundle itself (vite.config.ts `define`), never from the network.
import 'fake-indexeddb/auto';

import { APP_NAME } from '@app/shared';
import { screen } from '@testing-library/react';

import { readGitSha } from '../../build-config/build-info';
import { APP_COMMIT, APP_VERSION, aboutLine } from '../pages/consumer/SettingsPage';
import { readAppCommit } from '../../vite.config';
import { freshStore, renderConsumer } from './consumerHarness';

describe('Settings → About', () => {
  it('names the version and the build commit, or the version alone when the commit is unknown', () => {
    expect(aboutLine('Ludexa', '0.1.0', 'abc1234')).toBe('Ludexa 0.1.0 · build abc1234');
    expect(aboutLine('Ludexa', '0.1.0', null)).toBe('Ludexa 0.1.0');
  });

  it('injects the 7-character commit the build stamp records', () => {
    const sha = readGitSha(process.cwd());
    expect(APP_COMMIT).toBe(sha === null ? null : sha.slice(0, 7));
    expect(readAppCommit('/')).toBeNull();
    if (APP_COMMIT !== null) expect(APP_COMMIT).toMatch(/^[0-9a-f]{7}$/);
  });

  it('shows the line on the Settings page', async () => {
    await freshStore();
    renderConsumer('/settings');
    const line = await screen.findByText(aboutLine(APP_NAME, APP_VERSION, APP_COMMIT));
    expect(line).toBeInTheDocument();
    if (APP_COMMIT !== null) expect(line).toHaveTextContent(`build ${APP_COMMIT}`);
  });
});
