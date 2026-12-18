/**
 * Fetching a pack's source from a Git address (#161). A repository is fetched
 * as its host's archive of one ref (a `.zip` over HTTPS), not by running `git`:
 * no binary, no protocol of its own, and every request goes through the
 * platform's egress guard. The host's address is resolved and checked public
 * at every hop, the connection is pinned to it, and a redirect is followed
 * only to another checked https address. Size and time are capped.
 *
 * Supported: github.com, gitlab.com and codeberg.org repositories (owner/name,
 * with `.git` or not), and any https address of a `.zip` file. Other hosts are
 * refused with `unsupported_host`: the owner downloads the `.zip` and uploads it.
 */
import { Injectable } from '@nestjs/common';
import {
  nodePinnedGetTransport,
  PinnedGetError,
  resolveWebhookTarget,
  systemHostResolver,
  WebhookEgressError,
  type HostResolver,
  type PinnedGetTransport,
  type WebhookEgressPolicy,
} from '@marinoscar/platform-api/core';

export type SourceFetchErrorCode =
  | 'bad_url'
  | 'not_https'
  | 'credentials'
  | 'unsupported_host'
  | 'bad_ref'
  | 'private_address'
  | 'unresolvable'
  | 'too_large'
  | 'timeout'
  | 'network'
  | 'http_status'
  | 'too_many_redirects';

export class SourceFetchError extends Error {
  constructor(
    readonly code: SourceFetchErrorCode,
    /** The host concerned (never the path, the query or a credential). */
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`);
    this.name = 'SourceFetchError';
  }
}

export const SOURCE_FETCH_LIMITS = {
  /** The most bytes one source archive may have. */
  maxBytes: 256 * 1024 * 1024,
  /** The deadline of one request. */
  timeoutMs: 120_000,
  maxRedirects: 3,
} as const;

/** Public https targets only: no plain http, no private, loopback or link-local address, no exemptions. */
export const SOURCE_EGRESS_POLICY: WebhookEgressPolicy = { allowInsecureHttp: false, allowPrivateTargets: false, allowedHosts: [] };

const REF = /^[A-Za-z0-9._-][A-Za-z0-9._/-]{0,254}$/;
const SEGMENT = /^[A-Za-z0-9._-]{1,100}$/;

/** The address checks that need no network: https, no credentials. */
function parse(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SourceFetchError('bad_url', 'address');
  }
  if (url.protocol !== 'https:') throw new SourceFetchError('not_https', url.host || 'address');
  if (url.username !== '' || url.password !== '') throw new SourceFetchError('credentials', url.host);
  return url;
}

/**
 * The archive address for a repository address and a ref (default: the
 * repository's default branch). Throws `SourceFetchError` for an address this
 * server will not fetch; resolves nothing.
 */
export function archiveUrlFor(raw: string, ref?: string): string {
  const url = parse(raw.trim());
  if (ref !== undefined && ref !== '' && (!REF.test(ref) || ref.split('/').some((part) => part === '..' || part === '.' || part === ''))) {
    throw new SourceFetchError('bad_ref', url.host);
  }
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  if (parts.length > 0) parts[parts.length - 1] = parts[parts.length - 1]!.replace(/\.git$/, '');
  const repo = (count: number) => parts.length === count && parts.every((part) => SEGMENT.test(part));
  const at = ref === undefined || ref === '' ? undefined : encodeURI(ref);
  if (host === 'github.com' && repo(2)) return `https://github.com/${parts.join('/')}/archive/${at ?? 'HEAD'}.zip`;
  if (host === 'codeberg.org' && repo(2)) return `https://codeberg.org/${parts.join('/')}/archive/${at ?? 'HEAD'}.zip`;
  if (host === 'gitlab.com' && parts.length >= 2 && parts.length <= 6 && parts.every((part) => SEGMENT.test(part))) {
    const name = parts[parts.length - 1]!;
    const tag = at ?? 'HEAD';
    return `https://gitlab.com/${parts.join('/')}/-/archive/${tag}/${name}-${tag.replace(/\//g, '-')}.zip`;
  }
  if (/\.zip$/i.test(url.pathname) && url.search === '' && url.hash === '') return url.toString();
  throw new SourceFetchError('unsupported_host', host);
}

/** Fetches one archive's bytes. A port: tests bind a fake. */
export interface ArchiveFetcher {
  fetch(url: string): Promise<Uint8Array>;
}

export const ARCHIVE_FETCHER = Symbol('ARCHIVE_FETCHER');

const EGRESS_CODES: Record<string, SourceFetchErrorCode> = {
  invalid_url: 'bad_url',
  scheme_not_allowed: 'not_https',
  userinfo_not_allowed: 'credentials',
  port_not_allowed: 'private_address',
  private_target: 'private_address',
  unresolvable: 'unresolvable',
};

/** The default fetcher: the platform's egress guard and pinned GET, redirects re-checked. */
@Injectable()
export class GuardedArchiveFetcher implements ArchiveFetcher {
  constructor(
    private readonly resolver: HostResolver = systemHostResolver,
    private readonly transport: PinnedGetTransport = nodePinnedGetTransport,
    private readonly limits: { maxBytes: number; timeoutMs: number; maxRedirects: number } = SOURCE_FETCH_LIMITS,
  ) {}

  async fetch(raw: string): Promise<Uint8Array> {
    let address = raw;
    for (let hop = 0; hop <= this.limits.maxRedirects; hop += 1) {
      const host = parse(address).host;
      let target;
      try {
        target = await resolveWebhookTarget(address, SOURCE_EGRESS_POLICY, this.resolver);
      } catch (error) {
        if (error instanceof WebhookEgressError) throw new SourceFetchError(EGRESS_CODES[error.code] ?? 'network', host);
        throw error;
      }
      let response;
      try {
        response = await this.transport.get({ target, headers: { 'user-agent': 'ludexa-game-packs', accept: '*/*' }, timeoutMs: this.limits.timeoutMs, maxBytes: this.limits.maxBytes });
      } catch (error) {
        if (error instanceof PinnedGetError) throw new SourceFetchError(error.code, host);
        throw new SourceFetchError('network', host);
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.location;
        if (!location) throw new SourceFetchError('http_status', `${host} ${response.status}`);
        address = new URL(location, address).toString();
        continue;
      }
      if (response.status !== 200) throw new SourceFetchError('http_status', `${host} ${response.status}`);
      return new Uint8Array(response.body);
    }
    throw new SourceFetchError('too_many_redirects', parse(raw).host);
  }
}
