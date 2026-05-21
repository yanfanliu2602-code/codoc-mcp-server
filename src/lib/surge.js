// surge programmatic 部署：把 HTML + widget.js 写到临时目录，调 surge CLI 部署到指定子域名
import { spawn } from 'child_process';
import { writeFile, mkdir, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';

const WIDGET_URL = process.env.CODOC_WIDGET_URL || 'https://codoc-widget.surge.sh/comments-widget.js';
const PUBLISHABLE_KEY = process.env.CODOC_PUBLISHABLE_KEY;
const SUPABASE_URL = process.env.CODOC_SUPABASE_URL;

/**
 * 注入评论 widget 到 HTML
 * 在 </body> 前插入 CMT_CFG + widget script
 */
export function injectWidget(html, docId) {
  const inject = `
<script>
window.CMT_CFG = {
  url: ${JSON.stringify(SUPABASE_URL)},
  anon_key: ${JSON.stringify(PUBLISHABLE_KEY)},
  page_id: ${JSON.stringify(docId)},
  comcp_core: true
};
</script>
<script src="${WIDGET_URL}"></script>
`;
  if (html.includes('</body>')) {
    return html.replace('</body>', inject + '</body>');
  }
  // 没 </body> 兜底：追加到末尾
  return html + inject;
}

/**
 * 部署 HTML 到 surge
 * @param {string} html 已注入 widget 的 HTML
 * @param {string} domain  如 'cdc-abc123.surge.sh'
 * @returns {Promise<{url: string, deployed_at: string}>}
 */
export async function deployToSurge(html, domain) {
  // 1. 临时目录
  const dir = join(tmpdir(), 'codoc-deploy-' + Date.now() + '-' + Math.floor(Math.random()*1000));
  await mkdir(dir, { recursive: true });
  try {
    // 2. 写 index.html
    await writeFile(join(dir, 'index.html'), html, 'utf-8');

    // 3. 调 surge CLI（spawn npx，继承全局登录态）
    await new Promise((resolve, reject) => {
      const proc = spawn('npx', ['--yes', 'surge', dir, domain], {
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: process.platform === 'win32'
      });
      let stdout = '', stderr = '';
      proc.stdout.on('data', d => stdout += d);
      proc.stderr.on('data', d => stderr += d);
      proc.on('close', code => {
        if (code === 0 && /Success/i.test(stdout)) resolve();
        else reject(new Error(`surge deploy failed (exit ${code}): ${stderr || stdout.slice(-500)}`));
      });
      proc.on('error', reject);
    });

    return { url: 'https://' + domain, deployed_at: new Date().toISOString() };
  } finally {
    // 4. 清理临时目录
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
