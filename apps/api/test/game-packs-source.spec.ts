// #161: a game pack's Git source is fetched as the host's own archive .zip, through the
// platform's egress guard and pinned GET. Every hop (redirects included) is checked again:
// https only, no credentials, no private, loopback or link-local address, a size cap and a
// deadline. Nothing here reaches the network: the resolver and the transport are scripted.
import { PinnedGetError, type HostResolver, type PinnedGetRequest, type PinnedGetResponse, type PinnedGetTransport } from '@marinoscar/platform-api/core';

import { archiveUrlFor, GuardedArchiveFetcher, SourceFetchError } from '../src/game-packs/git-source';

const PUBLIC = '8.8.8.8'; // a public address; the scripted transport never connects
const dns = (table: Record<string, string>): HostResolver => ({
  resolveAll: async (host) => {
    const address = table[host];
    if (!address) throw new Error('NXDOMAIN');
    return [{ address, family: address.includes(':') ? 6 : 4 }];
  },
});

class ScriptedTransport implements PinnedGetTransport {
  readonly seen: string[] = [];
  constructor(private readonly answer: (url: string) => PinnedGetResponse | Error) {}
  async get(request: PinnedGetRequest): Promise<PinnedGetResponse> {
    this.seen.push(`${request.target.url.toString()} @${request.target.address}`);
    const result = this.answer(request.target.url.toString());
    if (result instanceof Error) throw result;
    return result;
  }
}

const zipBody = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
const ok = (): PinnedGetResponse => ({ status: 200, headers: {}, body: zipBody });
const codeOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SourceFetchError) return error.code;
    throw error;
  }
  return 'resolved';
};

describe('archiveUrlFor (#161)', () => {
  it('turns a repository address into its host archive', () => {
    expect(archiveUrlFor('https://github.com/owner-a/game-files')).toBe('https://github.com/owner-a/game-files/archive/HEAD.zip');
    expect(archiveUrlFor('https://github.com/owner-a/game-files.git', 'v1.2')).toBe('https://github.com/owner-a/game-files/archive/v1.2.zip');
    expect(archiveUrlFor('https://gitlab.com/group-a/game-files', 'main')).toBe('https://gitlab.com/group-a/game-files/-/archive/main/game-files-main.zip');
    expect(archiveUrlFor('https://codeberg.org/owner-a/game-files', 'main')).toBe('https://codeberg.org/owner-a/game-files/archive/main.zip');
    expect(archiveUrlFor('https://files.example.test/packs/game.zip')).toBe('https://files.example.test/packs/game.zip');
  });

  it('refuses http, credentials, an unknown host and a bad ref', () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
        return 'none';
      } catch (error) {
        return (error as SourceFetchError).code;
      }
    };
    expect(code(() => archiveUrlFor('http://github.com/owner-a/game-files'))).toBe('not_https');
    expect(code(() => archiveUrlFor('https://user:token@github.com/owner-a/game-files'))).toBe('credentials');
    expect(code(() => archiveUrlFor('https://git.example.test/owner-a/game-files'))).toBe('unsupported_host');
    expect(code(() => archiveUrlFor('https://github.com/owner-a/game-files', '../../etc'))).toBe('bad_ref');
    expect(code(() => archiveUrlFor('not a url'))).toBe('bad_url');
  });
});

describe('GuardedArchiveFetcher (#161)', () => {
  const limits = { maxBytes: 1024, timeoutMs: 1000, maxRedirects: 2 };

  it('fetches a public archive and follows a redirect, checking the new host', async () => {
    const transport = new ScriptedTransport((url) =>
      url.startsWith('https://github.com/') ? { status: 302, headers: { location: 'https://codeload.example.test/zip/main' }, body: Buffer.alloc(0) } : ok(),
    );
    const fetcher = new GuardedArchiveFetcher(dns({ 'github.com': PUBLIC, 'codeload.example.test': '8.8.4.4' }), transport, limits);
    const bytes = await fetcher.fetch('https://github.com/owner-a/game-files/archive/HEAD.zip');
    expect(Buffer.from(bytes).equals(zipBody)).toBe(true);
    expect(transport.seen).toEqual(['https://github.com/owner-a/game-files/archive/HEAD.zip @8.8.8.8', 'https://codeload.example.test/zip/main @8.8.4.4']);
  });

  it('refuses a host that resolves to a private, loopback or link-local address', async () => {
    for (const address of ['10.0.0.5', '127.0.0.1', '169.254.169.254', '::1']) {
      const transport = new ScriptedTransport(ok);
      const fetcher = new GuardedArchiveFetcher(dns({ 'files.example.test': address }), transport, limits);
      expect(await codeOf(fetcher.fetch('https://files.example.test/game.zip'))).toBe('private_address');
      expect(transport.seen).toEqual([]);
    }
  });

  it('re-checks a redirect: to a private address or to http is refused before any request', async () => {
    const toPrivate = new ScriptedTransport(() => ({ status: 301, headers: { location: 'https://internal.example.test/x.zip' }, body: Buffer.alloc(0) }));
    expect(await codeOf(new GuardedArchiveFetcher(dns({ 'github.com': PUBLIC, 'internal.example.test': '192.168.1.2' }), toPrivate, limits).fetch('https://github.com/a/b/archive/HEAD.zip'))).toBe(
      'private_address',
    );
    expect(toPrivate.seen).toHaveLength(1);
    const toHttp = new ScriptedTransport(() => ({ status: 302, headers: { location: 'http://github.com/a.zip' }, body: Buffer.alloc(0) }));
    expect(await codeOf(new GuardedArchiveFetcher(dns({ 'github.com': PUBLIC }), toHttp, limits).fetch('https://github.com/a/b/archive/HEAD.zip'))).toBe('not_https');
  });

  it('stops a redirect loop, an oversized body, a timeout and an HTTP error with their codes', async () => {
    const resolver = dns({ 'github.com': PUBLIC });
    const loop = new ScriptedTransport(() => ({ status: 302, headers: { location: 'https://github.com/again.zip' }, body: Buffer.alloc(0) }));
    expect(await codeOf(new GuardedArchiveFetcher(resolver, loop, limits).fetch('https://github.com/a.zip'))).toBe('too_many_redirects');
    expect(loop.seen).toHaveLength(3);
    expect(await codeOf(new GuardedArchiveFetcher(resolver, new ScriptedTransport(() => new PinnedGetError('too_large', 'big')), limits).fetch('https://github.com/a.zip'))).toBe('too_large');
    expect(await codeOf(new GuardedArchiveFetcher(resolver, new ScriptedTransport(() => new PinnedGetError('timeout', 'slow')), limits).fetch('https://github.com/a.zip'))).toBe('timeout');
    expect(await codeOf(new GuardedArchiveFetcher(resolver, new ScriptedTransport(() => ({ status: 404, headers: {}, body: Buffer.alloc(0) })), limits).fetch('https://github.com/a.zip'))).toBe('http_status');
    expect(await codeOf(new GuardedArchiveFetcher(dns({}), new ScriptedTransport(ok), limits).fetch('https://github.com/a.zip'))).toBe('unresolvable');
  });
});
