import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { dangerZoneLastViolations } from '@marinoscar/platform-web/user-data/headless';

import { ADMIN_SECTIONS } from '../config/adminSections';
import { NAVIGATION } from '../config/navigation';
import { USER_SETTINGS_SECTIONS } from '../config/userSettingsSections';
import { sliceRoutes } from '../slices/manifest';

// The Settings UI Pattern, as tests: every card is reachable (account/AccountApp.tsx has its
// route) and the app's own card declares the exact permission its API route
// enforces. The packaged cards are checked by the platform's own suites.
const read = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const appSource = read('../account/AccountApp.tsx');
// Every path the account module routes: the core's literal routes in account/AccountApp.tsx and the enabled slices' (src/slices/<id>.tsx).
const routedPaths = new Set([...[...appSource.matchAll(/path="([^"]+)"/g)].map((match) => match[1]!.replace(/^\//, '')), ...sliceRoutes.map((route) => route.path)]);
const cards = [...ADMIN_SECTIONS, ...USER_SETTINGS_SECTIONS].flatMap((section) => section.cards);

describe('settings registries', () => {
  it('give every card a unique path', () => {
    const paths = cards.map((card) => card.path);
    expect(paths.every(Boolean)).toBe(true);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it.each(cards.map((card) => [card.path!]))('route %s exists (AccountApp.tsx or an enabled slice)', (path) => {
    expect(routedPaths.has(path.replace(/^\//, ''))).toBe(true);
  });

  it('keep the Danger Zone group last in both hubs', () => {
    expect(dangerZoneLastViolations(ADMIN_SECTIONS, '/admin/settings/factory-reset')).toEqual([]);
    expect(dangerZoneLastViolations(USER_SETTINGS_SECTIONS, '/account/settings/danger-zone')).toEqual([]);
  });

  it('gate the notes card with the permission GET /api/notes enforces', () => {
    const controller = read('../../../api/src/notes/notes.controller.ts');
    const listRoute = /@Get\(\)\s*\n\s*@Auth\(\{ permissions: \['([^']+)'\] \}\)/.exec(controller);
    const card = cards.find((c) => c.path === '/account/notes');
    expect(listRoute?.[1]).toBe('notes:read');
    expect(card?.permission).toBe(listRoute?.[1]);
  });

  it('show the About card last in Operations, with the permission GET /api/admin/about enforces', () => {
    const operations = ADMIN_SECTIONS.find((section) => section.label === 'Operations');
    const card = operations?.cards.at(-1);
    expect(card?.title).toBe('About');
    expect(card?.path).toBe('/admin/settings/about');
    // The host slice's default (AboutModule.forRoot in apps/api/src/platform/about.config.ts sets no other).
    expect(read('../../../api/src/platform/about.config.ts')).not.toMatch(/permission:/);
    expect(card?.permission).toBe('system_settings:read');
    expect(appSource).toMatch(/path="admin\/settings\/about" element=\{<Gate permission="system_settings:read"><AboutPage \/><\/Gate>\}/);
  });
});

// The shell's navigation (the rail, the bottom bar, the user menu) reaches the
// same routes, behind the same permissions, as the cards.
describe('shell navigation', () => {
  it.each(NAVIGATION.destinations.filter((d) => d.path !== '/').map((d) => [d.path]))('destination %s has a route', (path) => {
    expect(routedPaths.has(path.replace(/^\//, ''))).toBe(true);
  });

  it('gate the Notes destination with its card\'s permission', () => {
    const destination = NAVIGATION.destinations.find((d) => d.key === 'notes');
    expect(destination?.permission).toBe(cards.find((c) => c.path === '/account/notes')?.permission);
  });

  it('fit the bottom bar (four destinations at most)', () => {
    expect(NAVIGATION.destinations.length).toBeLessThanOrEqual(4);
  });
});
