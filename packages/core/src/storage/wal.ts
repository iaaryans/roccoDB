import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  statSync,
  truncateSync,
  writeSync,
} from 'node:fs';
import { crc32 } from '../crc32.js';

/**
 * Record types stored in the write-ahead log.
 *
 * BEGIN/COMMIT/ROLLBACK bracket transactions. INSERT/UPDATE/DELETE carry
 * document mutations. CHECKPOINT marks a boundary after which the log may
 * be truncated once the data file is durable.
 */
export enum RecordType {
  Begin = 1,
  Commit = 2,
  Rollback = 3,
  Insert = 4,
  Update = 5,
  Delete = 6,
  Checkpoint = 7,
}

const KNOWN_RECORD_TYPES: ReadonlySet<number> = new Set<number>([
  RecordType.Begin,
  RecordType.Commit,
  RecordType.Rollback,
  RecordType.Insert,
  RecordType.Update,
  RecordType.Delete,
  RecordType.Checkpoint,
]);

/**
 * On-disk frame layout (little-endian):
 *
 * ```text
 *   0        4        8        9
 *   +--------+--------+--------+-----------+
 *   | length | crc32  | type   | payload   |
 *   | u32    | u32    | u8     | ...bytes  |
 *   +--------+--------+--------+-----------+
 * ```
 *
 * `length` counts the type byte plus the payload; `crc32` covers exactly
 * those bytes. Every frame is therefore self-validating: a torn tail or a
 * flipped bit is detectable, which is what makes crash recovery safe.
 */
const HEADER_BYTES = 8;

/** Guards against absurd length fields in a corrupt log. */
const MAX_FRAME_BYTES = 64 * 1024 * 1024;

/**
 * Durability policy.
 *
 * - `always` — fsync after every append (safest, slowest)
 * - `commit` — fsync when a COMMIT or CHECKPOINT frame is appended (default)
 * - `never`  — no fsync (tests, scratch data)
 */
export type SyncMode = 'always' | 'commit' | 'never';

/** One validated frame read back from the log. */
export interface WalFrame {
  readonly type: RecordType;
  readonly payload: Uint8Array;
}

/** Result of scanning a WAL file. */
export interface RecoveryResult {
  /** Frames that passed validation, in log order. */
  readonly frames: WalFrame[];
  /** Number of bytes at the front of the file known to be intact. */
  readonly validBytes: number;
  /** Total file size in bytes. */
  readonly totalBytes: number;
  /** Why the scan stopped. */
  readonly stoppedAt: 'end' | 'torn-tail' | 'corrupt';
}

export interface WalOpenOptions {
  syncMode?: SyncMode;
}

/**
 * Append-only writer for the write-ahead log.
 *
 * I/O is deliberately synchronous: with a single writer, blocking the event
 * loop for a bounded fsync is simpler to reason about than interleaved
 * async writes, and it keeps commit ordering deterministic.
 */
export class WalWriter {
  private fd: number | undefined;
  private byteCount: number;

  private constructor(
    readonly filePath: string,
    private readonly syncMode: SyncMode,
    fd: number,
    byteCount: number,
  ) {
    this.fd = fd;
    this.byteCount = byteCount;
  }

  /** Open (or create) a log file for appending. */
  static open(filePath: string, options: WalOpenOptions = {}): WalWriter {
    const fd = openSync(filePath, 'a');
    const byteCount = statSync(filePath).size;
    return new WalWriter(filePath, options.syncMode ?? 'commit', fd, byteCount);
  }

  /** Current log size in bytes. */
  get size(): number {
    return this.byteCount;
  }

  /** Append one frame; returns the number of bytes written. */
  append(type: RecordType, payload: Uint8Array = new Uint8Array(0)): number {
    const fd = this.requireFd();
    const body = new Uint8Array(1 + payload.length);
    body[0] = type;
    body.set(payload, 1);

    const frame = new Uint8Array(HEADER_BYTES + body.length);
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    view.setUint32(0, body.length, true);
    view.setUint32(4, crc32(body), true);
    frame.set(body, HEADER_BYTES);

    writeSync(fd, frame);
    if (this.shouldSync(type)) {
      fsyncSync(fd);
    }
    this.byteCount += frame.length;
    return frame.length;
  }

  /**
   * Truncate the log to zero bytes (checkpoint boundary).
   *
   * Only safe once the data file has been made durable — committed frames
   * live solely in the log until then.
   */
  reset(): void {
    const fd = this.requireFd();
    truncateSync(this.filePath, 0);
    if (this.syncMode !== 'never') {
      fsyncSync(fd);
    }
    this.byteCount = 0;
  }

  /** Flush if needed and close the file descriptor. Idempotent. */
  close(): void {
    const fd = this.fd;
    if (fd === undefined) return;
    if (this.syncMode !== 'never') {
      fsyncSync(fd);
    }
    closeSync(fd);
    this.fd = undefined;
  }

  /** Returns the open descriptor or throws if the writer was closed. */
  private requireFd(): number {
    if (this.fd === undefined) {
      throw new Error(`WAL is closed: ${this.filePath}`);
    }
    return this.fd;
  }

  private shouldSync(type: RecordType): boolean {
    switch (this.syncMode) {
      case 'always':
        return true;
      case 'commit':
        return type === RecordType.Commit || type === RecordType.Checkpoint;
      case 'never':
        return false;
    }
  }
}

/**
 * Scan a log file and return every frame that validates.
 *
 * Recovery stops at the first frame that is truncated or fails its
 * checksum: nothing after an unverifiable frame can be trusted, so the
 * valid prefix is all a caller may replay.
 */
export function recoverWal(filePath: string): RecoveryResult {
  const file = readFileSync(filePath);
  const totalBytes = file.byteLength;
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const frames: WalFrame[] = [];
  let pos = 0;
  let stoppedAt: RecoveryResult['stoppedAt'] = 'end';

  while (pos < totalBytes) {
    if (pos + HEADER_BYTES > totalBytes) {
      stoppedAt = 'torn-tail';
      break;
    }
    const length = view.getUint32(pos, true);
    if (length < 1 || length > MAX_FRAME_BYTES) {
      stoppedAt = 'corrupt';
      break;
    }
    const frameEnd = pos + HEADER_BYTES + length;
    if (frameEnd > totalBytes) {
      stoppedAt = 'torn-tail';
      break;
    }
    const checksum = view.getUint32(pos + 4, true);
    const body = file.subarray(pos + HEADER_BYTES, frameEnd);
    const type = body[0];
    if (!KNOWN_RECORD_TYPES.has(type) || crc32(body) !== checksum) {
      stoppedAt = 'corrupt';
      break;
    }
    frames.push({ type: type as RecordType, payload: body.slice(1) });
    pos = frameEnd;
  }

  return { frames, validBytes: pos, totalBytes, stoppedAt };
}

/** Drop everything after `validBytes` — called after the log is replayed. */
export function truncateWalTo(filePath: string, validBytes: number): void {
  truncateSync(filePath, validBytes);
}
