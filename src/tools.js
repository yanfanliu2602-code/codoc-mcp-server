// CoMCP Core 6 工具实现（基于 CoMCP-Protocol-Proposal v0.1）
import { nanoid } from 'nanoid';
import { supa } from './lib/supabase.js';
import { verifyToken, requireCapability } from './lib/auth.js';
import { injectWidget, deployToSurge } from './lib/surge.js';

// ============ tool 1: create_document ============
// AI 推 HTML → 自动注入评论 widget → surge 部署 → 返回分享 URL
export const createDocument = {
  name: 'comcp_create_document',
  description: 'Create a new CoDoc document from HTML. Auto-injects the comments widget, deploys to surge, returns a shareable URL. Use this when the user asks you to publish/share an HTML report.',
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Document title (also goes into <title> if HTML has none)' },
      html: { type: 'string', description: 'Full HTML content of the document. Should include <html>/<body> tags.' }
    },
    required: ['title', 'html']
  },
  async handler({ title, html }) {
    const token = await verifyToken();
    requireCapability(token, 'execute');

    // 1. 生成 doc id（短 nanoid）
    const slug = nanoid(8).toLowerCase().replace(/[_-]/g, 'a');
    const docId = slug;
    const domain = `cdc-${slug}.surge.sh`;

    // 2. 注入 widget
    const finalHtml = injectWidget(html, docId);

    // 3. 部署 surge
    const { url } = await deployToSurge(finalHtml, domain);

    // 4. 写 documents 表
    const { data: doc, error: docErr } = await supa.from('documents').insert({
      id: docId,
      owner_token_id: token.id,
      title,
      surge_domain: domain
    }).select().single();
    if (docErr) throw new Error('DB insert failed: ' + docErr.message);

    // 5. 写第一个 version
    const { data: ver, error: verErr } = await supa.from('versions').insert({
      document_id: docId,
      version_no: 1,
      html: finalHtml,
      change_summary: 'Initial creation',
      actor_token_id: token.id
    }).select().single();
    if (verErr) throw new Error('Version insert failed: ' + verErr.message);

    // 6. 更新 documents.current_version_id
    await supa.from('documents').update({ current_version_id: ver.id }).eq('id', docId);

    return {
      document_id: docId,
      url,
      surge_domain: domain,
      version_no: 1,
      message: `✅ Document created. Share this URL with reviewers: ${url}\n他们可以划词评论，达成共识后你让 AI 执行 adopted changes。`
    };
  }
};

// ============ tool 2: get_document_context ============
// AI 拉一份文档的完整上下文：HTML、所有 threads（特别是 adopted 待执行的）、版本历史
export const getDocumentContext = {
  name: 'comcp_get_document_context',
  description: 'Retrieve a document with full context: current HTML, all threads (especially adopted threads awaiting execution), version history. This is the primary entry point for an AI to start working on a document.',
  inputSchema: {
    type: 'object',
    properties: {
      document_id: { type: 'string' },
      include: {
        type: 'array',
        items: { enum: ['content', 'comments', 'threads', 'versions', 'pending_adoptions'] },
        default: ['content', 'pending_adoptions']
      }
    },
    required: ['document_id']
  },
  async handler({ document_id, include = ['content', 'pending_adoptions'] }) {
    const token = await verifyToken();
    requireCapability(token, 'read');

    const { data: doc, error } = await supa.from('documents').select('*').eq('id', document_id).maybeSingle();
    if (error) throw new Error('DB error: ' + error.message);
    if (!doc) throw new Error('document_not_found: ' + document_id);

    const result = { document: doc };

    if (include.includes('content')) {
      const { data: ver } = await supa.from('versions').select('html, version_no, change_summary, created_at').eq('id', doc.current_version_id).maybeSingle();
      result.content = ver;
    }

    if (include.includes('pending_adoptions') || include.includes('threads') || include.includes('comments')) {
      const { data: all } = await supa.from('comments').select('*').eq('page_id', document_id).order('created_at', { ascending: true });
      const comments = all || [];
      const heads = comments.filter(c => !c.parent_id);
      if (include.includes('pending_adoptions')) {
        result.pending_adoptions = heads.filter(c => c.thread_state === 'adopted').map(c => ({
          thread_id: c.id, quote: c.quote, block_id: c.block_id, conclusion: c.conclusion, author: c.author
        }));
      }
      if (include.includes('threads')) {
        result.threads = heads.map(h => ({
          ...h,
          replies: comments.filter(r => r.parent_id === h.id)
        }));
      }
      if (include.includes('comments')) result.comments = comments;
    }

    if (include.includes('versions')) {
      const { data: vers } = await supa.from('versions').select('id, version_no, change_summary, based_on_thread_ids, created_at').eq('document_id', document_id).order('version_no', { ascending: false });
      result.versions = vers || [];
    }

    return result;
  }
};

// ============ tool 3: list_threads ============
export const listThreads = {
  name: 'comcp_list_threads',
  description: 'List discussion threads on a document, filtered by state.',
  inputSchema: {
    type: 'object',
    properties: {
      document_id: { type: 'string' },
      state: { enum: ['open', 'adopted', 'rejected', 'archived', 'all'], default: 'open' }
    },
    required: ['document_id']
  },
  async handler({ document_id, state = 'open' }) {
    await verifyToken();
    let q = supa.from('comments').select('*').eq('page_id', document_id).is('parent_id', null).order('created_at', { ascending: false });
    if (state !== 'all') q = q.eq('thread_state', state);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return { threads: data || [], count: data?.length || 0 };
  }
};

// ============ tool 4: get_thread ============
export const getThread = {
  name: 'comcp_get_thread',
  description: 'Get a single thread with all its replies and adoption conclusion.',
  inputSchema: {
    type: 'object',
    properties: { thread_id: { type: 'integer' } },
    required: ['thread_id']
  },
  async handler({ thread_id }) {
    await verifyToken();
    const { data: head, error } = await supa.from('comments').select('*').eq('id', thread_id).maybeSingle();
    if (error || !head) throw new Error('thread_not_found: ' + thread_id);
    const { data: replies } = await supa.from('comments').select('*').eq('parent_id', thread_id).order('created_at', { ascending: true });
    return { ...head, replies: replies || [] };
  }
};

// ============ tool 5: add_comment ============
// AI 主动留评论（必须 author_type='ai_agent', operation_mode='proactive_suggestion'）
export const addComment = {
  name: 'comcp_add_comment',
  description: 'Add a comment to a document. Use this to proactively suggest improvements (e.g. flag stale data, propose rephrasing). The comment will be visually marked as AI-authored.',
  inputSchema: {
    type: 'object',
    properties: {
      document_id: { type: 'string' },
      block_id: { type: 'string', description: 'Optional block id within the document' },
      parent_comment_id: { type: 'integer', description: 'If replying to an existing thread' },
      content: { type: 'string' },
      operation_mode: { enum: ['proactive_suggestion', 'scheduled_job'], default: 'proactive_suggestion' },
      suggestion_metadata: {
        type: 'object',
        description: 'Optional structured suggestion',
        properties: {
          suggested_action: { enum: ['update_data', 'fix_link', 'rephrase', 'add_citation', 'other'] },
          suggested_payload: { type: 'object' }
        }
      }
    },
    required: ['document_id', 'content']
  },
  async handler({ document_id, block_id, parent_comment_id, content, operation_mode = 'proactive_suggestion', suggestion_metadata }) {
    const token = await verifyToken();
    requireCapability(token, 'suggest');

    const aiName = `🤖 AI (${token.owner_email.split('@')[0]})`;
    const { data, error } = await supa.from('comments').insert({
      page_id: document_id,
      block_id: block_id || null,
      parent_id: parent_comment_id || null,
      author: aiName,
      author_type: 'ai_agent',
      thread_state: 'open',
      body: content,
      suggestion_metadata: suggestion_metadata || null,
      actor_token_id: token.id
    }).select().single();
    if (error) throw new Error('Insert failed: ' + error.message);

    return { comment: data, message: `AI comment posted (id ${data.id})` };
  }
};

// ============ tool 6: execute_adopted_changes ============（核心）
// AI 拉 adopted threads → 按 conclusion 修改 HTML → 写新版本 → 重新部署 surge
export const executeAdoptedChanges = {
  name: 'comcp_execute_adopted_changes',
  description: 'Apply changes to a document based on one or more adopted threads. This is the primary AI execution path: read pending_adoptions from get_document_context, then call this tool with the new full HTML. The server verifies thread states, creates a new version, archives the threads, and re-deploys to the original URL. Supports dry_run for preview.',
  inputSchema: {
    type: 'object',
    properties: {
      document_id: { type: 'string' },
      based_on_thread_ids: { type: 'array', items: { type: 'integer' }, minItems: 1, description: 'IDs of adopted threads this execution implements' },
      new_html: { type: 'string', description: 'Full new HTML content after applying the changes' },
      change_summary: { type: 'string', description: 'Human-readable description of what changed in this version' },
      dry_run: { type: 'boolean', default: false }
    },
    required: ['document_id', 'based_on_thread_ids', 'new_html', 'change_summary']
  },
  async handler({ document_id, based_on_thread_ids, new_html, change_summary, dry_run = false }) {
    const token = await verifyToken();
    requireCapability(token, 'execute');

    // 1. 取文档 + 当前版本
    const { data: doc } = await supa.from('documents').select('*').eq('id', document_id).maybeSingle();
    if (!doc) throw new Error('document_not_found: ' + document_id);

    // 2. 校验 threads 都是 adopted（CoMCP §4.3）
    const { data: threads } = await supa.from('comments').select('id, thread_state, conclusion').in('id', based_on_thread_ids);
    const notAdopted = (threads || []).filter(t => t.thread_state !== 'adopted');
    if (notAdopted.length > 0) {
      throw new Error(`thread_not_adopted: threads ${notAdopted.map(t => `${t.id}(${t.thread_state})`).join(', ')} are not in adopted state. Only adopted threads can be executed.`);
    }

    // 3. 取最高版本号 + 1
    const { data: lastVer } = await supa.from('versions').select('version_no').eq('document_id', document_id).order('version_no', { ascending: false }).limit(1).maybeSingle();
    const nextVer = (lastVer?.version_no || 0) + 1;

    // 4. 注入 widget（每次新版本都要重新注入）
    const finalHtml = injectWidget(new_html, document_id);

    // 5. dry_run：只返回 preview 不实际写
    if (dry_run) {
      return {
        dry_run: true,
        would_create_version: nextVer,
        would_archive_threads: based_on_thread_ids,
        would_deploy_to: 'https://' + doc.surge_domain,
        html_preview_size: finalHtml.length
      };
    }

    // 6. 写新版本
    const { data: newVer, error: verErr } = await supa.from('versions').insert({
      document_id,
      version_no: nextVer,
      html: finalHtml,
      change_summary,
      based_on_thread_ids,
      actor_token_id: token.id
    }).select().single();
    if (verErr) throw new Error('Version insert failed: ' + verErr.message);

    // 7. 更新 documents 指向新版本
    await supa.from('documents').update({ current_version_id: newVer.id, updated_at: new Date().toISOString() }).eq('id', document_id);

    // 8. 把对应 threads 标 archived
    await supa.from('comments').update({ thread_state: 'archived' }).in('id', based_on_thread_ids);

    // 9. 重新部署 surge
    await deployToSurge(finalHtml, doc.surge_domain);

    return {
      version_no: nextVer,
      archived_threads: based_on_thread_ids,
      url: 'https://' + doc.surge_domain,
      message: `✅ v${nextVer} published. ${based_on_thread_ids.length} thread(s) archived. Reviewers can refresh ${doc.surge_domain} to see the new version.`
    };
  }
};

export const ALL_TOOLS = [
  createDocument,
  getDocumentContext,
  listThreads,
  getThread,
  addComment,
  executeAdoptedChanges
];
