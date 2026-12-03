import assert from 'node:assert/strict';
import { wrappedChapter } from './wrapped-preview-navigation.mjs';
import { chromium, browserOptions } from './browser.mjs';

const preview = 'http://127.0.0.1:4177/ui-preview/index.html';
const browser = await chromium.launch(browserOptions);

async function open(query, date, user = 'normal') {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.clock.install({ time: date });
  await page.clock.pauseAt(new Date(date.getTime() + 1));
  await page.goto(`${preview}?user=${user}&${query}`);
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
  const page = await open('ui=3&wrappedSpending=rich', new Date('2026-12-03T18:59:58Z'));
  const launch = page.getByRole('complementary', { name: 'Sunny Wrapped', exact: true });
  assert.equal(await launch.count(), 0);
  await navigate(page, '/wrapped/2026?notif=1');
  await page.waitForURL('**/');
  assert.equal(await page.locator('dialog.wrapped-shell[open]').count(), 0);
  await navigate(page, '/budget');
  assert.equal(await page.getByRole('link', { name: 'Rivedi Sunny Wrapped 2026' }).count(), 0);
  await navigate(page, '/transactions');
  assert.equal(await launch.count(), 0);
  await page.clock.runFor(1999);
  const openButton = launch.getByRole('button', { name: 'Apri Sunny Wrapped 2026', exact: true });
  await openButton.waitFor();
  await openButton.click();
  await page.locator('[data-wrapped-panel="cover"]').waitFor();
  await page.getByRole('button', { name: 'Chiudi Wrapped', exact: true }).click();
  await launch.getByRole('button', { name: 'Chiudi il banner Wrapped', exact: true }).click();
  assert.equal(await launch.count(), 0);
  await navigate(page, '/wrapped/2026?notif=1');
  await page.locator('[data-wrapped-panel="cover"]').waitFor();
  await page.clock.resume();
  await wrappedChapter(page, 'summary');
  await page.getByRole('button', { name: 'Chiudi Wrapped', exact: true }).click();
  await page.locator('.wrapped-shell').waitFor({ state: 'detached' });
  await navigate(page, '/budget');
  const replay = page.getByRole('link', { name: 'Rivedi Sunny Wrapped 2026' });
  await replay.click();
  await page.locator('[data-wrapped-panel="cover"]').waitFor();
  await page.getByRole('button', { name: 'Chiudi Wrapped', exact: true }).click();
  await page.waitForURL('**/budget');
  await page.close();

  const admin = await open('ui=3&wrappedSpending=rich', new Date('2026-12-03T18:00:00Z'), 'admin');
  await admin.getByText('Apri l’anteprima admin').click();
  await admin.locator('[data-wrapped-panel="cover"]').waitFor();
  await admin.close();

  const later = await open('ui=2&wrappedSpending=rich', new Date('2027-12-21T13:00:00Z'));
  await later.getByRole('button', { name: 'Apri Sunny Wrapped 2027' }).click();
  await later.locator('[data-wrapped-panel="cover"]').waitFor();
  await later.close();
  console.log('PASS: Wrapped 2026 apre alle 20:00, banner e deep link aprono il Reel, finestre successive attive.');
} finally {
  await browser.close();
}
