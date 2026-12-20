/**
 * Restore a Sayvonex backup into a (new) Supabase project. NOT TESTED against a real restore yet: try it on a scratch project first.
 *
 * 1. Create the new Supabase project and apply every file in supabase/migrations in order.
 * 2. Re-create the owner in Supabase Auth (Auth users are listed in auth_users.json.enc, but passwords cannot be exported).
 *    Row ids that point to auth.users must match, so create the user, then update the ids, or restore into a project where the same user ids exist.
 * 3. git clone your PRIVATE backup repo (sayvonex-backups) next to this repo.
 * 4. Run with the SAME APP_ENCRYPTION_KEY the backups were made with:
 *      SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... APP_ENCRYPTION_KEY=... \
 *      deno run -A scripts/restore-backup.ts ../sayvonex-backups/latest
 * Storage files (the library bucket) are not part of the backup.
 */
import { db, open } from '../supabase/functions/api/base.ts'

const dir = Deno.args[0]
if (!dir) { console.error('Usage: deno run -A scripts/restore-backup.ts <path to the latest/ folder>'); Deno.exit(1) }

const files = [...Deno.readDirSync(dir)].filter(f => f.name.endsWith('.json.enc') && f.name !== 'auth_users.json.enc').map(f => f.name)
let pending = files
for (let pass = 1; pass <= 6 && pending.length; pass++) {
  const failed: string[] = []
  for (const name of pending) {
    const table = name.replace('.json.enc', '')
    try {
      const rows = JSON.parse(await open((await Deno.readTextFile(`${dir}/${name}`)).trim())) as Record<string, unknown>[]
      for (let i = 0; i < rows.length; i += 200) {
        const { error } = await db.from(table).upsert(rows.slice(i, i + 200))
        if (error) throw new Error(error.message)
      }
      console.log(`restored ${table}: ${rows.length} rows`)
    } catch (e) { failed.push(name); if (pass === 6) console.error(`FAILED ${table}: ${(e as Error).message}`) }
  }
  pending = failed // tables that depend on others succeed on a later pass
}
Deno.exit(pending.length ? 1 : 0)
