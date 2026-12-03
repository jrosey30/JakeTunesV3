/**
 * Publish a file to the NAS atomically: stage to a unique tmp, optionally prove the staged copy
 * parses, then rename over the destination. Moved here unchanged from index.ts (2026-12-02,
 * Project Fluidity Step 3) so the library save worker publishes the same way main does.
 *
 * Why a staged tmp + rename: an in-place write over SMB does not reliably truncate, so a
 * shorter new file kept the old file's trailing bytes (the 2026-06-27 NAS library.json
 * corruption). tmp + rename cannot produce that. On SMB the rename can fail "Resource busy
 * (16)"; that fails SAFE — the prior complete file stays and the tmp is cleaned up.
 *
 * `verifyJson` JSON.parses the STAGED tmp BEFORE it is renamed live, so a bad stage is
 * discarded WITHOUT clobbering the prior good copy (used for library.json, which the mobile
 * backend hard-depends on).
 */
import { readFile, rename, unlink } from 'node:fs/promises'

export async function atomicPublishToNas(
  destPath: string,
  stage: (tmpPath: string) => Promise<void>,
  opts?: { verifyJson?: boolean },
): Promise<void> {
  const tmp = `${destPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  try {
    await stage(tmp)
    if (opts?.verifyJson) {
      // Parse the staged tmp before publishing. If it didn't round-trip we
      // throw here and the prior good NAS file is left untouched.
      JSON.parse(await readFile(tmp, 'utf-8'))
    }
    await rename(tmp, destPath)
  } catch (err) {
    try { await unlink(tmp) } catch { /* tmp may never have been created */ }
    throw err
  }
}
