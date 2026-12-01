const assert = require('node:assert/strict');
const test = require('node:test');
const proxy = require('../api/gemini.js');

// The proxy translates the app's Gemini-format request into OpenAI chat
// format for Arena and the reply back into Gemini shape, so the frontend
// needs no changes. These tests pin that contract without any network.

test('Gemini request with text + photo becomes OpenAI messages', () => {
  const clean = {
    contents: [{
      role: 'user',
      parts: [
        { text: 'What food is this?' },
        { inline_data: { mime_type: 'image/jpeg', data: 'aGVsbG8=' } },
      ],
    }],
    systemInstruction: { parts: [{ text: 'Answer as JSON.' }] },
    generationConfig: { maxOutputTokens: 4096, temperature: 0.3 },
  };
  const messages = proxy.toOpenAIMessages(clean);
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[0].content, 'Answer as JSON.');
  assert.equal(messages[1].role, 'user');
  assert.equal(messages[1].content[0].type, 'text');
  assert.equal(messages[1].content[1].type, 'image_url');
  assert.equal(messages[1].content[1].image_url.url, 'data:image/jpeg;base64,aGVsbG8=');
});

test('OpenAI reply becomes Gemini-shaped candidates with mapped finish', () => {
  const shaped = proxy.fromOpenAIReply({
    choices: [{ finish_reason: 'stop', message: { content: '{"rating":4}' } }],
  });
  assert.equal(shaped.candidates[0].content.parts[0].text, '{"rating":4}');
  assert.equal(shaped.candidates[0].finishReason, 'STOP');
  assert.equal(proxy.fromOpenAIReply({
    choices: [{ finish_reason: 'length', message: { content: 'x' } }],
  }).candidates[0].finishReason, 'MAX_TOKENS');
  assert.equal(proxy.fromOpenAIReply({
    choices: [{ finish_reason: 'content_filter', message: { content: '' } }],
  }).candidates[0].finishReason, 'SAFETY');
});

test('Arena model chain is GPT-6 Luna first, Gemini fallbacks second', () => {
  assert.deepEqual(proxy.ARENA_MODELS, ['gpt-6-luna', 'gemini-3.8-flash', 'gemini-4-hydrogen']);
});

test('GPT-6 Luna requests omit temperature, Gemini requests keep it', () => {
  const openaiBody = {
    messages: [{ role: 'user', content: 'hi' }],
    temperature: 0.3,
    max_tokens: 4096,
    response_format: { type: 'json_object' },
  };
  const luna = proxy.buildArenaRequestBody('gpt-6-luna', openaiBody);
  assert.equal(luna.model, 'gpt-6-luna');
  assert.equal('temperature' in luna, false);
  assert.equal(luna.max_tokens, 4096);
  const flash = proxy.buildArenaRequestBody('gemini-3.8-flash', openaiBody);
  assert.equal(flash.temperature, 0.3);
});
