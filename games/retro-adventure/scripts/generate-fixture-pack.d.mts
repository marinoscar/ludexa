/** Types for generate-fixture-pack.mjs (used by the unit tests). */
export const PACK_FORMAT: string;
export const PACK_ID: string;
export const PACK_VERSION: string;
export function engineActionNames(): string[];
export function engineSounds(): Map<string, string>;
export function buildPack(): Map<string, Buffer>;
export function stalePaths(files: Map<string, Buffer>, out?: string): string[];
export function writePack(files: Map<string, Buffer>, out?: string): void;
