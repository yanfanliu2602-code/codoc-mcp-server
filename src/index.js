#!/usr/bin/env node
// CoDoc MCP Server · 入口
// 通过 stdio transport 暴露 CoMCP Core 6 工具给 MCP 客户端（Claude Desktop / Cursor 等）

// ⚠️ 必须最先 import config.js 加载 .env.local，否则 supabase.js 在 import 链中拿不到 env
import './config.js';

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { ALL_TOOLS } from './tools.js';

const server = new Server(
  { name: 'codoc-mcp', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

// list_tools handler
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: ALL_TOOLS.map(t => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema
  }))
}));

// call_tool handler
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  const tool = ALL_TOOLS.find(t => t.name === name);
  if (!tool) {
    return { content: [{ type: 'text', text: `unknown_tool: ${name}` }], isError: true };
  }
  try {
    const result = await tool.handler(args);
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  } catch (e) {
    console.error(`[codoc-mcp] tool ${name} error:`, e.message);
    return {
      content: [{ type: 'text', text: `ERROR ${e.message}` }],
      isError: true
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error('[codoc-mcp] server started, awaiting MCP client...');
