// 마감 알림 보내기. DB의 push_tick()이 보낼 것이 있을 때만 부른다(docs/push-setup.sql).
// 로그인 토큰 대신 Vault에 둔 비밀 값(x-push-secret)으로 확인하므로 verify_jwt는 끈다.
import { createVapid, send } from './webpush.js';

const URL_BASE = Deno.env.get('SUPABASE_URL')!;

function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default ?? '';
}

async function rpc(name: string, args: Record<string, unknown> = {}) {
  const key = serviceKey();
  const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  if (!key.startsWith('sb_')) headers.Authorization = 'Bearer ' + key;
  const response = await fetch(`${URL_BASE}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) });
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

Deno.serve(async (req: Request) => {
  try {
    const allowed = await rpc('push_check_secret', { p_secret: req.headers.get('x-push-secret') ?? '' });
    if (allowed !== true) return new Response('forbidden', { status: 403 });

    let vapid = await rpc('push_get_vapid');
    if (!vapid) vapid = await rpc('push_init_vapid', { p_vapid: await createVapid() }); // 처음 한 번

    const rows = (await rpc('push_claim')) ?? [];
    const results = await Promise.all(
      rows.map(async (row: { id: number }) => ({ id: row.id, result: await send(row, vapid, URL_BASE) })),
    );
    if (results.length) await rpc('push_done', { p_results: results });
    return Response.json({ count: results.length });
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'unknown');
    return new Response('error', { status: 500 });
  }
});
