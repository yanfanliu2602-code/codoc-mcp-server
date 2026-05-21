// Supabase Edge Function · apply-token
// 处理 token 申请：验证邮箱、生成 token、hash 存 api_tokens、Resend 发邮件
// 部署：supabase functions deploy apply-token --project-ref ncmujwchximlgpxdunfe
// 或在 Dashboard 直接粘贴部署：https://supabase.com/dashboard/project/ncmujwchximlgpxdunfe/functions

import { createClient } from 'jsr:@supabase/supabase-js@2';

const SUPA_URL = Deno.env.get('SUPABASE_URL')!;
const SUPA_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')!;
const RESEND_FROM = Deno.env.get('RESEND_FROM') || 'onboarding@resend.dev';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

const supa = createClient(SUPA_URL, SUPA_SERVICE_KEY, {
  auth: { persistSession: false }
});

function isEmail(s: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

// 生成 cdc_<32 chars>
function genToken(): string {
  const arr = new Uint8Array(24);
  crypto.getRandomValues(arr);
  const b64 = btoa(String.fromCharCode(...arr))
    .replace(/\+/g, 'A').replace(/\//g, 'B').replace(/=/g, '');
  return 'cdc_' + b64.slice(0, 32);
}

async function sha256Hex(s: string): Promise<string> {
  const data = new TextEncoder().encode(s);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function sendEmail(to: string, token: string) {
  const html = `
<div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;max-width:560px;margin:0 auto;color:#2b3a42;line-height:1.7">
  <h2 style="color:#3f9d7a;margin-bottom:14px">🌱 你的 CoDoc Token</h2>
  <p>感谢申请 CoDoc dogfood。下面是你的专属 Token，<b>只发一次，妥善保存</b>：</p>
  <div style="background:#f4f6f5;border:1px solid #d6e0db;border-radius:8px;padding:14px 18px;font-family:Menlo,monospace;font-size:14px;word-break:break-all;margin:18px 0">${token}</div>
  <h3 style="font-size:15px;color:#2f7d63;margin-top:24px">⚙️ 怎么用</h3>
  <p>把它配到 Claude Desktop / Cursor 等 MCP 客户端的配置文件里，作为环境变量 <code style="background:#f4f6f5;padding:1px 5px;border-radius:3px">CODOC_TOKEN</code>。详细配置见：<a href="https://github.com/codoc/codoc-mcp-server" style="color:#3f9d7a">codoc-mcp-server README</a></p>
  <h3 style="font-size:15px;color:#2f7d63;margin-top:24px">🔒 权限</h3>
  <p>当前 Token 含 <code>read / execute / suggest</code> 三种 capabilities，可读文档/执行采纳/留 AI 建议。如需更高级权限请联系作者。</p>
  <p style="margin-top:30px;font-size:12px;color:#9aa7ac;border-top:1px solid #eef0ef;padding-top:14px">这是个业余孵化项目，dogfood 期间数据可能重置。有问题/建议直接回复这封邮件。</p>
</div>`;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + RESEND_API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: 'CoDoc <' + RESEND_FROM + '>',
      to: [to],
      subject: '🌱 你的 CoDoc Token 已就绪',
      html
    })
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error('Resend send failed: ' + err.slice(0, 300));
  }
  return await res.json();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'method_not_allowed' }), { status: 405, headers: { ...CORS, 'Content-Type': 'application/json' } });

  try {
    const { email, use_case } = await req.json();
    if (!email || !isEmail(email)) {
      return new Response(JSON.stringify({ error: '请填一个有效的邮箱地址' }), { status: 400, headers: { ...CORS, 'Content-Type': 'application/json' } });
    }

    // rate limit: same email last 1h
    const oneHourAgo = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await supa
      .from('api_tokens')
      .select('id', { count: 'exact', head: true })
      .eq('owner_email', email)
      .gte('created_at', oneHourAgo);
    if ((count ?? 0) >= 3) {
      return new Response(JSON.stringify({ error: '同一邮箱 1 小时内已申请过 3 次，请稍后再试' }), { status: 429, headers: { ...CORS, 'Content-Type': 'application/json' } });
    }

    // generate + hash + insert
    const token = genToken();
    const hash = await sha256Hex(token);
    const prefix = token.slice(0, 8);
    const { error: insErr } = await supa.from('api_tokens').insert({
      token_hash: hash,
      token_prefix: prefix,
      owner_email: email,
      capabilities: ['read', 'execute', 'suggest'],
      metadata: { use_case: use_case || null, applied_from: 'codoc-apply' }
    });
    if (insErr) throw new Error('DB insert failed: ' + insErr.message);

    // send email
    await sendEmail(email, token);

    return new Response(JSON.stringify({
      ok: true,
      message: 'Token 已发送到 ' + email + '，请查收（包括垃圾箱）。'
    }), { headers: { ...CORS, 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error('apply-token error:', e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : 'unknown error' }), { status: 500, headers: { ...CORS, 'Content-Type': 'application/json' } });
  }
});
