import assert from 'node:assert/strict';
import { chromium, browserOptions } from './browser.mjs';

const browser = await chromium.launch(browserOptions);
const preview = 'http://127.0.0.1:4177/ui-preview/index.html';

async function openWrapped(params, options = {}) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, ...options });
  page.setDefaultTimeout(7500);
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.clock.setFixedTime(new Date('2026-12-22T10:00:00Z'));
  await page.goto(`${preview}?ui=3&${params}`);
  await page.getByRole('button', { name: 'Wrapped test', exact: true }).click();
  await page.locator('[data-wrapped-panel="cover"]').waitFor();
  return page;
}

async function go(page, name, chapter) {
  await page.getByRole('button', { name: 'Capitoli', exact: true }).click();
  await page.getByRole('dialog', { name: 'Capitoli di Sunny Wrapped' }).getByRole('button', { name, exact: true }).click();
  const panel = page.locator(`[data-wrapped-panel="${chapter}"]`);
  await panel.waitFor();
  return panel;
}

try {
  const page = await openWrapped('theme=dark&wrappedSpending=rich');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const shell = page.locator('dialog.wrapped-shell');
  assert.doesNotMatch(await shell.locator('.we-header').innerText(), /\d+\s*\/\s*\d+/);
  assert.equal(await shell.locator('[data-wrapped-panel="cover"]').evaluate(node => getComputedStyle(node).animationName), 'we-enter');
  await shell.getByRole('button', { name: 'Inizia', exact: true }).click();
  const macros = shell.locator('[data-wrapped-panel="macro"]');
  await macros.getByRole('button', { name: /^01 Casa / }).click();
  await page.getByRole('dialog', { name: 'Casa', exact: true }).getByRole('button', { name: /Affitto/ }).first().click();
  await page.getByRole('dialog', { name: 'Affitto', exact: true }).getByRole('heading', { name: 'Affitto' }).waitFor();
  await page.getByRole('button', { name: '‹ Indietro', exact: true }).click();
  assert.ok(await page.getByRole('dialog', { name: 'Casa', exact: true }).isVisible());
  await page.keyboard.press('Escape');
  assert.ok(await macros.isVisible());

  const category = await go(page, 'Categorie più costose', 'category');
  await category.getByRole('button', { name: 'Casa', exact: true }).click();
  await category.getByRole('heading', { name: 'Casa', exact: true }).waitFor();
  assert.equal(await category.getByRole('listitem').count(), 5);
  assert.equal(await category.getByText('Ci hai preso.', { exact: true }).count(), 1);

  const first = await go(page, 'Prima spesa', 'first');
  await shell.locator('.we-primary').click();
  assert.equal(await first.locator('.we-flip').getAttribute('data-turned'), 'true');
  await first.getByRole('heading', { name: 'Affitto', exact: true }).waitFor();
  const largest = await go(page, 'Spesa più costosa', 'largest');
  await largest.getByRole('heading', { name: 'Quel viaggio speciale' }).waitFor();

  const costs = await go(page, 'Spese più costose', 'costs');
  assert.equal(await costs.locator('.we-receipt').count(), 5);
  for (let i = 0; i < 4; i++) await costs.getByRole('button', { name: 'Scontrino successivo', exact: true }).click();
  assert.ok(await costs.getByRole('button', { name: 'Scontrino successivo', exact: true }).isDisabled());
  await costs.getByRole('button', { name: /Apri scontrino in posizione 5/ }).click();
  await page.getByRole('button', { name: 'Chiudi dettaglio', exact: true }).click();

  const habit = await go(page, 'Una spesa che ritorna', 'habit');
  const dial = habit.getByRole('slider', { name: 'Stima il numero di volte' });
  await dial.press('ArrowRight');
  assert.equal(await dial.getAttribute('aria-valuetext'), '11 volte');
  await shell.getByRole('button', { name: 'Scopri il numero', exact: true }).click();
  await habit.getByText('48 volte.', { exact: true }).waitFor();
  const recurring = await go(page, 'Spese più ricorrenti', 'recurring');
  await recurring.getByRole('button', { name: /Caffè e pranzo/ }).click();
  await page.getByRole('dialog', { name: 'Caffè e pranzo' }).getByText(/48 volte/).waitFor();
  await page.getByRole('button', { name: 'Chiudi dettaglio', exact: true }).click();

  const income = await go(page, 'Mesi con più entrate', 'incomeMonths');
  assert.equal(await income.getByRole('listitem').count(), 5);
  await income.getByRole('button', { name: 'Mese per mese', exact: true }).click();
  assert.equal(await income.getByRole('button', { name: 'Dicembre', exact: true }).count(), 0);
  await income.getByRole('button', { name: 'Novembre', exact: true }).click();
  assert.match(await income.getByRole('slider').getAttribute('aria-valuetext'), /^Novembre/);
  await income.getByRole('button', { name: 'Vedi le entrate di novembre' }).click();
  await page.getByRole('dialog', { name: 'Entrate di novembre' }).getByRole('button', { name: /Stipendio/ }).waitFor();
  await page.getByRole('button', { name: 'Chiudi dettaglio', exact: true }).click();
  await (await go(page, 'Investimenti', 'investment')).getByText('Versati', { exact: true }).waitFor();

  const summary = await go(page, 'Riepilogo', 'summary');
  const card = summary.getByRole('figure', { name: 'Anteprima dell’immagine' });
  assert.doesNotMatch(await card.innerText(), /€/);
  await summary.getByRole('checkbox', { name: 'Includi gli importi nell’immagine' }).check();
  assert.match(await card.innerText(), /€/);
  await shell.getByRole('button', { name: 'Ricomincia', exact: true }).click();
  await shell.locator('[data-wrapped-panel="cover"]').waitFor();
  const replay = await go(page, 'Riepilogo', 'summary');
  assert.doesNotMatch(await card.innerText(), /€/);
  await replay.getByRole('button', { name: 'Imposta l’obiettivo 2027', exact: true }).click();
  await shell.getByRole('button', { name: 'Imposta obiettivo', exact: true }).click();
  await shell.getByText('Obiettivo impostato', { exact: false }).waitFor();
  await page.keyboard.press('Escape');
  await shell.waitFor({ state: 'detached' });
  assert.equal(await page.locator('#preview-plan-writes').innerText(), '1');
  assert.deepEqual(errors, []);
  await page.close();

  const mobile = await openWrapped('theme=light&noInvest&wrappedSpending=unbroken', {
    viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
  });
  await mobile.getByRole('button', { name: 'Capitoli', exact: true }).click();
  const menu = mobile.getByRole('dialog', { name: 'Capitoli di Sunny Wrapped' });
  assert.equal(await menu.getByRole('button', { name: 'Investimenti', exact: true }).count(), 0);
  await menu.getByRole('button', { name: 'Macroaree', exact: true }).click();
  const mobileMacro = mobile.locator('[data-wrapped-panel="macro"]');
  assert.equal(await mobileMacro.evaluate(node => getComputedStyle(node).animationName), 'none');
  assert.ok(await mobile.locator('.we-viewport').evaluate(node => node.scrollWidth <= node.clientWidth));
  const footer = await mobile.locator('.we-primary').boundingBox();
  assert.ok(footer && footer.y >= 0 && footer.y + footer.height <= 568);
  await mobile.close();
  console.log('PASS Wrapped: macro → movimento, quiz, scontrini, ghiera, entrate, investimenti, replay, obiettivo e formato 320 px.');
} finally {
  await browser.close();
}
