/**
 * @rocco/core — roccoDB v2 engine internals.
 *
 * Pure TypeScript, zero native dependencies: what runs in CI is exactly
 * what ships on npm. Phase 1 lands the storage foundation (WAL + recovery);
 * later phases add page files, B+ tree indexes, MVCC, and the query engine.
 */
export { crc32 } from './crc32.js';
export { RecordType, WalWriter, recoverWal, truncateWalTo } from './storage/wal.js';
export type { RecoveryResult, SyncMode, WalFrame, WalOpenOptions } from './storage/wal.js';
