/** Types for build.mjs (used by the unit tests). */
export interface PatchEdit {
  readonly file: string;
  readonly find: string;
  readonly replace: string;
}
export interface Patch {
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly edits: readonly PatchEdit[];
}
export const UPSTREAM_REPO: string;
export const UPSTREAM_COMMIT: string;
export const LOAD_ORDER: readonly string[];
export function loadPatches(dir?: string): Promise<Patch[]>;
export function applyPatches(files: Map<string, string>, patches: readonly Pick<Patch, 'id' | 'edits'>[]): Map<string, string>;
export function renderRuntime(patched: Map<string, string>, patches: readonly Pick<Patch, 'id'>[]): string;
export function renderDiff(files: Map<string, string>, patched: Map<string, string>): string;
export function build(options?: { check?: boolean }): Promise<unknown>;
