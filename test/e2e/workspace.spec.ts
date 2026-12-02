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

    const sharedLink = (name: string) => library(reader, 'Shared with me').getByRole('button', { name: name + ' From Avery Chen', exact: true });
    async function expectReaderContent() {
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

    await sharedLink(latestName).click();
    await expectReaderContent();
    // The grant is not renewed: the reader must fetch the owner's later revision.
    const updatedName = (latestName.replaceAll(' ', '-') + '-').padEnd(224, 'W');
    await title(page).fill(updatedName);
    await content(page).getByText('Summary', { exact: true }).click();
    await content(page).press('End');
    await content(page).press('Enter');
    await content(page).type('Later revision');
    await page.getByRole('button', { name: 'Heading', exact: true }).click();
    await save(page);
    await expect(page.getByText('Shared with: Jordan Lee')).toBeVisible();
    await reader.setViewportSize({ width: 375, height: 812 });
    await reader.reload();
    await expect(sharedLink(updatedName)).toHaveAttribute('aria-current', 'true');
    await expect(reader.getByRole('heading', { name: updatedName, exact: true })).toBeVisible();
    await expect(reader.locator('#document-content h1').filter({ hasText: 'Later revision' })).toBeVisible();
    expect(await reader.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    await expect(reader.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0);
    await expect(reader.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    await expect(reader.getByText('Shared with:', { exact: false })).toHaveCount(0);
    await title(page).fill(latestName);
    await save(page);
    await reader.reload();
    await expect(sharedLink(latestName)).toHaveAttribute('aria-current', 'true');
    await expectReaderContent();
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
    await sharedLink(latestName).click();
    await expectReaderContent();
  } finally {
    await readerContext.close();
  }
});

test('navigates the editor and formats text using only the keyboard', async ({ page }) => {
  await page.goto('/');
  await switchAccount(page, 'Avery Chen');
  await page.getByRole('button', { name: 'New document', exact: true }).click();
  await expect(title(page)).toBeEditable();
  await page.emulateMedia({ forcedColors: 'active' });

  const skip = page.getByRole('link', { name: 'Skip to workspace' });
  await skip.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Workspace', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(title(page)).toBeFocused();

  const toolbar = page.getByRole('toolbar', { name: 'Text formatting' });
  const bold = toolbar.getByRole('button', { name: 'Bold', exact: true });
  const italic = toolbar.getByRole('button', { name: 'Italic', exact: true });
  const numbered = toolbar.getByRole('button', { name: 'Numbered list', exact: true });
  for (const name of ['Bold', 'Italic', 'Underline', 'Heading', 'Bulleted list', 'Numbered list']) {
    await expect(toolbar.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await page.keyboard.press('Tab');
  await expect(bold).toBeFocused();
  await expect(bold).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('ArrowLeft');
  await expect(numbered).toBeFocused();
  await page.keyboard.press('Home');
  await expect(bold).toBeFocused();
  await page.keyboard.press('End');
  await expect(numbered).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(italic).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(content(page)).toBeFocused();

  await page.keyboard.press('Shift+Tab');
  await expect(italic).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(content(page)).toBeFocused();
  await page.keyboard.insertText('A keyboard-formatted note');
  await expect(content(page).locator('strong')).toHaveText('A keyboard-formatted note');
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
});

test('reflows a populated editor and long import filename at 320 CSS pixels', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');
  await switchAccount(page, 'Avery Chen');
  await page.getByRole('button', { name: 'New document', exact: true }).click();
  const name = `Notes-${randomUUID()}-${'W'.repeat(175)}`;
  await title(page).fill(name);
  await content(page).fill('Long'.repeat(120));
  await save(page);
  const selected = library(page, 'Owned').getByRole('button', { name, exact: true });
  await expect(selected).toHaveAttribute('aria-current', 'true');

  const stem = `Import-${'m'.repeat(210)}`;
  await file(page).setInputFiles({ name: `${stem}.txt`, mimeType: 'text/plain', buffer: Buffer.from('Imported at a narrow viewport.') });
  const submit = page.getByRole('button', { name: 'Import', exact: true });
  await expect(submit).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeEnabled();
  const lastFormat = page.getByRole('toolbar').getByRole('button', { name: 'Numbered list' });
  await lastFormat.scrollIntoViewIfNeeded();
  await expect(lastFormat).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await submit.click();
  await expect(title(page)).toHaveValue(stem);
  await expect(content(page)).toHaveText('Imported at a narrow viewport.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
