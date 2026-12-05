/**
 * Cloudflare Pages Function: Secure Telegram Alert Dispatcher
 * Endpoint: POST /api/telegram
 * Uses Cloudflare Pages encrypted environment variables:
 *   - context.env.TELEGRAM_BOT_TOKEN
 *   - context.env.TELEGRAM_CHAT_ID
 * Falls back to request body token/chatId only if user explicitly configured custom keys in Settings.
 */
export async function onRequestPost(context) {
  let body = {};
  try {
    body = await context.request.json();
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, description: 'Invalid JSON request body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }
    });
  }

  const token = (context.env?.TELEGRAM_BOT_TOKEN || body.token || '').trim();
  const chatId = (context.env?.TELEGRAM_CHAT_ID || body.chatId || '').trim();
  const message = (body.message || '').trim();

  if (!token || !chatId) {
    return new Response(JSON.stringify({
      ok: false,
      code: 'MISSING_TELEGRAM_CONFIG',
      description: 'Telegram Bot Token or Chat ID is not configured in Cloudflare Environment Variables or App Settings.'
    }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }
    });
  }

  if (!message) {
    return new Response(JSON.stringify({ ok: false, description: 'Message text is required.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }
    });
  }

  try {
    const tgRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: 'HTML',
        disable_notification: false
      })
    });

    const data = await tgRes.json();
    return new Response(JSON.stringify(data), {
      status: tgRes.ok ? 200 : tgRes.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store'
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, description: err.message || 'Upstream Telegram error' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }
    });
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    }
  });
}
