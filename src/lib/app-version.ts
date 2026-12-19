/**
 * The app's version, as the build stamped it.
 *
 * `__APP_VERSION__` is a compile-time define that `vite.config.ts` fills from
 * `package.json`'s `version` — the one place the number is declared. Nothing
 * else in `src/` may spell a version, so the number the settings window shows
 * and the number the installer ships cannot drift apart.
 *
 * It is read through `typeof` rather than used directly: the define only
 * exists in a Vite build, and `typeof` on an identifier that was never
 * declared answers `'undefined'` instead of throwing a ReferenceError. That is
 * what lets the `tsx` suites and any plain-Node import load this module and
 * read the `'dev'` fallback, rather than failing at import time over a
 * build-time constant they were never given.
 */
declare const __APP_VERSION__: string

/** The build's version, or `'dev'` where the build-time define is absent. */
export const APP_VERSION: string =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__ !== '' ? __APP_VERSION__ : 'dev'
