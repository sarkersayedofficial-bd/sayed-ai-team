// Cloudflare Pages Function: forwards Telegram updates to the Supabase function.
export const onRequestPost = async ({ request, env }: { request: Request; env: { VITE_SUPABASE_URL: string } }) => {
  const secret = request.headers.get('x-telegram-bot-api-secret-token')
  if (!secret) return new Response('forbidden', { status: 403 })
  return fetch(`${env.VITE_SUPABASE_URL}/functions/v1/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
    body: await request.text(),
  })
}
