// CalcuBite AI proxy — Arena edition (launch/arena-ai).
// The app still calls this endpoint as before and still gets a Gemini
// generateContent-shaped reply back, so the frontend needs no changes.
// What changed is the upstream: Arena (api.arena.ai, OpenAI-compatible),
// because the Gemini key on Vercel started returning 403 on 2026-12-01
// and photo analysis was dead in production (503 on every snap).
//
// - Client sends JSON.stringify({ body }) with Gemini-format contents
//   (see script.js toGeminiRequest); unwrap req.body.body first, accept a
//   bare body too. The proxy translates that request into OpenAI chat
//   format, calls Arena, and translates the reply back into Gemini shape.
// - generationConfig is rebuilt server-side: response_format json_object
//   forced, max_tokens clamped 1024..8192, temperature clamped 0..1
//   (default 0.3). Unknown keys stripped.
// - API key is sent as Authorization: Bearer ARENA_API_KEY, set in the
//   Vercel project env vars (Production). Never in this repo or the
//   browser bundle. Without it the endpoint answers 503.
// - Model chain (picked 2026-12-01): gpt-6-luna first (Sugam's choice),
//   gemini-3.8-flash second, gemini-4-hydrogen third. gpt-6-luna is an
//   OpenAI model on Arena; it rejects the temperature parameter, so the
//   proxy omits it for that model only (NO_TEMPERATURE_MODELS below) and
//   still sends it to the Gemini models. All three verified live through
//   Arena with a real samosa photo: gpt-6-luna replied about 900 kcal,
//   3.8-flash 620 kcal, 4-hydrogen 750-900 kcal for all 6 pieces, all
//   valid JSON in the app's shape. gemini-3.8-flash is the cheapest
//   Gemini on Arena ($0.75 in / $3.75 out per 1M Google list).
//   The old direct-Gemini chain is gone with the dead key; its last model
//   gemini-2.5-flash-lite 404s on generateContent and is not used.
// - Body cap 4,000,000 bytes (under Vercel's ~4.5 MB platform limit).
// - Best-effort per-IP bucket (30 req / 10 min). Serverless instances
//   are ephemeral: this is a backstop, not durable abuse protection.
//   Durable limiting needs Vercel KV / Upstash — not faked here.
// - finishReason MAX_TOKENS / SAFETY and empty replies return 502
//   instead of passing an unparseable reply to the client.
// NOT applied: any Origin / proxy-secret gate — it would reject no-Origin
// callers and adds a second secret to manage, with no proven benefit for
// a public free app. Revisit only if the proxy is abused.
// Provider credentials stay on the server; ARENA_API_KEY is env-only.
const ARENA_URL = 'https://api.arena.ai/v1/chat/completions';
const ARENA_MODELS = ['gpt-6-luna', 'gemini-3.8-flash', 'gemini-4-hydrogen'];
// gpt-6-luna rejects the temperature parameter outright (400), so the
// proxy leaves it out for that model. The Gemini models accept it.
const NO_TEMPERATURE_MODELS = new Set(['gpt-6-luna']);
const DEADLINE_MS = 42000;
const ATTEMPT_MS = 18000;
const MAX_BODY_BYTES = 4000000;
const MAX_PARTS = 30;
const MAX_IMAGE_B64 = 3500000;
const MAX_TEXT_CHARS = 20000;
const MAX_OUTPUT_TOKENS = 8192;
const MIN_OUTPUT_TOKENS = 1024;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 30;
const buckets = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const b = buckets.get(ip);
  if (!b || now > b.resetAt) { buckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS }); return false; }
  b.count += 1;
  return b.count > RATE_MAX;
}
function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd) return fwd.split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const isB64 = (s) => typeof s === 'string' && /^[A-Za-z0-9+/=_-]+$/.test(s);
function sanitizeBody(raw) {
  let body = raw && raw.body !== undefined ? raw.body : raw;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return { error: 'Invalid analysis request.' }; }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Invalid analysis request.' };
  if (JSON.stringify(body).length > MAX_BODY_BYTES) return { error: 'Request too large. Try a smaller image.' };
  const contents = body.contents;
  if (!Array.isArray(contents) || !contents.length || contents.length > MAX_PARTS) return { error: 'Invalid analysis request.' };
  for (const content of contents) {
    if (!content || typeof content !== 'object') return { error: 'Invalid analysis request.' };
    if (content.role !== 'user' && content.role !== 'model') return { error: 'Invalid analysis request.' };
    if (!Array.isArray(content.parts) || !content.parts.length || content.parts.length > MAX_PARTS) return { error: 'Invalid analysis request.' };
    for (const part of content.parts) {
      if (!part || typeof part !== 'object') return { error: 'Invalid analysis request.' };
      if (typeof part.text === 'string') {
        if (part.text.length > MAX_TEXT_CHARS) return { error: 'Invalid analysis request.' };
      } else if (part.inline_data && typeof part.inline_data === 'object') {
        const mime = part.inline_data.mime_type;
        const data = part.inline_data.data;
        if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)) return { error: 'Only JPG, PNG, WebP or GIF images are supported.' };
        if (!isB64(data) || data.length > MAX_IMAGE_B64) return { error: 'Image too large. Try a smaller photo.' };
      } else {
        return { error: 'Invalid analysis request.' };
      }
    }
  }
  let systemText = '';
  if (body.systemInstruction && Array.isArray(body.systemInstruction.parts)) {
    for (const p of body.systemInstruction.parts) {
      if (p && typeof p.text === 'string') systemText += p.text;
    }
    if (systemText.length > MAX_TEXT_CHARS) return { error: 'Invalid analysis request.' };
  }
  const gc = (body.generationConfig && typeof body.generationConfig === 'object') ? body.generationConfig : {};
  const maxTokens = Number.isFinite(+gc.maxOutputTokens)
    ? clamp(Math.floor(+gc.maxOutputTokens), MIN_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS)
    : MAX_OUTPUT_TOKENS;
  const temperature = Number.isFinite(+gc.temperature)
    ? clamp(+gc.temperature, 0, 1)
    : 0.3;
  const clean = {
    contents,
    generationConfig: { maxOutputTokens: maxTokens, temperature },
  };
  if (systemText) clean.systemInstruction = { parts: [{ text: systemText }] };
  return { body: clean };
}

// Gemini-format request -> OpenAI chat messages. Text parts stay text;
// inline_data image parts become image_url data URLs, which the Gemini
// models on Arena accept (verified live with a real photo).
function toOpenAIMessages(clean) {
  const messages = [];
  if (clean.systemInstruction && Array.isArray(clean.systemInstruction.parts)) {
    const text = clean.systemInstruction.parts
      .filter((p) => p && typeof p.text === 'string')
      .map((p) => p.text).join('');
    if (text) messages.push({ role: 'system', content: text });
  }
  for (const content of clean.contents) {
    const role = content.role === 'model' ? 'assistant' : 'user';
    const parts = [];
    for (const part of content.parts) {
      if (typeof part.text === 'string') {
        parts.push({ type: 'text', text: part.text });
      } else if (part.inline_data) {
        parts.push({
          type: 'image_url',
          image_url: { url: 'data:' + part.inline_data.mime_type + ';base64,' + part.inline_data.data },
        });
      }
    }
    if (parts.length) messages.push({ role, content: parts });
  }
  return messages;
}

// Build one Arena chat-completions request body for a model, honouring
// that model's parameter support (see NO_TEMPERATURE_MODELS).
function buildArenaRequestBody(model, openaiBody) {
  const reqBody = {
    model,
    messages: openaiBody.messages,
    max_tokens: openaiBody.max_tokens,
    response_format: openaiBody.response_format,
  };
  if (!NO_TEMPERATURE_MODELS.has(model)) reqBody.temperature = openaiBody.temperature;
  return reqBody;
}
const FINISH_MAP = { stop: 'STOP', length: 'MAX_TOKENS', content_filter: 'SAFETY' };
// OpenAI chat reply -> Gemini generateContent shape, which is what the
// frontend parses (candidates[0].content.parts[0].text). finish_reason
// maps onto the finishReason values the frontend already handles.
function fromOpenAIReply(openai) {
  const choice = openai && Array.isArray(openai.choices) ? openai.choices[0] : null;
  const text = choice && choice.message && typeof choice.message.content === 'string'
    ? choice.message.content : '';
  return {
    candidates: [{
      content: { parts: [{ text }], role: 'model' },
      finishReason: FINISH_MAP[choice && choice.finish_reason] || 'STOP',
    }],
  };
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }); }
  if (!process.env.ARENA_API_KEY) return res.status(503).json({ error: 'AI is unavailable. Please try food database search instead.' });
  if (rateLimited(clientIp(req))) {
    return res.status(429).json({ error: 'Too many requests from this device. Please wait a few minutes and retry.' });
  }
  const checked = sanitizeBody(req.body);
  if (checked.error) return res.status(400).json({ error: checked.error });
  const body = checked.body;
  const openaiBody = {
    messages: toOpenAIMessages(body),
    temperature: body.generationConfig.temperature,
    max_tokens: body.generationConfig.maxOutputTokens,
    response_format: { type: 'json_object' },
  };
  const deadline = Date.now() + DEADLINE_MS;
  let busy = false;
  for (const model of ARENA_MODELS) {
    const remaining = deadline - Date.now();
    if (remaining < 1000) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(ATTEMPT_MS, remaining));
    try {
      const upstream = await fetch(
        ARENA_URL,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.ARENA_API_KEY },
          body: JSON.stringify(buildArenaRequestBody(model, openaiBody)),
          signal: controller.signal,
        }
      );
      if (upstream.status === 400) continue;
      if (upstream.status === 401 || upstream.status === 403) return res.status(503).json({ error: 'AI is temporarily unavailable. Please try database search.' });
      if (upstream.status === 404) continue;
      if (!upstream.ok) { busy = busy || upstream.status === 429 || upstream.status === 503; continue; }
      const text = await upstream.text();
      let parsed;
      try { parsed = JSON.parse(text); } catch { return res.status(502).json({ error: 'AI could not finish this request. Please retry or use food database search.' }); }
      const geminiShaped = fromOpenAIReply(parsed);
      const cand = geminiShaped.candidates[0];
      const finish = cand && cand.finishReason;
      if (finish === 'MAX_TOKENS') {
        return res.status(502).json({ error: 'The AI answer was cut off. Please retry with a clearer photo or shorter description.' });
      }
      if (finish === 'SAFETY') {
        return res.status(502).json({ error: 'The AI could not assess this image. Please try a different photo.' });
      }
      const parts = cand && cand.content && cand.content.parts;
      const hasText = Array.isArray(parts) && parts.some((p) => typeof p.text === 'string' && p.text.trim());
      if (!hasText) return res.status(502).json({ error: 'AI could not finish this request. Please retry or use food database search.' });
      res.setHeader('Content-Type', 'application/json');
      return res.status(200).send(JSON.stringify(geminiShaped));
    } catch (_) { /* bounded fallback: network error or per-attempt timeout -> next model */ }
    finally { clearTimeout(timer); }
  }
  return res.status(busy ? 429 : 502).json({ error: busy ? 'The AI service is busy. Please retry in a minute.' : 'AI could not finish this request. Please retry or use food database search.' });
}

module.exports = handler;
module.exports.toOpenAIMessages = toOpenAIMessages;
module.exports.fromOpenAIReply = fromOpenAIReply;
module.exports.buildArenaRequestBody = buildArenaRequestBody;
module.exports.ARENA_MODELS = ARENA_MODELS;
