import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { expect, request as apiRequest, test, type Page, type Route } from '@playwright/test';
import { WORKSPACE_CONTEXT_HEADER, type DocumentDetail, type Session } from '../../src/contracts.js';

const run = promisify(execFile);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const title = (page: Page) => page.getByLabel('Document title', { exact: true });
const content = (page: Page) => page.getByRole('textbox', { name: 'Document content', exact: true });
const owned = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Owned', exact: true }) });
const unique = (prefix: string) => `${prefix} ${randomUUID().slice(0, 8)}`;

async function switchAccount(page: Page, name: string) {
  await page.getByLabel('Demo account', { exact: true }).selectOption({ label: name });
  await button(page, 'Switch account').click();
  await expect(page.getByText(`Active: ${name}`)).toBeVisible();
}

async function create(page: Page, name: string, text: string) {
  await button(page, 'New document').click();
  await expect(title(page)).toHaveValue('Untitled');
  await title(page).fill(name);
  await content(page).fill(text);
  await save(page);
}

async function save(page: Page) {
  await button(page, 'Save').click();
  await expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
}

async function open(page: Page, name: string) {
  await owned(page).getByRole('button', { name, exact: true }).click();
}

async function formatHeading(page: Page, text: string) {
  await content(page).fill(text);
  if (await button(page, 'Heading').getAttribute('aria-pressed') !== 'true') await button(page, 'Heading').click();
  await expect(content(page).locator('h1')).toHaveText(text);
}

// Drop only the response to a real committed write; never manufacture a server result.
async function dropCommitted(page: Page, url: string, method: string) {
  const committed = Promise.withResolvers<{ id?: string; committedRevision?: number }>();
  let intercepted = false;
  const intercept = async (route: Route) => {
    if (intercepted || route.request().method() !== method) return route.fallback();
    intercepted = true;
    try {
      const incoming = route.request();
      // A separate cookie jar keeps Set-Cookie from a dropped session reply
      // from reaching the real browser session through Playwright itself.
      if (new URL(incoming.url()).pathname === '/api/session') {
        const isolated = await apiRequest.newContext();
        try {
          const response = await isolated.fetch(incoming.url(), {
            method, headers: await incoming.allHeaders(), data: incoming.postDataBuffer() ?? undefined,
          });
          expect(response.ok()).toBeTruthy();
          committed.resolve(await response.json() as { id?: string; committedRevision?: number });
        } finally {
          await isolated.dispose();
        }
      } else {
        const response = await route.fetch();
        expect(response.ok()).toBeTruthy();
        committed.resolve(await response.json() as { id?: string; committedRevision?: number });
      }
    } catch (error) {
      committed.reject(error);
    } finally {
      await route.abort('failed');
      await page.unroute(url, intercept);
    }
  };
  await page.route(url, intercept);
  return { committed: committed.promise };
}

async function start(page: Page) {
  await page.goto('/');
  await switchAccount(page, 'Avery Chen');
}

test('cross-tab switch fences late document responses and recovers or discards only the editing tab draft', async ({ page, context }) => {
  const name = unique('Private');
  const saved = unique('Saved content');
  const draft = unique('Private draft');
  await start(page);
  await create(page, name, saved);
  const editor = await context.newPage();
  await editor.goto('/');
  await open(editor, name);
  await title(editor).fill(draft);
  await formatHeading(editor, 'Unpublished formatted words');

  // A second document request is genuinely answered by the old session, but its
  // response is held until after the shared cookie has switched.
  const gate = Promise.withResolvers<void>();
  const responseReady = Promise.withResolvers<void>();
  await editor.route('**/api/documents/*', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    responseReady.resolve();
    await gate.promise;
    await route.fulfill({ response }).catch(() => {});
  }, { times: 1 });
  await open(editor, name);
  await responseReady.promise;
  await switchAccount(page, 'Jordan Lee');
  for (const tab of [page, editor]) {
    await expect(tab.getByText(`Active: Jordan Lee`)).toBeVisible();
    await expect(tab.getByText(name, { exact: false })).toHaveCount(0);
    await expect(tab.getByText(saved, { exact: false })).toHaveCount(0);
    await expect(tab.getByText('Unpublished formatted words', { exact: false })).toHaveCount(0);
    await expect(title(tab)).toHaveCount(0);
  }
  gate.resolve();
  await expect(editor.getByText(name, { exact: false })).toHaveCount(0);
  await expect(editor.getByText('Unpublished formatted words', { exact: false })).toHaveCount(0);

  await switchAccount(page, 'Avery Chen');
  await expect(editor.getByText('Active: Avery Chen')).toBeVisible();
  await open(editor, name);
  await button(editor, 'Restore draft').click();
  await expect(title(editor)).toHaveValue(draft);
  await expect(content(editor).locator('h1')).toHaveText('Unpublished formatted words');
  await open(page, name);
  await expect(title(page)).toHaveValue(name);
  await expect(content(page)).toContainText(saved);

  await switchAccount(page, 'Jordan Lee');
  await switchAccount(page, 'Avery Chen');
  await expect(editor.getByText('Active: Avery Chen')).toBeVisible();
  await open(editor, name);
  await button(editor, 'Discard draft').click();
  await expect(title(editor)).toHaveValue(name);
  await expect(content(editor)).toContainText(saved);
  await editor.close();
});

test('restored draft keeps its stale base revision', async ({ page, context }) => {
  const name = unique('Draft base');
  await start(page);
  await create(page, name, 'Original saved version');
  const editor = await context.newPage();
  await editor.goto('/');
  await open(editor, name);
  await title(editor).fill('Unsaved stale title');
  await formatHeading(editor, 'Unsaved stale formatting');
  await switchAccount(page, 'Jordan Lee');
  await switchAccount(page, 'Avery Chen');
  await open(page, name);
  await title(page).fill(name + ' newer');
  await formatHeading(page, 'Newer saved formatting');
  await save(page);
  await expect(editor.getByText('Active: Avery Chen')).toBeVisible();
  await editor.reload();
  await open(editor, name + ' newer');
  await button(editor, 'Restore draft').click();
  await button(editor, 'Save').click();
  await expect(editor.getByRole('alert')).toContainText(/newer|conflict/i);
  await expect(title(editor)).toHaveValue('Unsaved stale title');
  await expect(content(editor).locator('h1')).toHaveText('Unsaved stale formatting');
  await page.reload();
  await open(page, name + ' newer');
  await expect(content(page).locator('h1')).toHaveText('Newer saved formatting');
  await editor.close();
});

function draftPointer(page: Page) {
  return page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(key => key.startsWith('folio-draft:'));
    return key ? sessionStorage.getItem(key)?.split('\n', 1)[0] ?? null : null;
  });
}

function storedDraftTitle(page: Page, checkpoint: string) {
  return page.evaluate(id => new Promise<string | null>((resolve, reject) => {
    const open = indexedDB.open('folio-drafts', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const read = db.transaction('drafts').objectStore('drafts').get(id);
      read.onsuccess = () => resolve(read.result?.title ?? null);
      read.onerror = () => reject(read.error);
      db.close();
    };
  }), checkpoint);
}

test('discard after reload removes the persisted draft body', async ({ page }) => {
  const name = unique('Discarded checkpoint');
  await start(page);
  await create(page, name, 'Saved text');
  await title(page).fill('Unpublished title');
  await expect.poll(() => draftPointer(page)).not.toBeNull();
  const checkpoint = (await draftPointer(page))!;
  expect(await storedDraftTitle(page, checkpoint)).toBe('Unpublished title');

  await page.reload();
  await open(page, name);
  await button(page, 'Discard draft').click();
  await expect(title(page)).toHaveValue(name);
  await expect.poll(() => draftPointer(page)).toBeNull();
  await expect.poll(() => storedDraftTitle(page, checkpoint)).toBeNull();
});

for (const discardOpenerFirst of [false, true]) {
  test(`discard in the ${discardOpenerFirst ? 'opener' : 'opened tab'} preserves the other tab's checkpoint`, async ({ page }) => {
    const name = unique('Shared checkpoint');
    await start(page);
    await create(page, name, 'Saved text');
    await title(page).fill('Unpublished title');
    await expect.poll(() => draftPointer(page)).not.toBeNull();
    const checkpoint = (await draftPointer(page))!;
    const [opened] = await Promise.all([
      page.waitForEvent('popup'),
      page.evaluate(() => { window.open('/', '_blank'); }),
    ]);
    await expect(opened.getByText('Active: Avery Chen')).toBeVisible();
    expect(await draftPointer(opened)).toBe(checkpoint);

    const [first, last] = discardOpenerFirst ? [page, opened] : [opened, page];
    await first.reload();
    await open(first, name);
    await button(first, 'Discard draft').click();
    await expect(title(first)).toHaveValue(name);
    await expect.poll(() => draftPointer(first)).toBeNull();

    await last.reload();
    await open(last, name);
    await expect(button(last, 'Restore draft')).toBeVisible();
    expect(await storedDraftTitle(last, checkpoint)).toBe('Unpublished title');
    await button(last, 'Discard draft').click();
    await expect.poll(() => storedDraftTitle(last, checkpoint)).toBeNull();
    await opened.close();
  });
}

for (const blockSessionCopy of [false, true]) {
  test(`an inherited draft survives discard before the new tab loads${blockSessionCopy ? ' when the session copy exceeds quota' : ''}`, async ({ page }) => {
    if (blockSessionCopy) {
      await page.addInitScript(() => {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (this === sessionStorage && key.startsWith('folio-draft:') && value.includes('\n')) {
            throw new DOMException('Draft copy exceeds the quota', 'QuotaExceededError');
          }
          return setItem.call(this, key, value);
        };
      });
    }
    const name = unique('Delayed draft');
    await start(page);
    await create(page, name, 'Saved text');
    await title(page).fill('Unpublished title');
    await formatHeading(page, 'Unpublished formatted text');
    await expect.poll(() => draftPointer(page)).not.toBeNull();
    const checkpoint = (await draftPointer(page))!;
    const [opened] = await Promise.all([
      page.waitForEvent('popup'),
      page.evaluate(() => { window.open('about:blank', '_blank'); }),
    ]);
    expect(await draftPointer(opened)).toBe(checkpoint);

    const intercepted = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    await opened.route('**/?draft-load=paused', async route => {
      intercepted.resolve();
      await resume.promise;
      await route.continue();
    });
    const loading = opened.goto('/?draft-load=paused');
    try {
      await intercepted.promise;
      await page.reload();
      await open(page, name);
      await button(page, 'Discard draft').click();
      await expect.poll(() => draftPointer(page)).toBeNull();
      if (blockSessionCopy) expect(await storedDraftTitle(page, checkpoint)).toBe('Unpublished title');
      else await expect.poll(() => storedDraftTitle(page, checkpoint)).toBeNull();
    } finally {
      resume.resolve();
      await loading;
    }
    await open(opened, name);
    await button(opened, 'Restore draft').click();
    await expect(title(opened)).toHaveValue('Unpublished title');
    await expect(content(opened).locator('h1')).toHaveText('Unpublished formatted text');
    await opened.close();
  });
}

test('failed draft checkpoint keeps edits in memory and protects the last completed checkpoint', async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      if (sessionStorage.getItem('test-block-draft-writes') === 'yes') throw new DOMException('Draft storage is full', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  const name = unique('Draft checkpoint');
  await start(page);
  await create(page, name, 'Saved text');
  await title(page).fill('Completed checkpoint');
  await expect.poll(() => page.evaluate(() => Object.keys(sessionStorage).some(key => key.startsWith('folio-draft:')))).toBe(true);
  await page.evaluate(() => sessionStorage.setItem('test-block-draft-writes', 'yes'));
  await title(page).fill('Newest in-memory edit');
  await expect(page.getByRole('status').filter({ hasText: 'Draft storage is unavailable' })).toBeVisible();

  await switchAccount(page, 'Jordan Lee');
  await switchAccount(page, 'Avery Chen');
  await open(page, name);
  await button(page, 'Restore draft').click();
  await expect(title(page)).toHaveValue('Newest in-memory edit');

  const warning = page.waitForEvent('dialog', { predicate: dialog => dialog.type() === 'beforeunload' })
    .then(dialog => dialog.accept());
  await Promise.all([warning, page.reload()]);
  await open(page, name);
  await button(page, 'Restore draft').click();
  await expect(title(page)).toHaveValue('Completed checkpoint');
});

test('an incompatible session response offers to reload the workspace', async ({ page }) => {
  await start(page);
  await page.route('**/api/session', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const { account, demoAccounts } = await response.json() as Session;
    await route.fulfill({ response, json: { account, demoAccounts } });
  });
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('The workspace version changed.');
  await page.unroute('**/api/session');
  await button(page, 'Reload workspace').click();
  await expect(page.getByText('Active: Avery Chen')).toBeVisible();
});

test('history restoration and an interrupted switch never expose the old workspace', async ({ page, context }) => {
  const name = unique('History private');
  await start(page);
  await create(page, name, 'Secret history content');
  const other = await context.newPage();
  // Observe the actual restored DOM synchronously, before later session replies.
  await other.addInitScript(privateTitle => {
    window.addEventListener('pageshow', event => {
      sessionStorage.setItem('e2e-pageshow-persisted', String(event.persisted));
      const visible = document.body?.innerText ?? '';
      const inputValues = Array.from(document.querySelectorAll('input')).filter(input => input.checkVisibility()).map(input => input.value).join(' ');
      if ((visible + inputValues).includes(privateTitle) || visible.includes('Secret history content')) {
        sessionStorage.setItem('e2e-history-leak', 'true');
      }
    });
  }, name);
  await other.goto('/');
  await open(other, name);
  // Leave a real history entry displaying private content.
  await other.goto('/?away=1');
  await switchAccount(page, 'Jordan Lee');
  await expect(other.getByText('Active: Jordan Lee')).toBeVisible();
  await other.evaluate(() => {
    sessionStorage.removeItem('e2e-history-leak');
    sessionStorage.removeItem('e2e-pageshow-persisted');
  });
  const sessionGate = Promise.withResolvers<void>();
  await other.route('**/api/session', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    await sessionGate.promise;
    await route.continue().catch(() => {});
  }, { times: 1 });
  // The first session request after traversal cannot reveal the parked view.
  await other.goBack({ waitUntil: 'commit' });
  await expect.poll(() => other.evaluate(() => sessionStorage.getItem('e2e-pageshow-persisted'))).toMatch(/^(true|false)$/);
  expect(await other.evaluate(() => sessionStorage.getItem('e2e-history-leak'))).toBeNull();
  await expect(other.getByText(name, { exact: false })).not.toBeVisible();
  await expect(other.getByText('Secret history content', { exact: false })).not.toBeVisible();
  await expect(title(other)).not.toBeVisible();
  sessionGate.resolve();
  await expect(other.getByText('Active: Jordan Lee')).toBeVisible();
  await expect(other.getByText(name, { exact: false })).toHaveCount(0);
  await other.goForward({ waitUntil: 'commit' });
  await expect(other.getByText('Active: Jordan Lee')).toBeVisible();
  await expect(other.getByText(name, { exact: false })).toHaveCount(0);

  // Server consumes the old session and rotates the cookie, then the response
  // is lost. Both tabs must reconcile instead of trusting the previous account.
  const { committed: interrupted } = await dropCommitted(page, '**/api/session', 'POST');
  await page.getByLabel('Demo account', { exact: true }).selectOption({ label: 'Avery Chen' });
  await button(page, 'Switch account').click();
  await interrupted;
  for (const tab of [page, other]) {
    await expect(tab.getByText('Choose a demo account to create, import, and share documents.')).toBeVisible();
    await expect(tab.getByText('Active: Jordan Lee')).toHaveCount(0);
    await expect(title(tab)).toHaveCount(0);
  }
  await switchAccount(page, 'Avery Chen');
  await expect(other.getByText('Active: Avery Chen')).toBeVisible();
  await other.close();
});

test('a superseded switch still refreshes other tabs when its response arrives', async ({ page, context }) => {
  await start(page);
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByText('Active: Avery Chen')).toBeVisible();

  const committed = Promise.withResolvers<void>();
  const deliver = Promise.withResolvers<void>();
  await page.route('**/api/session', async route => {
    const incoming = route.request();
    if (incoming.method() !== 'POST') return route.continue();
    const isolated = await apiRequest.newContext();
    try {
      const response = await isolated.fetch(incoming.url(), {
        method: 'POST', headers: await incoming.allHeaders(), data: incoming.postDataBuffer() ?? undefined,
      });
      expect(response.ok()).toBeTruthy();
      committed.resolve();
      await deliver.promise;
      await route.fulfill({ response });
    } catch (error) {
      committed.reject(error);
      throw error;
    } finally { await isolated.dispose(); }
  });

  await page.getByLabel('Demo account', { exact: true }).selectOption({ label: 'Jordan Lee' });
  await button(page, 'Switch account').click();
  try {
    await committed.promise;
    // Model a second tab finishing its switch before the first reply is delivered.
    await page.evaluate(() => localStorage.setItem('folio-session-fence', JSON.stringify({
      id: crypto.randomUUID(), switching: false, until: Date.now(),
    })));
    await expect(other.getByText('Choose a demo account to create, import, and share documents.')).toBeVisible();
  } finally { deliver.resolve(); }
  await expect(page.getByText('Active: Jordan Lee')).toBeVisible();
  await expect(other.getByText('Active: Jordan Lee')).toBeVisible();
});

test('committed create and import retry the original intent exactly once', async ({ page }) => {
  await start(page);
  const before = await owned(page).getByRole('button').count();
  const { committed: created } = await dropCommitted(page, '**/api/documents', 'POST');
  await button(page, 'New document').click();
  const createResult = await created;
  expect(createResult.id).toBeTruthy();
  await page.reload();
  await button(page, 'Retry create').click();
  await expect(title(page)).toBeVisible();
  const createName = unique('Retried create');
  await title(page).fill(createName);
  await save(page);
  await expect(owned(page).getByRole('button')).toHaveCount(before + 1);
  await expect(owned(page).getByRole('button', { name: createName, exact: true })).toHaveCount(1);

  const importName = unique('Retried import');
  const file = { name: importName + '.txt', mimeType: 'text/plain', buffer: Buffer.from('First line\n\n<b>literal</b>') };
  await page.getByLabel('Import file', { exact: true }).setInputFiles(file);
  const { committed: imported } = await dropCommitted(page, '**/api/import', 'POST');
  await button(page, 'Import').click();
  const importResult = await imported;
  expect(importResult.id).toBeTruthy();
  await switchAccount(page, 'Jordan Lee');
  await expect(button(page, 'Retry import')).toHaveCount(0);
  await switchAccount(page, 'Avery Chen');
  await page.getByLabel('Import file', { exact: true }).setInputFiles(file);
  await button(page, 'Retry import').click();
  await expect(title(page)).toHaveValue(importName);
  await expect(content(page)).toContainText('<b>literal</b>');
  await expect(owned(page).getByRole('button')).toHaveCount(before + 2);
  await expect(owned(page).getByRole('button', { name: importName, exact: true })).toHaveCount(1);
  // Reopening is a real read of the same document returned by the lost response.
  const detail = page.waitForResponse(response => response.url().endsWith(`/api/documents/${importResult.id}`) && response.request().method() === 'GET');
  await open(page, importName);
  expect((await detail).ok()).toBeTruthy();
  const createdDetail = page.waitForResponse(response => response.url().endsWith(`/api/documents/${createResult.id}`) && response.request().method() === 'GET');
  await open(page, createName);
  expect((await createdDetail).ok()).toBeTruthy();
});

test('unknown committed save can be checked without losing later edits', async ({ page, context }) => {
  const name = unique('Committed save');
  await start(page);
  await create(page, name, 'Initial');
  await title(page).fill(name + ' attempted');
  await formatHeading(page, 'Committed attempt');
  const { committed } = await dropCommitted(page, '**/api/documents/*', 'PUT');
  await button(page, 'Save').click();
  const outcome = await committed;
  expect(outcome.committedRevision).toBeGreaterThan(0);
  await expect(button(page, 'Check save status')).toBeVisible();
  await title(page).fill(name + ' later draft');
  await formatHeading(page, 'Later unsaved edit');
  const other = await context.newPage();
  await other.goto('/');
  await open(other, name + ' attempted');
  await title(other).fill(name + ' newer saved');
  await save(other);
  const checked = page.waitForResponse(response => /\/save-attempts\//.test(response.url()) && response.request().method() === 'GET');
  await button(page, 'Check save status').click();
  const status = await (await checked).json() as { committedRevision: number | null; currentRevision: number };
  expect(status.committedRevision).toBe(outcome.committedRevision);
  expect(status.currentRevision).toBeGreaterThan(status.committedRevision!);
  await expect(page.getByText(/revision/i).first()).toBeVisible();
  await expect(title(page)).toHaveValue(name + ' later draft');
  await expect(content(page).locator('h1')).toHaveText('Later unsaved edit');
  await other.reload();
  await open(other, name + ' newer saved');
  await expect(title(other)).toHaveValue(name + ' newer saved');
  await other.close();
});

test('an uncommitted save retries its frozen payload without dropping later edits', async ({ page, context }) => {
  const name = unique('Retry unchanged');
  await start(page);
  await create(page, name, 'Initial');
  await title(page).fill(name + ' attempted');
  await formatHeading(page, 'Frozen attempted content');
  await page.route('**/api/documents/*', async route => {
    if (route.request().method() === 'PUT') await route.abort('failed');
    else await route.continue();
  }, { times: 1 });
  await button(page, 'Save').click();
  await button(page, 'Check save status').click();
  await expect(page.getByText(/unconfirmed|not confirmed|unknown/i).first()).toBeVisible();
  await title(page).fill(name + ' later draft');
  await formatHeading(page, 'Later unsaved content');
  await button(page, 'Retry save').click();
  await expect(title(page)).toHaveValue(name + ' later draft');
  await expect(content(page).locator('h1')).toHaveText('Later unsaved content');
  const other = await context.newPage();
  await other.goto('/');
  await open(other, name + ' attempted');
  await expect(content(other).locator('h1')).toHaveText('Frozen attempted content');
  await other.close();
});

test('uncommitted save retry conflicts after another tab saves and retains subsequent edits', async ({ page, context }) => {
  const name = unique('Uncommitted save');
  await start(page);
  await create(page, name, 'Initial');
  const other = await context.newPage();
  await other.goto('/');
  await open(other, name);
  await title(page).fill(name + ' attempt');
  await formatHeading(page, 'Attempted draft');
  await page.route('**/api/documents/*', async (route: Route) => {
    if (route.request().method() === 'PUT') await route.abort('failed');
    else await route.continue();
  }, { times: 1 });
  await button(page, 'Save').click();
  await expect(button(page, 'Check save status')).toBeVisible();
  await button(page, 'Check save status').click();
  await expect(page.getByText(/unconfirmed|not confirmed|unknown/i).first()).toBeVisible();
  await title(page).fill(name + ' later local');
  await formatHeading(page, 'Later local formatting');
  await title(other).fill(name + ' newer saved');
  await formatHeading(other, 'Newer saved formatting');
  await save(other);
  await button(page, 'Retry save').click();
  await expect(page.getByRole('alert')).toContainText(/newer|conflict/i);
  await expect(title(page)).toHaveValue(name + ' later local');
  await expect(content(page).locator('h1')).toHaveText('Later local formatting');
  await other.reload();
  await open(other, name + ' newer saved');
  await expect(content(other).locator('h1')).toHaveText('Newer saved formatting');
  await other.close();
});

test('database outage preserves a formatted draft and retries without restarting the app', async ({ page, baseURL }) => {
  const project = process.env.WORKSPACE_E2E_PROJECT;
  if (!baseURL || !project) throw new Error('Set WORKSPACE_E2E_ORIGIN and WORKSPACE_E2E_PROJECT to an isolated Compose project.');
  const origin = new URL(baseURL);
  if (origin.hostname !== 'localhost') throw new Error('Run against a local Compose project.');
  const options = { env: { ...process.env, APP_PORT: origin.port || '80' } };
  const name = unique('Outage');
  await start(page);
  await create(page, name, 'Before outage');
  await title(page).fill(name + ' recovered');
  await formatHeading(page, 'Formatted outage draft');
  try {
    await run('docker', ['compose', '-p', project, 'pause', 'db'], options);
    const response = page.waitForResponse(response => response.request().method() === 'PUT' && /\/api\/documents\//.test(response.url()));
    await button(page, 'Save').click();
    expect((await response).status()).toBe(503);
    await expect(page.getByText(/unavailable|retry|unknown/i).first()).toBeVisible();
    await expect(title(page)).toHaveValue(name + ' recovered');
    await expect(content(page).locator('h1')).toHaveText('Formatted outage draft');
  } finally {
    await run('docker', ['compose', '-p', project, 'unpause', 'db'], options);
  }
  await expect.poll(async () => (await page.request.get('/ready')).status()).toBe(200);
  await button(page, 'Retry save').click();
  await expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
  await page.reload();
  await open(page, name + ' recovered');
  await expect(title(page)).toHaveValue(name + ' recovered');
  await expect(content(page).locator('h1')).toHaveText('Formatted outage draft');
});

const ownedLink = (page: Page, name: string) => owned(page).getByRole('button', { name, exact: true });
const importFile = (page: Page, name: string) => page.getByLabel('Import file', { exact: true }).setInputFiles({
  name: `${name}.txt`, mimeType: 'text/plain', buffer: Buffer.from('Quarterly notes'),
});

async function holdResponse(page: Page, url: string, method: string, postData?: string) {
  const ready = Promise.withResolvers<number>();
  const gate = Promise.withResolvers<void>();
  await page.route(url, async function intercept(route) {
    if (route.request().method() !== method) return route.fallback();
    try {
      const response = await route.fetch({ postData });
      ready.resolve(response.status());
      await gate.promise;
      await route.fulfill({ response });
    } catch (e) {
      ready.reject(e);
      throw e;
    } finally {
      await page.unroute(url, intercept);
    }
  });
  return { status: ready.promise, release: gate.resolve };
}

for (const action of ['create', 'import'] as const) {
  test(`a stale tab cannot ${action} under the wrong account before reconciling`, async ({ page, baseURL }) => {
    await start(page);
    const previous = await (await page.request.get('/api/session')).json() as Session;
    const jordan = previous.demoAccounts.find(account => account.name === 'Jordan Lee')!;
    const name = unique('Q4 "final" literal %22');
    if (action === 'import') await importFile(page, name);
    // Rotate the shared cookie without the workspace's normal cross-tab notification.
    const switched = await page.request.post('/api/session', {
      data: { accountId: jordan.id },
      headers: { origin: baseURL!, [WORKSPACE_CONTEXT_HEADER]: previous.contextId! },
    });
    expect(switched.ok()).toBeTruthy();
    await expect(page.getByText('Active: Avery Chen')).toBeVisible();
    const path = action === 'create' ? '/api/documents' : '/api/import';
    const response = () => page.waitForResponse(result => new URL(result.url()).pathname === path && result.request().method() === 'POST');
    const rejected = response();
    await button(page, action === 'create' ? 'New document' : 'Import').click();
    expect((await rejected).status()).toBe(409);
    await expect(page.getByText('Active: Jordan Lee')).toBeVisible();
    await expect(title(page)).toHaveCount(0);

    if (action === 'import') await importFile(page, name);
    const created = response();
    await button(page, action === 'create' ? 'New document' : 'Import').click();
    const result = await created;
    expect(result.status()).toBe(201);
    const detail = await result.json() as DocumentDetail;
    expect(detail.owner.id).toBe(jordan.id);
    if (action === 'import') {
      await expect(title(page)).toHaveValue(name);
      await expect(ownedLink(page, name)).toBeVisible();
    }
  });
}

test('a pending stale save blocks navigation and reload keeps the editor saved', async ({ page, context }) => {
  const target = unique('Navigation target');
  const name = unique('Stale editor');
  await start(page);
  await create(page, target, 'Another document');
  await create(page, name, 'Initial');
  const other = await context.newPage();
  await other.goto('/');
  await open(other, name);
  await title(other).fill(name + ' newer');
  await formatHeading(other, 'Newer saved formatting');
  await save(other);
  await other.close();

  await title(page).fill('Unsaved stale title');
  await formatHeading(page, 'Unsaved stale formatting');
  const response = await holdResponse(page, '**/api/documents/*', 'PUT');
  await button(page, 'Save').click();
  expect(await response.status).toBe(409);
  await expect(ownedLink(page, target)).toBeDisabled();
  await expect(button(page, 'New document')).toBeDisabled();
  await expect(title(page)).toHaveValue('Unsaved stale title');
  response.release();
  await expect(page.getByRole('alert')).toContainText('Your draft is still here');

  const confirmation = Promise.withResolvers<string>();
  page.once('dialog', async dialog => {
    confirmation.resolve(dialog.message());
    await dialog.dismiss();
  });
  await open(page, target);
  expect(await confirmation.promise).toContain('conflicting draft');
  await expect(content(page).locator('h1')).toHaveText('Unsaved stale formatting');
  await button(page, 'Reload saved version').click();
  await expect(content(page)).toHaveAttribute('contenteditable', 'true');
  await expect(content(page).locator('h1')).toHaveText('Newer saved formatting');
  await expect(title(page)).toHaveValue(name + ' newer');
  await expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
});

test('a failed account switch leaves the current library and unsaved editor in place', async ({ page }) => {
  const name = unique('Kept workspace');
  await start(page);
  await create(page, name, 'Saved content');
  await expect(ownedLink(page, name)).toBeVisible();
  await title(page).fill('Unsaved title');
  await formatHeading(page, 'Unsaved formatting');
  await importFile(page, 'Selected upload');
  const response = await holdResponse(page, '**/api/session', 'POST', JSON.stringify({ accountId: 'invalid' }));
  await page.getByLabel('Demo account', { exact: true }).selectOption({ label: 'Jordan Lee' });
  await button(page, 'Switch account').click();
  expect(await response.status).toBe(400);
  await expect(page.getByText('Active: Avery Chen')).toBeVisible();
  await expect(title(page)).toBeVisible();
  await expect(ownedLink(page, name)).toBeVisible();
  response.release();

  await expect(page.getByText('Choose a valid account.')).toBeVisible();
  await expect(page.getByText('Active: Avery Chen')).toBeVisible();
  await expect(ownedLink(page, name)).toBeEnabled();
  await expect(title(page)).toHaveValue('Unsaved title');
  await expect(content(page).locator('h1')).toHaveText('Unsaved formatting');
  await expect(button(page, 'Import')).toBeEnabled();
});

for (const action of ['save', 'create', 'import'] as const) {
  test(`library refresh from ${action} survives opening another document`, async ({ page }) => {
    const target = unique('Library target');
    const updated = unique('Library update');
    await start(page);
    await create(page, target, 'Navigation destination');
    await expect(ownedLink(page, target)).toBeVisible();
    if (action === 'save') {
      const original = unique('Original title');
      await create(page, original, 'Document to rename');
      await expect(ownedLink(page, original)).toBeVisible();
    }
    const links = owned(page).getByRole('button');
    const before = await links.count();
    const response = await holdResponse(page, '**/api/documents', 'GET');
    if (action === 'save') {
      await title(page).fill(updated);
      await save(page);
    } else if (action === 'create') {
      await button(page, 'New document').click();
    } else {
      await importFile(page, updated);
      await button(page, 'Import').click();
    }
    expect(await response.status).toBe(200);
    await open(page, target);
    await expect(title(page)).toHaveValue(target);
    await expect(content(page)).toContainText('Navigation destination');
    response.release();
    if (action === 'create') await expect(links).toHaveCount(before + 1);
    else await expect(ownedLink(page, updated)).toBeVisible();
  });
}
