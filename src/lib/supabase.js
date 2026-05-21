// Supabase service-role 客户端
// 用 service_role key 绕过 RLS，操作所有 CoDoc 表
import { createClient } from '@supabase/supabase-js';

const url = process.env.CODOC_SUPABASE_URL;
const key = process.env.CODOC_SUPABASE_SERVICE_KEY;

if (!url || !key) {
  console.error('[codoc-mcp] missing env: CODOC_SUPABASE_URL / CODOC_SUPABASE_SERVICE_KEY');
  process.exit(1);
}

export const supa = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false }
});
