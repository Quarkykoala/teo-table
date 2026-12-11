import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { WallPage, WallPrompt } from '../types.ts';
import { createRootInvites } from './accounts.ts';
import { createApp } from './app.ts';
import { createDatabase } from './db.ts';
import { fakePasskeys, joinWithInvite } from './fakePasskeys.ts';
import { buildDefaultMeta, escapeHtml, injectHtmlMeta, renderPromptPageHtml } from './og.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');

function typedPost(text: string): Record<string, unknown> {
  return { text, anonymous: false, composeMs: 5_000, keystrokes: text.length };
}

async function withServer(
  run: (baseUrl: string, db: ReturnType<typeof createDatabase>) => Promise<void>,
): Promise<void> {
  const db = createDatabase(':memory:');
  const server: Server = createApp({ db, passkeys: fakePasskeys(), authRateLimit: { max: 10_000 } }).listen(
    0,
    '127.0.0.1',
  );
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`, db);
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    db.close();
  }
}

async function postJson(baseUrl: string, pathname: string, body: unknown, cookie: string): Promise<Response> {
  return fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
}

test('GET /api/prompts/:id returns a visible prompt with its answers in wall shape, and 404 for missing/invalid/hidden', async () => {
  await withServer(async (baseUrl, db) => {
    const [code1, code2, code3, code4] = createRootInvites(db, 4, Date.now());
    const alice = (await joinWithInvite(baseUrl, code1, 'Alice')).cookie;
    const bob = (await joinWithInvite(baseUrl, code2, 'Bob')).cookie;
    const cara = (await joinWithInvite(baseUrl, code3, 'Cara')).cookie;
    const dan = (await joinWithInvite(baseUrl, code4, 'Dan')).cookie;

    const createdPrompt = await postJson(
      baseUrl,
      '/api/prompts',
      typedPost('What small thoughtful thing do you still remember?'),
      alice,
    );
    assert.equal(createdPrompt.status, 201);
    const { prompt: created } = (await createdPrompt.json()) as { prompt: WallPrompt };

    const createdAnswer = await postJson(
      baseUrl,
      `/api/prompts/${created.id}/answers`,
      typedPost('A friend dropped off warm soup on my porch.'),
      bob,
    );
    assert.equal(createdAnswer.status, 201);

    const wallRes = await fetch(`${baseUrl}/api/wall`);
    const wall = (await wallRes.json()) as WallPage;
    const fromWall = wall.prompts.find((p) => p.id === created.id);
    assert.ok(fromWall);

    const singleRes = await fetch(`${baseUrl}/api/prompts/${created.id}`);
    assert.equal(singleRes.status, 200);
    const { prompt: single } = (await singleRes.json()) as { prompt: WallPrompt };
    assert.deepEqual(single, fromWall);

    // Unknown and invalid IDs return 404.
    assert.equal((await fetch(`${baseUrl}/api/prompts/999999`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/prompts/not-a-number`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/prompts/0`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/prompts/-5`)).status, 404);

    // Hidden prompt (3 reports) returns 404 and never leaks text.
    for (const cookie of [bob, cara, dan]) {
      const rep = await postJson(baseUrl, '/api/reports', { itemType: 'prompt', itemId: created.id }, cookie);
      assert.equal(rep.status, 200);
    }
    const hiddenRes = await fetch(`${baseUrl}/api/prompts/${created.id}`);
    assert.equal(hiddenRes.status, 404);
    const hiddenText = await hiddenRes.text();
    assert.ok(!hiddenText.includes('thoughtful thing'));

    // Hidden prompt HTML rendering also returns 404 and never leaks text.
    const hiddenHtml = renderPromptPageHtml(db, String(created.id), INDEX_HTML, 'https://curiousdates.com');
    assert.equal(hiddenHtml.status, 404);
    assert.ok(!hiddenHtml.html.includes('thoughtful thing'));
    assert.ok(!hiddenHtml.html.includes('warm soup'));
  });
});

test('renderPromptPageHtml injects escaped OG, Twitter, and canonical tags and prevents XSS', async () => {
  await withServer(async (baseUrl, db) => {
    const [code1, code2] = createRootInvites(db, 2, Date.now());
    const alice = (await joinWithInvite(baseUrl, code1, 'Alice')).cookie;
    const bob = (await joinWithInvite(baseUrl, code2, 'Bob')).cookie;

    const xssPrompt = 'Why did "Alice" & <script>alert(1)</script> cost $& today?';
    const createdPrompt = await postJson(baseUrl, '/api/prompts', typedPost(xssPrompt), alice);
    assert.equal(createdPrompt.status, 201);
    const { prompt } = (await createdPrompt.json()) as { prompt: WallPrompt };

    // Before answers
    const beforeHtml = renderPromptPageHtml(db, String(prompt.id), INDEX_HTML, 'https://curiousdates.com');
    assert.equal(beforeHtml.status, 200);
    const escapedPrompt = escapeHtml(xssPrompt);
    assert.ok(beforeHtml.html.includes(`<title>${escapedPrompt} — TwoTable</title>`));
    assert.ok(beforeHtml.html.includes(`<meta property="og:title" content="${escapedPrompt} — TwoTable" />`));
    assert.ok(beforeHtml.html.includes(`<meta property="og:url" content="https://curiousdates.com/prompts/${prompt.id}" />`));
    assert.ok(beforeHtml.html.includes(`<link rel="canonical" href="https://curiousdates.com/prompts/${prompt.id}" />`));
    assert.ok(beforeHtml.html.includes('<meta property="og:type" content="article" />'));
    assert.ok(beforeHtml.html.includes('<meta property="og:image" content="https://curiousdates.com/og-image.png" />'));
    assert.ok(beforeHtml.html.includes('<meta name="twitter:card" content="summary_large_image" />'));
    assert.ok(beforeHtml.html.includes('No answers yet on TwoTable.'));
    assert.ok(!beforeHtml.html.includes('<script>alert(1)</script>'));

    // After adding an answer
    const xssAnswer = 'Because <b>"Bob"</b> brought soup!';
    await postJson(baseUrl, `/api/prompts/${prompt.id}/answers`, typedPost(xssAnswer), bob);

    const afterHtml = renderPromptPageHtml(db, String(prompt.id), INDEX_HTML, 'https://curiousdates.com');
    assert.equal(afterHtml.status, 200);
    assert.ok(afterHtml.html.includes('1 answer.'));
    assert.ok(afterHtml.html.includes(escapeHtml(xssAnswer)));
    assert.ok(!afterHtml.html.includes('<b>"Bob"</b>'));

    // Unknown ID returns 404
    const missing = renderPromptPageHtml(db, '999999', INDEX_HTML, 'https://curiousdates.com');
    assert.equal(missing.status, 404);
    assert.ok(missing.html.includes('<title>Prompt not found — TwoTable</title>'));
  });
});

test('injectHtmlMeta preserves default OG, Twitter, and canonical tags for / and /join/:code', () => {
  const homeHtml = injectHtmlMeta(INDEX_HTML, buildDefaultMeta('https://curiousdates.com', '/'));
  assert.ok(homeHtml.includes('<link rel="canonical" href="https://curiousdates.com/" />'));
  assert.ok(homeHtml.includes('<meta property="og:url" content="https://curiousdates.com/" />'));
  assert.ok(homeHtml.includes('<meta property="og:image" content="https://curiousdates.com/og-image.png" />'));
  assert.ok(homeHtml.includes('<meta name="twitter:card" content="summary_large_image" />'));

  const joinHtml = injectHtmlMeta(INDEX_HTML, buildDefaultMeta('https://curiousdates.com', '/join/ABCDE12345'));
  assert.ok(joinHtml.includes('<link rel="canonical" href="https://curiousdates.com/join/ABCDE12345" />'));
  assert.ok(joinHtml.includes('<meta property="og:url" content="https://curiousdates.com/join/ABCDE12345" />'));
});
