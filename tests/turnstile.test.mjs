import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyTurnstileToken } from '../worker/turnstile.js';

test('verifyTurnstileToken returns false without calling fetch when token is empty or whitespace', async () => {
  let called = false;
  const mockFetch = async () => {
    called = true;
    throw new Error('fetch should not be called');
  };

  assert.equal(await verifyTurnstileToken('', 'secret-key', '203.0.113.1', mockFetch), false);
  assert.equal(await verifyTurnstileToken('   ', 'secret-key', '203.0.113.1', mockFetch), false);
  assert.equal(await verifyTurnstileToken(null, 'secret-key', '203.0.113.1', mockFetch), false);
  assert.equal(called, false);
});

test('verifyTurnstileToken returns false without calling fetch when secretKey is missing', async () => {
  let called = false;
  const mockFetch = async () => {
    called = true;
    throw new Error('fetch should not be called');
  };

  assert.equal(await verifyTurnstileToken('tok_123', '', '203.0.113.1', mockFetch), false);
  assert.equal(called, false);
});

test('verifyTurnstileToken posts form-encoded payload and returns true on success', async () => {
  let capturedUrl;
  let capturedInit;
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedInit = init;
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const result = await verifyTurnstileToken('tok_valid', 'sec_123', '198.51.100.42', mockFetch);
  assert.equal(result, true);
  assert.equal(capturedUrl, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  assert.equal(capturedInit.method, 'POST');
  assert.equal(capturedInit.headers['Content-Type'], 'application/x-www-form-urlencoded');

  const params = new URLSearchParams(capturedInit.body);
  assert.equal(params.get('secret'), 'sec_123');
  assert.equal(params.get('response'), 'tok_valid');
  assert.equal(params.get('remoteip'), '198.51.100.42');
});

test('verifyTurnstileToken omits remoteip when not provided and returns false on failure', async () => {
  let capturedBody;
  const mockFetch = async (_url, init) => {
    capturedBody = init.body;
    return new Response(JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const result = await verifyTurnstileToken('tok_bad', 'sec_123', undefined, mockFetch);
  assert.equal(result, false);

  const params = new URLSearchParams(capturedBody);
  assert.equal(params.has('remoteip'), false);
});

test('verifyTurnstileToken returns false on non-OK HTTP response', async () => {
  const mockFetch = async () => new Response('Service Unavailable', { status: 503 });
  const result = await verifyTurnstileToken('tok_valid', 'sec_123', '198.51.100.42', mockFetch);
  assert.equal(result, false);
});
