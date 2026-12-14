import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderCommentsList } from '../static/js/rfc-comments.js';

function createMockDocument() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.children = [];
      this.className = '';
      this.style = {};
      this.attributes = {};
      this._textContent = '';
    }

    get textContent() {
      if (this.children.length === 0) {
        return this._textContent;
      }
      return this._textContent + this.children.map((c) => c.textContent).join('');
    }

    set textContent(value) {
      this._textContent = String(value ?? '');
      this.children = [];
    }

    set innerHTML(_value) {
      throw new Error('innerHTML must never be used when rendering comments');
    }

    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }

    appendChild(child) {
      this.children.push(child);
      return child;
    }
  }

  return {
    createElement(tagName) {
      return new MockElement(tagName);
    },
  };
}

function collectTags(node, tags = []) {
  tags.push(node.tagName);
  for (const child of node.children || []) {
    collectTags(child, tags);
  }
  return tags;
}

test('renderCommentsList escapes HTML/XSS payloads via textContent without innerHTML', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');

  const xssAuthor = '<script>alert("xss-author")</script>';
  const xssOrg = '<img src=x onerror=alert("xss-org")>';
  const xssBody = '<script>alert("xss-body")</script><b onmouseover="alert(1)">Hello</b>';

  renderCommentsList(
    container,
    [
      {
        id: 1,
        author_name: xssAuthor,
        author_org: xssOrg,
        body: xssBody,
        created_at: '2026-12-14 12:00:00',
      },
    ],
    doc
  );

  const tags = collectTags(container);
  assert.equal(tags.includes('SCRIPT'), false);
  assert.equal(tags.includes('IMG'), false);
  assert.equal(tags.includes('B'), false);

  const renderedText = container.textContent;
  assert.ok(renderedText.includes(xssAuthor));
  assert.ok(renderedText.includes(xssOrg));
  assert.ok(renderedText.includes(xssBody));
});

test('renderCommentsList renders empty state when no comments are approved', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');

  renderCommentsList(container, [], doc);

  assert.equal(container.children.length, 1);
  assert.match(container.textContent, /no comments yet/i);
});

test('renderCommentsList omits organisation badge when author_org is empty', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');

  renderCommentsList(
    container,
    [
      {
        id: 2,
        author_name: 'Alice',
        author_org: '',
        body: 'Looks good to me.',
        created_at: '2026-12-14 13:00:00',
      },
    ],
    doc
  );

  assert.equal(container.children.length, 1);
  assert.ok(container.textContent.includes('Alice'));
  assert.ok(container.textContent.includes('Looks good to me.'));
});

test('static/_headers allows Turnstile in script-src and frame-src without unsafe-inline in script-src', () => {
  const headersPath = path.resolve(process.cwd(), 'static/_headers');
  const headersContent = fs.readFileSync(headersPath, 'utf8');
  const cspLine = headersContent
    .split(/\r?\n/)
    .find((line) => line.trim().startsWith('Content-Security-Policy:'));

  assert.ok(cspLine, 'Expected Content-Security-Policy header in static/_headers');

  const scriptSrc = cspLine.match(/script-src\s+([^;]+)/)?.[1] || '';
  const frameSrc = cspLine.match(/frame-src\s+([^;]+)/)?.[1] || '';

  assert.ok(scriptSrc.includes('https://challenges.cloudflare.com'));
  assert.equal(scriptSrc.includes("'unsafe-inline'"), false);
  assert.ok(frameSrc.includes('https://challenges.cloudflare.com'));
});
