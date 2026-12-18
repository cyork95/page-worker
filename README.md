# Page — site-guide chatbot Worker for yorkdevelops.com

Page is a small site-guide AI for yorkdevelops.com. A chat widget on the site (separate phase)
POSTs the conversation to this Cloudflare Worker; the Worker calls Cloudflare Workers AI
(`@cf/meta/llama-3.1-8b-instruct`) with a site-attendant system prompt plus the visitor's
messages, and returns the model's reply as JSON.

Architecture: one stateless Worker (`src/index.js`). No KV, no Durable Objects, no database.
The model input is the system prompt (`src/prompt.js`) followed by the validated conversation.
The prompt embeds a knowledge draft (`src/knowledge.js`) assembled only from text already
published on yorkdevelops.com. The Worker deploys to the free workers.dev subdomain.

## Deploy

```bash
npx wrangler deploy
```

Authenticated by a `CLOUDFLARE_API_TOKEN` env var (wrangler reads it automatically).
Local preview: `npx wrangler dev` (needs AI binding support in your wrangler version).

## Updating the knowledge file

Edit `src/knowledge.js` — plain prose under the ABOUT / WORK / SKILLS / PROJECTS /
CREATIONS / BLOG / CONTACT headings, sourced only from live site text. The file opens
with a `DRAFT` header: Cody must approve the exact text before any deploy, and the
header must be removed as part of that approval. `src/prompt.js` interpolates the
knowledge into the system prompt automatically, so no other file changes are needed.

## Rails

- CORS: only `https://yorkdevelops.com` and `https://www.yorkdevelops.com`; other origins get 403.
- POST only (405 otherwise), with OPTIONS preflight handled.
- Body caps: JSON, at most 16 KB (413 over), `messages` array of at most 21 entries,
  roles `user`/`assistant` only, each content at most 1000 chars (400 on violation).
- Best-effort per-IP throttle (~30 requests/hour, in-isolate Map only); the hard backstop
  is the Workers AI free daily allowance.
- AI failures return a generic 502 — no stack traces or binding details leak.
