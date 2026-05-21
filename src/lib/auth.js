// Token 鉴权：从环境变量拿用户传的 token，从 DB 验证 hash + 拉 capabilities
import { createHash } from 'crypto';
import { supa } from './supabase.js';

function sha256(s){ return createHash('sha256').update(s).digest('hex'); }

let cachedToken = null;
let cachedAt = 0;

export async function verifyToken() {
  const raw = process.env.CODOC_TOKEN;
  if (!raw) {
    throw new Error('CODOC_TOKEN env not set. Configure in your MCP client (Claude Desktop, Cursor 等).');
  }
  // 5 分钟缓存，避免每次工具调用都查 DB
  if (cachedToken && Date.now() - cachedAt < 300_000) return cachedToken;

  const hash = sha256(raw);
  const { data, error } = await supa
    .from('api_tokens')
    .select('id, owner_email, capabilities, revoked_at')
    .eq('token_hash', hash)
    .is('revoked_at', null)
    .maybeSingle();

  if (error) throw new Error('Token lookup failed: ' + error.message);
  if (!data) throw new Error('Token invalid or revoked. Re-apply at codoc-apply.surge.sh');

  // 更新 last_used_at
  await supa.from('api_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', data.id);

  cachedToken = data;
  cachedAt = Date.now();
  return data;
}

export function requireCapability(token, cap) {
  if (!token.capabilities?.includes(cap)) {
    throw new Error(`Permission denied: this token lacks '${cap}' capability. Current: [${token.capabilities?.join(', ') || ''}]`);
  }
}
