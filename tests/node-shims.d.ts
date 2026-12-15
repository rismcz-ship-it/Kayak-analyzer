// Minimal ambient declarations for the Node built-ins the test suites use.
//
// The repository has no `@types/node` dependency: the app itself is
// browser-only, and the suites only need a handful of Node APIs. Without
// these declarations `tsc` cannot see `node:fs`, `node:url`, `node:crypto` or
// `process` at all, and the test program would not type-check.
//
// This file declares exactly the surface the suites use. If a suite starts
// using more of Node, extend it here — a missing declaration fails the
// typecheck rather than silently passing.

/** The subset of Node's Buffer the suites rely on: a Uint8Array view. */
declare type Buffer = Uint8Array

declare module 'node:fs' {
  export function readFileSync(path: string | URL): Buffer
  export function statSync(path: string | URL): { size: number }
  export function existsSync(path: string | URL): boolean
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}

declare module 'node:os' {
  export function homedir(): string
  export function availableParallelism(): number
}

declare module 'node:crypto' {
  export function createHash(algorithm: string): {
    update(data: Buffer): { digest(encoding: string): string }
  }
}

// The surface the sharded suites use to run their case matrix in parallel
// child processes: spawn this same file with an env marker, stream the
// children's output, and read back a JSON tally line. Mirrors what
// tests/run-suites.mjs does one level up.
declare module 'node:child_process' {
  export function spawn(
    command: string,
    args?: readonly string[],
    options?: {
      cwd?: string
      env?: Record<string, string | undefined>
      stdio?: Array<'ignore' | 'pipe'>
    },
  ): {
    stdout: { on(event: 'data', listener: (chunk: Buffer) => void): void }
    stderr: { on(event: 'data', listener: (chunk: Buffer) => void): void }
    on(event: 'error', listener: (err: Error) => void): void
    on(event: 'close', listener: (code: number | null) => void): void
    kill(): void
  }
}

declare const process: {
  exit(code?: number): never
  execPath: string
  cwd(): string
  env: Record<string, string | undefined>
  argv: string[]
  stdout: { write(text: string, callback?: () => void): void }
}
