// MCP client 测试：spawn server + 调 comcp_create_document
// 用法：node scripts/test-create.js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { config } from 'dotenv';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: join(__dirname, '..', '.env.local') });

const TOKEN = process.env.CODOC_TOKEN;
if (!TOKEN) {
  console.error('❌ Set CODOC_TOKEN env var first (e.g. CODOC_TOKEN=cdc_xxx node scripts/test-create.js)');
  process.exit(1);
}
const transport = new StdioClientTransport({
  command: 'node',
  args: [join(__dirname, '..', 'src', 'index.js')],
  env: { ...process.env, CODOC_TOKEN: TOKEN }
});

const client = new Client({ name: 'codoc-test-client', version: '0.1.0' }, { capabilities: {} });

try {
  console.log('[1] connecting to server...');
  await client.connect(transport);
  console.log('    ✅ connected\n');

  console.log('[2] tools/list ...');
  const { tools } = await client.listTools();
  console.log('    tools:', tools.map(t => t.name).join(', '));
  console.log(`    total: ${tools.length}\n`);

  console.log('[3] calling comcp_create_document ...');
  const html = '<html><body style="font-family:sans-serif;max-width:600px;margin:50px auto;padding:20px"><h1 style="color:#3f9d7a">Hello CoDoc 🌱</h1><p>这是世界上第一份通过 CoMCP 协议从 Claude 自动发布的文档。</p><p>右下角应该看到评论按钮——划词试试。</p></body></html>';
  const result = await client.callTool({
    name: 'comcp_create_document',
    arguments: { title: 'CoDoc 端到端首测', html }
  });
  console.log('    response:');
  for (const c of result.content) {
    console.log('   ', c.text);
  }
} catch (e) {
  console.error('❌ ERROR:', e.message);
  console.error(e.stack);
  process.exitCode = 1;
} finally {
  await client.close().catch(() => {});
  process.exit(process.exitCode || 0);
}
