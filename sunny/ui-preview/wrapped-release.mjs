import assert from 'node:assert/strict';
import { chromium, browserOptions } from './browser.mjs';

const preview = 'http://127.0.0.1:4177/ui-preview/index.html';
const browser = await chromium.launch(browserOptions);

async function open(query, date) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.clock.install({ time: date });
  await page.clock.pauseAt(new Date(date.getTime() + 1));
  await page.goto(`${preview}?user=normal&${query}`);
  await page.locator('#preview-writes').waitFor();
  return page;
}

async function navigate(page, path) {
  await page.evaluate(path => {
    history.pushState({}, '', path);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

try {
  const page = await open('ui=3&wrappedSpending=rich', new Date('2026-12-03T12:59:58Z'));
  const launch = page.getByRole('complementary', { name: 'Sunny Wrapped', exact: true });
  assert.equal(await launch.count(), 0);
  await navigate(page, '/wrapped/2026?notif=1');
  await page.waitForURL('**/');
  assert.equal(await page.locator('dialog.wrapped-shell[open]').count(), 0);
  await navigate(page, '/transactions');
  assert.equal(await launch.count(), 0);
  await page.clock.runFor(1999);
  await launch.getByText('È pronto il tuo Wrapped', { exact: true }).waitFor();
  assert.equal(await launch.evaluate(el => el.nextElementSibling?.id), 'app-scroll');
  await launch.getByRole('button', { name: 'Guarda il tuo 2026' }).click();
  const dialog = page.locator('dialog.wrapped-shell[open]');
  await dialog.getByRole('heading', { name: /Anche noi l’abbiamo fatto/ }).waitFor();
  assert.equal(await dialog.locator('[data-wrapped-story="cover"][aria-current="true"]').count(), 1);
  await dialog.getByRole('button', { name: 'Chiudi', exact: true }).click();
  await page.close();

  const empty = await open('ui=2&empty', new Date('2026-12-03T13:00:00Z'));
  await empty.getByRole('button', { name: 'Guarda il tuo 2026' }).click();
  await empty.getByRole('heading', { name: 'Anche noi l’abbiamo fatto.', exact: true }).waitFor();
  await empty.getByText('Registra qualche movimento per vedere il tuo 2026 in Sunny.', { exact: true }).waitFor();
  await empty.close();
  console.log('PASS: blocco prima delle 14:00, banner all’orario senza ricarica, copertina e accesso con storico vuoto.');
} finally {
  await browser.close();
}
