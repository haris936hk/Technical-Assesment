import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { expect, test, type Page } from '@playwright/test';

const run = promisify(execFile);
const chooser = (page: Page) => page.getByLabel('Demo account', { exact: true });
const title = (page: Page) => page.getByLabel('Document title', { exact: true });
const file = (page: Page) => page.getByLabel('Import file', { exact: true });
const content = (page: Page) => page.getByRole('textbox', { name: 'Document content', exact: true });
const library = (page: Page, name: string) => page.locator('section').filter({ has: page.getByRole('heading', { name, exact: true }) });

async function switchAccount(page: Page, name: string) {
  await chooser(page).selectOption({ label: name });
  await page.getByRole('button', { name: 'Switch account', exact: true }).click();
  await expect(page.getByText('Active: ' + name)).toBeVisible();
}

async function save(page: Page) {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
}

test('authors, imports, shares, and reopens after an app and database restart', async ({ page, browser, baseURL }, info) => {
  const project = process.env.WORKSPACE_E2E_PROJECT;
  if (!baseURL || !project) throw new Error('Set WORKSPACE_E2E_ORIGIN and WORKSPACE_E2E_PROJECT to an isolated Compose project.');
  const origin = new URL(baseURL);
  if (origin.hostname !== 'localhost') throw new Error('Run against a local Compose project.');
  const composeOptions = { env: { ...process.env, APP_PORT: origin.port || '80' } };
  const name = 'Release notes ' + randomUUID().slice(0, 8);
  const readerContext = await browser.newContext({ baseURL });
  const reader = await readerContext.newPage();
  try {
    await page.goto('/');
    await switchAccount(page, 'Avery Chen');
    await page.getByRole('button', { name: 'New document', exact: true }).click();
    await title(page).fill(name + ' private');
    await content(page).fill('Only the owner can read this draft.');
    await save(page);
    await switchAccount(page, 'Jordan Lee');
    await expect(page.getByRole('button', { name: name + ' private', exact: true })).toHaveCount(0);
    await expect(title(page)).toHaveCount(0);
    await switchAccount(page, 'Avery Chen');
    await expect(library(page, 'Owned').getByRole('button', { name: name + ' private', exact: true })).toBeVisible();

    await file(page).setInputFiles({ name: 'invalid.md', mimeType: 'text/plain', buffer: Buffer.from('Rejected payload') });
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(/\.txt/i);
    await expect(page.getByRole('button', { name: 'invalid', exact: true })).toHaveCount(0);

    await file(page).setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Release notes\nSummary\nDetails\nSchedule\nFirst bullet\nFirst step\n<b>literal text</b>') });
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(title(page)).toHaveValue('notes');
    await title(page).fill(name);
    const toolbar = page.getByRole('toolbar', { name: 'Text formatting' });
    await toolbar.getByRole('button', { name: 'Bold' }).press('ArrowRight');
    await expect(toolbar.getByRole('button', { name: 'Italic' })).toBeFocused();
    await content(page).getByText('Release notes', { exact: true }).click();
    await page.getByRole('button', { name: 'Heading', exact: true }).click();
    for (const [text, button] of [['Summary', 'Bold'], ['Details', 'Italic'], ['Schedule', 'Underline']] as const) {
      await content(page).getByText(text, { exact: true }).click();
      await content(page).press('Home');
      await content(page).press('Shift+End');
      await page.getByRole('button', { name: button, exact: true }).click();
    }
    for (const [text, button] of [['First bullet', 'Bulleted list'], ['First step', 'Numbered list']] as const) {
      await content(page).getByText(text, { exact: true }).click();
      await page.getByRole('button', { name: button, exact: true }).click();
    }
    await save(page);
    await expect(library(page, 'Owned').getByRole('button', { name, exact: true })).toBeVisible();

    const stale = await page.context().newPage();
    await stale.goto('/');
    await library(stale, 'Owned').getByRole('button', { name, exact: true }).click();
    const latestName = name + ' final';
    await title(page).fill(latestName);
    await save(page);
    await title(stale).fill(name + ' stale draft');
    await stale.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(stale.getByRole('alert')).toContainText('A newer version exists');
    await expect(title(stale)).toHaveValue(name + ' stale draft');
    await stale.getByRole('button', { name: 'Reload saved version', exact: true }).click();
    await expect(title(stale)).toHaveValue(latestName);
    await stale.close();

    await page.getByLabel('Recipient', { exact: true }).selectOption({ label: 'Jordan Lee' });
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(page.getByText('Shared with: Jordan Lee')).toBeVisible();
    await reader.goto('/');
    await switchAccount(reader, 'Jordan Lee');

    async function openAsReader() {
      await library(reader, 'Shared with me').getByRole('button', { name: new RegExp(latestName) }).click();
      await expect(reader.getByText(/Read-only.*Shared by Avery Chen/)).toBeVisible();
      await expect(reader.getByRole('heading', { name: 'Release notes', exact: true })).toBeVisible();
      for (const [selector, text] of [['strong', 'Summary'], ['em', 'Details'], ['u', 'Schedule'], ['ul li', 'First bullet'], ['ol li', 'First step']]) {
        await expect(reader.locator('#document-content').locator(selector!).filter({ hasText: text! })).toBeVisible();
      }
      await expect(reader.locator('#document-content').getByText('<b>literal text</b>', { exact: true })).toBeVisible();
      await expect(reader.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
      await expect(reader.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0);
      await expect(reader.getByText('Shared with:', { exact: false })).toHaveCount(0);
      await expect(reader.getByLabel('Recipient', { exact: true })).toHaveCount(0);
    }

    await openAsReader();
    // The grant is not renewed: the reader must fetch the owner's later revision.
    await title(page).fill(latestName + ' updated');
    await content(page).getByText('Summary', { exact: true }).click();
    await content(page).press('End');
    await content(page).press('Enter');
    await content(page).type('Later revision');
    await page.getByRole('button', { name: 'Heading', exact: true }).click();
    await save(page);
    await expect(page.getByText('Shared with: Jordan Lee')).toBeVisible();
    await reader.reload();
    await library(reader, 'Shared with me').getByRole('button', { name: new RegExp(latestName + ' updated') }).click();
    await expect(reader.getByRole('heading', { name: latestName + ' updated', exact: true })).toBeVisible();
    await expect(reader.locator('#document-content h1').filter({ hasText: 'Later revision' })).toBeVisible();
    await expect(reader.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0);
    await expect(reader.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    await expect(reader.getByText('Shared with:', { exact: false })).toHaveCount(0);
    await reader.reload();
    await library(reader, 'Shared with me').getByRole('button', { name: new RegExp(latestName + ' updated') }).click();
    await expect(reader.locator('#document-content h1').filter({ hasText: 'Later revision' })).toBeVisible();
    await title(page).fill(latestName);
    await save(page);
    await reader.reload();
    await openAsReader();
    await run('docker', ['compose', '-p', project, 'restart', 'db', 'app'], composeOptions);
    await run('docker', ['compose', '-p', project, 'up', '--wait', '--wait-timeout', '25'], composeOptions);
    await page.context().clearCookies();
    await readerContext.clearCookies();
    await page.goto('/');
    await switchAccount(page, 'Avery Chen');
    await library(page, 'Owned').getByRole('button', { name: latestName, exact: true }).click();
    await expect(title(page)).toHaveValue(latestName);
    await expect(page.getByText('Shared with: Jordan Lee')).toBeVisible();
    await page.screenshot({ path: info.outputPath('workspace.png'), fullPage: true });
    await reader.goto('/');
    await switchAccount(reader, 'Jordan Lee');
    await openAsReader();
  } finally {
    await readerContext.close();
  }
});
