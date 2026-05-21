# codoc-mcp-server

> Reference implementation of [**CoMCP**](https://github.com/yanfanliu2602-code/comcp) (Collaboration MCP Protocol).
>
> A Model Context Protocol server that lets any MCP client (Claude Desktop, Cursor, Cline, etc.) **publish HTML documents**, collect inline reviewer comments, and apply changes based on adopted discussions — all through six standardized tools.

[![License](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![Protocol](https://img.shields.io/badge/protocol-CoMCP%20v0.1-green)](https://github.com/yanfanliu2602-code/comcp)
[![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)](https://nodejs.org)

---

## Demo

🎬 **[Live end-to-end demo](https://cdc-baba3vs7.surge.sh)** — the world's first document published-and-iterated entirely through CoMCP. Open it, highlight any text, comment, adopt your own thread, then ask Claude to execute → see a new version auto-published.

---

## What it does

Six MCP tools (all `comcp_*` prefixed, per protocol):

| Tool | Purpose |
|------|---------|
| `comcp_create_document` | Take HTML → auto-inject [comments widget](https://github.com/yanfanliu2602-code/codoc-widget) → deploy to a public URL → return the link |
| `comcp_get_document_context` | Fetch a document + all pending adoptions (the agent's primary entry point) |
| `comcp_list_threads` / `get_thread` | Browse discussion threads |
| `comcp_add_comment` | AI posts a comment (visually marked as `ai_agent`) |
| `comcp_execute_adopted_changes` | Apply changes based on adopted threads → new version → re-publish |

Backed by [Supabase](https://supabase.com) (free tier) for storage and [surge.sh](https://surge.sh) for HTML hosting.

---

## Setup (15 min, one-time)

### 1. Clone & install

```bash
git clone https://github.com/yanfanliu2602-code/codoc-mcp-server.git
cd codoc-mcp-server
npm install
```

### 2. Provision a Supabase project

1. Create a free project at [supabase.com](https://supabase.com)
2. Open SQL Editor and run [`schema.sql`](./schema.sql) to create the 4 tables (`documents`, `versions`, `comments`, `api_tokens`) + RLS policies + the `apply_token` RPC function
3. Grab your **Project URL** and **Publishable key** (Settings → API)
4. Grab your **Service role key** (Settings → API → Secret keys) — this is needed server-side; never expose it to a browser

### 3. Configure environment

Copy `.env.example` to `.env.local` and fill in:

```bash
CODOC_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
CODOC_SUPABASE_SERVICE_KEY=sb_secret_...   # server-only, NEVER in browser
CODOC_PUBLISHABLE_KEY=sb_publishable_...   # safe to expose (injected into published HTML)
CODOC_WIDGET_URL=https://codoc-widget.surge.sh/comments-widget.js
```

### 4. Login to surge

The server uses `npx surge` to deploy generated HTML. One-time:

```bash
npx surge login
```

### 5. Generate your first API token

Either:
- **Easy mode**: visit your hosted token apply page (you'll deploy `codoc-apply/` later), or
- **Quick mode**: insert directly into the DB via SQL Editor:
  ```sql
  insert into api_tokens (token_hash, token_prefix, owner_email, capabilities)
  values (encode(sha256('YOUR_CHOSEN_TOKEN'::bytea), 'hex'), 'cdc_dev_', 'you@example.com',
          array['read','execute','suggest']);
  ```

### 6. Configure your MCP client

#### Claude Desktop

Edit `claude_desktop_config.json` (Mac: `~/Library/Application Support/Claude/`, Windows: `%APPDATA%\Claude\`):

```json
{
  "mcpServers": {
    "codoc": {
      "command": "node",
      "args": ["/absolute/path/to/codoc-mcp-server/src/index.js"],
      "env": { "CODOC_TOKEN": "YOUR_TOKEN_HERE" }
    }
  }
}
```

Restart Claude Desktop. Then say:

> "Use codoc to publish this HTML as a shareable document: `<html>...</html>` titled 'My Report'"

You should get back a public URL with the comments widget already attached.

#### Cursor / Cline / Continue

Similar — pass `command: node`, `args: [path/to/src/index.js]`, `env: { CODOC_TOKEN: ... }`.

---

## End-to-end workflow

```
1. Author asks AI to publish a draft
   → AI calls comcp_create_document
   → Public URL with comments widget returned

2. Author shares URL with reviewers
   → Reviewers highlight text + leave comments (no signup)
   → Discussion happens in threads

3. Author marks a thread as "adopted" with a conclusion
   → e.g. "Update Q3 figures to 2025 data"

4. Author asks AI: "Execute adopted changes for doc XYZ"
   → AI calls comcp_get_document_context → reads pending_adoptions
   → AI generates new HTML applying the conclusions
   → AI calls comcp_execute_adopted_changes
   → Server verifies thread state, writes v2, archives threads, re-deploys

5. Reviewers refresh URL → see v2
6. Loop
```

---

## Architecture

```
┌──────────────────┐
│  MCP Client      │  Claude Desktop / Cursor / Cline / your own
│  (any LLM)       │
└────────┬─────────┘
         │ stdio + JSON-RPC (MCP)
         ▼
┌──────────────────┐      ┌──────────────┐
│ codoc-mcp-server │─────▶│  Supabase    │  documents/versions/comments/api_tokens
│ (this repo)      │      │  (Postgres)  │
└────────┬─────────┘      └──────────────┘
         │ spawn npx surge
         ▼
┌──────────────────┐
│ surge.sh         │  https://cdc-<slug>.surge.sh
│ (static HTML)    │  ← reviewers visit + comment via widget
└──────────────────┘
```

---

## Files

```
src/
├── index.js          # MCP server (stdio transport, tool registration)
├── config.js         # loads .env.local
├── tools.js          # all 6 CoMCP tool handlers
└── lib/
    ├── supabase.js   # service-role client
    ├── auth.js       # token hash verify + capabilities check
    └── surge.js      # programmatic surge deploy + widget injection
schema.sql            # DB tables + RLS + apply_token RPC
.env.example          # config template
scripts/test-create.js # smoke test (MCP client mock)
```

---

## Status

- ✅ All 6 tools implemented and end-to-end tested with Claude Desktop
- ✅ Token auth + granular capabilities (read / execute / suggest / scheduled_job / cross_doc)
- ✅ Versioning + dry-run preview
- ⚠️ Tested with: Claude Desktop only (community help wanted: Cursor, Cline, Continue confirmations)
- 🚧 Roadmap: Web Dashboard (managing docs/tokens via browser), scheduled inspection jobs, derived documents (translations/summaries)

See the [reference protocol spec](https://github.com/yanfanliu2602-code/comcp) for the full vision.

---

## Contributing

Issues + PRs welcome. Especially valuable:

- Confirmations that other MCP clients work (Cursor, Cline, Continue, etc.)
- Edge cases in the schema or tool handlers
- Alternative backends (e.g. self-hosted Postgres, SQLite, D1)
- Multi-tenant hardening

---

## License

[MIT](./LICENSE)

*Built by 无缺 · 2026 · Part of the [CoDoc project](https://github.com/yanfanliu2602-code/comcp)*
