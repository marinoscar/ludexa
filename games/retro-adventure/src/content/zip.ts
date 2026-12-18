// The strict ZIP reader moved to `@ludexa/game-packs` (#160), shared with the CLI and the server.
export { crc32, isPlainZipName, listZip, readZipEntry, ZipError } from '@ludexa/game-packs';
export type { ZipEntry, ZipErrorCode, ZipLimits } from '@ludexa/game-packs';
