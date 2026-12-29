export interface NasFs {
  readFileSync(path: string): Buffer
  writeFileSync(path: string, data: Buffer | string): void
  renameSync(from: string, to: string): void
  copyFileSync(from: string, to: string): void
  existsSync(path: string): boolean
}
/** Where the steps run and where their retries are logged. */
export interface NasEnv {
  fs?: NasFs
  sleep?: (ms: number) => void
  log?: (line: string) => void
}
/** One step: also its own waits between tries. */
export interface NasIo extends NasEnv {
  waits?: readonly number[]
}
export interface Receipt { path: string; length: number; sha256: string }

export declare const TRANSIENT_CODES: Set<string>
export declare const READ_WAITS_MS: readonly number[]
export declare const RENAME_WAITS_MS: readonly number[]
export declare const COPY_WAITS_MS: readonly number[]
export declare function isTransient(e: unknown): boolean
export declare function sleepSync(ms: number): void
export declare function retrySync<T>(
  fn: (attempt: number) => T,
  opts: { waits: readonly number[]; retryIf?: (e: unknown) => boolean; sleep?: (ms: number) => void; onRetry?: (e: unknown, attempt: number) => void },
): T
export declare function renameRetry(from: string, to: string, io?: NasIo & { landedOk?: boolean }): void
export declare function copyRetry(from: string, to: string, io?: NasIo): void
export declare function writeRetry(path: string, data: Buffer | string, io?: NasIo): void
export declare function replaceFile(path: string, data: Buffer | string, io?: NasEnv & { tmp?: string }): void
export declare function readRetry<T>(path: string, parse: (buf: Buffer) => T, io?: NasIo): T
export declare function publish(path: string, bytes: Buffer, io?: NasEnv & { tmp?: string }): Receipt
export declare function readBack<T>(receipt: Receipt, parse: (buf: Buffer) => T, io?: NasIo): T
export declare function publishVerified<T>(
  path: string,
  bytes: Buffer,
  opts: NasEnv & { parse: (buf: Buffer) => T; accept?: (parsed: T) => string | null; backup?: string; tmp?: string; onRefuse?: (e: Error) => void; onFail?: (e: Error) => void },
): T
