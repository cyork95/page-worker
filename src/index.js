import { SYSTEM_PROMPT } from './prompt.js';

const MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
const ALLOWED_ORIGINS = ['https://yorkdevelops.com', 'https://www.yorkdevelops.com'];
const MAX_MESSAGES = 21;
const MAX_CONTENT_CHARS = 1000;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_TOKENS = 300;
const THROTTLE_LIMIT = 30;
const THROTTLE_WINDOW_MS = 60 * 60 * 1000;

// Best-effort per-isolate throttle only: this Map lives inside one isolate,
// so it does not coordinate across Workers. The hard backstop is the
// Workers AI free daily allowance.
const hits = new Map();

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(origin, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
  });
}

function prune(ip, now) {
  const times = hits.get(ip) || [];
  const fresh = times.filter((t) => now - t < THROTTLE_WINDOW_MS);
  if (fresh.length) hits.set(ip, fresh);
  else hits.delete(ip);
  return fresh;
}

function validRole(role) {
  return role === 'user' || role === 'assistant';
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';

    if (!ALLOWED_ORIGINS.includes(origin)) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method !== 'POST') {
      return jsonResponse(origin, 405, { error: 'Method not allowed' });
    }

    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
      return jsonResponse(origin, 413, { error: 'Body too large' });
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return jsonResponse(origin, 400, { error: 'Invalid JSON' });
    }

    if (!data || !Array.isArray(data.messages) || data.messages.length === 0) {
      return jsonResponse(origin, 400, { error: 'messages must be a non-empty array' });
    }
    if (data.messages.length > MAX_MESSAGES) {
      return jsonResponse(origin, 400, { error: 'Too many messages' });
    }
    for (const m of data.messages) {
      if (!m || !validRole(m.role) || typeof m.content !== 'string') {
        return jsonResponse(origin, 400, { error: 'Invalid message format' });
      }
      if (m.content.length > MAX_CONTENT_CHARS) {
        return jsonResponse(origin, 400, { error: 'Message too long' });
      }
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const now = Date.now();
    const recent = prune(ip, now);
    if (recent.length >= THROTTLE_LIMIT) {
      return jsonResponse(origin, 429, { error: 'Too many requests' });
    }
    recent.push(now);
    hits.set(ip, recent);

    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...data.messages.map((m) => ({ role: m.role, content: m.content })),
    ];

    let result;
    try {
      result = await env.AI.run(MODEL, { messages, max_tokens: MAX_TOKENS });
    } catch (err) {
      console.error('Page AI.run failed:', err);
      return jsonResponse(origin, 502, { error: 'Upstream model error' });
    }

    let reply = '';
    if (result && typeof result.response === 'string' && result.response) {
      reply = result.response;
    } else if (
      result &&
      Array.isArray(result.choices) &&
      result.choices[0] &&
      result.choices[0].message &&
      typeof result.choices[0].message.content === 'string' &&
      result.choices[0].message.content
    ) {
      reply = result.choices[0].message.content;
    }
    if (!reply) {
      console.error('Page unrecognized AI result shape:', result && typeof result === 'object' ? Object.keys(result) : typeof result);
      return jsonResponse(origin, 502, { error: 'Upstream model error' });
    }
    return jsonResponse(origin, 200, { reply });
  },
};
