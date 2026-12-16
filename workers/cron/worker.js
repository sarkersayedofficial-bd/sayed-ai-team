// Cloudflare Worker (free Cron Trigger): wakes the scheduler every 15 minutes.
export default {
  async scheduled() {
    await fetch('https://yldsrqzjkxbrimmiyevz.supabase.co/functions/v1/api', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'run_due' }),
    })
  },
}
