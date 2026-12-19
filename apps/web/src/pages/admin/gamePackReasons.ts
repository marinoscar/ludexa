/**
 * Plain words for a game pack's refusal codes (#163): what the admin page shows
 * when adding a pack is refused or its build fails. The codes are the API's
 * (`docs/game-packs.md`, "Refusal codes"); an unknown one gets a generic line.
 */
const BUILD_REASONS: Record<string, string> = {
  bad_url: 'That is not a web address.',
  not_https: 'The address must start with https://.',
  credentials: 'Leave the user name or token out of the address. A private repository is not supported: upload a .zip instead.',
  unsupported_host: 'Use a github.com, gitlab.com or codeberg.org repository, or an https address of a .zip file.',
  bad_ref: 'That branch or tag name is not valid.',
  private_address: 'The address points to a private or local network. The server only downloads from the public internet.',
  unresolvable: 'The server could not find that host.',
  too_many_redirects: 'The address redirected too many times.',
  http_status: 'The download failed: check the address, and the branch or tag.',
  timeout: 'The download took too long. Try again, or upload a .zip instead.',
  network: 'The download failed. Try again.',
  too_large: 'The file is too large (256 MB at most).',
  bad_zip: 'The file is not a readable .zip.',
  zip_bomb: 'The .zip expands to far more than its size, so it was refused.',
  too_many_files: 'The .zip holds too many files.',
  not_game_files: "These are not this game's files: what the game needs to start was not found (for Prince of Persia, its levels and graphics; for DOS games, at least one .exe, .com or .bat program).",
  missing_required: "Some of the game's required files are missing.",
  bad_path: 'The .zip holds a file with an unsafe name.',
  bad_type: 'The .zip holds a file of a type the game does not use.',
  unknown_type: 'This server has no game that takes this pack.',
  source_gone: 'The uploaded file is no longer on the server. Upload it again.',
  internal: 'Something went wrong on the server. Try again; if it keeps failing, check Administration → Jobs.',
};

/** What a refusal or failed build means, in a sentence. */
export function packReason(code: string | null | undefined): string {
  if (!code) return 'The pack could not be built.';
  if (code.startsWith('import_')) return 'The built pack failed the game’s own check. Please report this.';
  return BUILD_REASONS[code] ?? 'The pack could not be built.';
}

/** The code an API refusal carries: `details.code` for a bad address, else the reason mapped to a code. */
export function refusalCode(details: unknown): string | null {
  if (typeof details !== 'object' || details === null) return null;
  const { code, reason } = details as { code?: unknown; reason?: unknown };
  if (typeof code === 'string') return code;
  const byReason: Record<string, string> = {
    GAME_PACK_UNKNOWN_TYPE: 'unknown_type',
    GAME_PACK_TOO_LARGE: 'too_large',
    GAME_PACK_SOURCE_GONE: 'source_gone',
  };
  return typeof reason === 'string' ? (byReason[reason] ?? null) : null;
}
