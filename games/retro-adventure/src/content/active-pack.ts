/**
 * Which pack a game plays (#96). Training always plays the bundled practice
 * pack's training room. A campaign plays the pack it was started with
 * (`contentPackId` and version in its save); a new one plays the owner's
 * imported files when they are on this device, else the practice levels. A
 * campaign whose pack is not here is kept and the view asks for those files.
 */
import type { PackSource } from '../runtime/pack';
import type { PackManifest } from './manifest';

export interface PackChoice {
  readonly manifest: PackManifest;
  readonly source: () => Promise<PackSource>;
}

export type ActivePack = { readonly kind: 'ok'; readonly pack: PackChoice } | { readonly kind: 'needsContent'; readonly packId: string; readonly version: string };

export interface PackDeps {
  readonly practice: () => Promise<PackChoice>;
  /** The imported pack, or null when none is complete on this device. */
  readonly personal: () => Promise<PackChoice | null>;
}

export async function activePack(bound: { readonly contentPackId: string | null; readonly contentVersion: string | null }, mode: string, deps: PackDeps): Promise<ActivePack> {
  if (mode === 'training') return { kind: 'ok', pack: await deps.practice() };
  const personal = await deps.personal().catch(() => null);
  if (bound.contentPackId === null) return { kind: 'ok', pack: personal ?? (await deps.practice()) };
  const matches = (p: PackChoice) => p.manifest.contentPackId === bound.contentPackId && p.manifest.contentVersion === bound.contentVersion;
  if (personal && matches(personal)) return { kind: 'ok', pack: personal };
  const practice = await deps.practice();
  if (matches(practice)) return { kind: 'ok', pack: practice };
  return { kind: 'needsContent', packId: bound.contentPackId, version: bound.contentVersion ?? '' };
}
