// Cloudflare Worker (free Cron Trigger): wakes the scheduler every 15 minutes.
// Set the secret once:  npx wrangler secret put CRON_SECRET   (same value as the Supabase Edge Function secret CRON_SECRET)
export default {
  async scheduled(_event, env) {
    if (!env.CRON_SECRET) { console.error('CRON_SECRET is not set on this worker'); return }
    const res = await fetch('https://yldsrqzjkxbrimmiyevz.supabase.co/functions/v1/api', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cron-secret': env.CRON_SECRET }, body: JSON.stringify({ action: 'run_due' }),
    })
    if (!res.ok) console.error('run_due failed', res.status, await res.text())
  },
}
