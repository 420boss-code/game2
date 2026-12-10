// Supabase Edge Function: post one lobby chat message.
// Runs the same slur filter as the game (core/chatfilter.js, copied here by `node tools/sync-function.mjs`),
// so a modified client cannot bypass it. Ordinary swearing is allowed; racial slurs are refused.
// Deploy: supabase functions deploy post-message
import { createClient } from 'npm:@supabase/supabase-js@2';
import { compileFilter, checkMessage } from './chatfilter.js';
import chatConfig from './chat.json' with { type: 'json' };

const filter = compileFilter(chatConfig);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { ok: false, error: 'POST only.' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return reply(401, { ok: false, error: 'Sign in to post.' });

  let body: { name?: unknown; text?: unknown };
  try { body = await req.json(); } catch { return reply(400, { ok: false, error: 'Bad request.' }); }
  const text = String(body.text ?? '').trim();
  const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 24);

  const t = checkMessage(text, filter);
  if (!t.ok) return reply(422, { ok: false, error: t.reason === 'slur' ? 'Not sent: that message contains a racial slur.' : 'Message is empty or too long.' });
  if (name.length < 2 || !checkMessage(name, filter).ok) return reply(422, { ok: false, error: 'That chat name is not allowed.' });

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { messages, perSeconds } = chatConfig.rateLimit;
  const since = new Date(Date.now() - perSeconds * 1000).toISOString();
  const { count } = await admin.from('messages').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', since);
  if ((count ?? 0) >= messages) return reply(429, { ok: false, error: 'Slow down a little: too many messages at once.' });

  const { error } = await admin.from('messages').insert({ user_id: user.id, name, text });
  if (error) return reply(500, { ok: false, error: 'Could not save the message.' });
  return reply(200, { ok: true });
});
