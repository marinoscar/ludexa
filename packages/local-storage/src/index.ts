/**
 * @ludexa/local-storage: everything a player owns, stored on the device
 * (VISION §7.1). Game code and the app depend on the `LocalStore` contract.
 */
export type * from './contract.js';
export { StorageError, ConflictError, isStorageError, toStorageError } from './errors.js';
export type { StorageErrorCode, StorageErrorDetails } from './errors.js';
export { DEFAULT_PROFILE_NAME, OUTBOX_PAYLOAD_VERSION } from './core/store.js';
export { createMemoryStore } from './memory-store.js';
export type { MemoryLocalStore, MemoryStoreOptions } from './memory-store.js';
export { createDexieStore, DEFAULT_DATABASE_NAME } from './dexie-store.js';
export type { DexieLocalStore, DexieStoreOptions } from './dexie-store.js';
export { CURRENT_SCHEMA_VERSION, SCHEMA_VERSIONS } from './dexie-schema.js';
export type { SchemaVersion } from './dexie-schema.js';
export { requestPersistentStorage, getPersistenceStatus } from './persistence.js';
export type { PersistenceStatus } from './persistence.js';
export { exportAll, importData, parseExport, exportDocumentSchema, EXPORT_FORMAT, EXPORT_VERSION } from './export-import.js';
export type { ExportDocument, ExportOptions, ImportOptions } from './export-import.js';
