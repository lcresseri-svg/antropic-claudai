import assert from 'node:assert/strict';
import { chromium, browserOptions } from './browser.mjs';
import { wrappedChapter, wrappedChapters } from './wrapped-preview-navigation.mjs';

const browser = await chromium.launch(browserOptions);
const preview = 'http://127.0.0.1:4177/ui-preview/index.html';

async function openWrapped(params, options = {}) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, ...options });
  page.setDefaultTimeout(7500);
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.clock.setFixedTime(new Date('2026-12-22T10:00:00Z'));
  await page.goto(`${preview}?ui=3&${params}`);
  await page.evaluate(() => {
    for (const [media, content] of [['dark', '#090909'], ['light', '#FCFAF5']]) {
      const tag = document.createElement('meta');
      tag.name = 'theme-color'; tag.media = `(prefers-color-scheme: ${media})`; tag.content = content;
      document.head.append(tag);
    }
  });
  await page.getByRole('button', { name: 'Wrapped test', exact: true }).click();
  await page.locator('[data-wrapped-panel="cover"]').waitFor();
  return page;
}


try {
  const page = await openWrapped('theme=dark&wrappedSpending=rich&wrappedPastGoal');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const shell = page.locator('dialog.wrapped-shell');
  assert.doesNotMatch(await shell.locator('.we-header').innerText(), /\d+\s*\/\s*\d+/);
  assert.equal(await shell.locator('[data-wrapped-panel="cover"]').evaluate(node => getComputedStyle(node.querySelector('.we-scene')).animationName), 'we-enter');
  assert.equal(await shell.locator('.we-progress, .we-footer').count(), 0);
  assert.equal(await shell.getByRole('button', { name: 'Capitoli', exact: true }).count(), 0);
  const feed = shell.getByRole('region', { name: 'Retrospettiva scorrevole' });
  assert.equal(await feed.evaluate(node => getComputedStyle(node).scrollSnapType), 'y mandatory');
  await feed.hover();
  await page.mouse.wheel(0, 670);
  const macroPrompt = shell.locator('[data-wrapped-panel="macro-prompt"][aria-current="true"]');
  await macroPrompt.waitFor();
  assert.doesNotMatch(await macroPrompt.innerText(), /[%€]/);
  await macroPrompt.getByRole('button', { name: /Casa e quotidianità/ }).click();
  const macroAnswer = shell.locator('[data-wrapped-panel="macro-answer"][aria-current="true"]');
  await macroAnswer.waitFor();
  assert.match(await macroAnswer.innerText(), /%/);
  assert.equal(await macroAnswer.getByRole('listitem').count(), 0);
  await feed.press('ArrowDown');
  const macros = shell.locator('[data-wrapped-panel="macro"][aria-current="true"]');
  await macros.getByRole('listitem').first().waitFor();
  assert.equal(await macros.getByRole('button').count(), 0);
  assert.doesNotMatch(await macros.innerText(), /Affitto|€/);

  const categoryPrompt = await wrappedChapter(page, 'category-prompt');
  await categoryPrompt.getByRole('button', { name: 'Casa', exact: true }).click();
  const categoryAnswer = shell.locator('[data-wrapped-panel="category-answer"][aria-current="true"]');
  await categoryAnswer.getByRole('heading', { name: 'Casa', exact: true }).waitFor();
  assert.match(await categoryAnswer.innerText(), /Ci hai preso/);
  const category = await wrappedChapter(page, 'category');
  assert.equal(await category.getByRole('listitem').count(), 5);

  await category.getByRole('button', { name: /^01 Casa / }).click();
  await page.getByRole('dialog', { name: 'Casa', exact: true }).getByRole('button', { name: /Affitto/ }).first().click();
  await page.getByRole('dialog', { name: 'Affitto', exact: true }).getByRole('heading', { name: 'Affitto' }).waitFor();
  await page.getByRole('button', { name: '‹ Indietro', exact: true }).click();
  assert.ok(await page.getByRole('dialog', { name: 'Casa', exact: true }).isVisible());
  await page.keyboard.press('Escape');
  assert.ok(await category.isVisible());

  const first = await wrappedChapter(page, 'first');
  await first.getByRole('button', { name: /Gira lo scontrino/ }).click();
  assert.equal(await first.locator('.we-flip').getAttribute('data-turned'), 'true');
  await first.getByRole('heading', { name: 'Affitto', exact: true }).waitFor();
  const largest = await wrappedChapter(page, 'largest');
  await largest.getByRole('heading', { name: 'Quel viaggio speciale' }).waitFor();

  const costs = await wrappedChapter(page, 'costs');
  assert.equal(await costs.locator('.we-receipt').count(), 5);
  for (let i = 0; i < 4; i++) await costs.getByRole('button', { name: 'Scontrino successivo', exact: true }).click();
  assert.ok(await costs.getByRole('button', { name: 'Scontrino successivo', exact: true }).isDisabled());
  await costs.getByRole('button', { name: /Apri scontrino in posizione 5/ }).click();
  await page.getByRole('button', { name: 'Chiudi dettaglio', exact: true }).click();

  const habit = await wrappedChapter(page, 'habit');
  const dial = habit.getByRole('slider', { name: 'Stima il numero di volte' });
  await dial.press('ArrowRight');
  assert.equal(await dial.getAttribute('aria-valuetext'), '11 volte');
  await dial.press('End');
  const box = await habit.locator('.we-dial').boundingBox();
  const point = angle => {
    const radians = angle * Math.PI / 180;
    return [box.x + box.width / 2 + Math.sin(radians) * box.width * .4,
      box.y + box.height / 2 - Math.cos(radians) * box.height * .4];
  };
  await page.mouse.move(...point(135));
  await page.mouse.down();
  for (const angle of [155, 175, -175, -155]) await page.mouse.move(...point(angle));
  await page.mouse.up();
  assert.equal(await dial.inputValue(), await dial.getAttribute('max'));
  await habit.getByRole('button', { name: 'Diminuisci la stima di uno' }).click();
  assert.equal(Number(await dial.inputValue()), Number(await dial.getAttribute('max')) - 1);
  await shell.getByRole('button', { name: 'Scopri il numero', exact: true }).click();
  await habit.getByText('48 volte.', { exact: true }).waitFor();
  const recurring = await wrappedChapter(page, 'recurring');
  await recurring.getByRole('button', { name: /Caffè e pranzo/ }).click();
  await page.getByRole('dialog', { name: 'Caffè e pranzo' }).getByText(/48 volte/).waitFor();
  await page.getByRole('button', { name: 'Chiudi dettaglio', exact: true }).click();

  const income = await wrappedChapter(page, 'incomeMonths');
  assert.equal(await income.getByRole('listitem').count(), 5);
  await income.getByRole('button', { name: 'Mese per mese', exact: true }).click();
  assert.equal(await income.getByRole('button', { name: 'Dicembre', exact: true }).count(), 0);
  await income.getByRole('button', { name: 'Novembre', exact: true }).click();
  assert.match(await income.getByRole('slider').getAttribute('aria-valuetext'), /^Novembre/);
  await income.getByRole('button', { name: 'Vedi le entrate di novembre' }).click();
  await page.getByRole('dialog', { name: 'Entrate di novembre' }).getByRole('button', { name: /Stipendio/ }).waitFor();
  await page.getByRole('button', { name: 'Chiudi dettaglio', exact: true }).click();
  await (await wrappedChapter(page, 'investment')).getByText('Versati', { exact: true }).waitFor();

  const summary = await wrappedChapter(page, 'summary');
  await summary.getByText('Nel Wrapped 2025 avevi scelto', { exact: false }).waitFor();
  assert.match(await summary.innerText(), /225,00\s+€ al mese/);
  const card = summary.getByRole('figure', { name: 'Anteprima dell’immagine' });
  assert.doesNotMatch(await card.innerText(), /€/);
  await summary.getByRole('checkbox', { name: 'Includi gli importi nell’immagine' }).check();
  assert.match(await card.innerText(), /€/);
  await shell.getByRole('button', { name: 'Ricomincia', exact: true }).click();
  await shell.locator('[data-wrapped-panel="cover"][aria-current="true"]').waitFor();
  const replay = await wrappedChapter(page, 'summary');
  assert.doesNotMatch(await card.innerText(), /€/);
  await replay.getByRole('button', { name: 'Imposta l’obiettivo 2027', exact: true }).click();
  const goal = shell.locator('[data-wrapped-panel="goal"][aria-current="true"]');
  assert.equal((await wrappedChapters(page)).at(-1), 'goal');
  await goal.getByRole('heading', { name: 'Quanto vuoi mettere da parte?' }).waitFor();
  await goal.getByRole('button', { name: 'Aggiungi 50 euro' }).click();
  await goal.getByRole('button', { name: 'Imposta obiettivo', exact: true }).click();
  await goal.getByRole('status').getByText(/Obiettivo impostato/).waitFor();
  await page.keyboard.press('Escape');
  await shell.waitFor({ state: 'detached' });
  assert.equal(await page.locator('#preview-plan-writes').innerText(), '1');
  assert.match(await page.locator('#preview-plan-writes').getAttribute('data-months'), /2027-01/);
  await page.getByRole('button', { name: 'Wrapped test', exact: true }).click();
  await (await wrappedChapter(page, 'goal')).getByRole('status').getByText(/Obiettivo impostato/).waitFor();
  assert.deepEqual(errors, []);
  await page.close();

  const mobile = await openWrapped('theme=light&noInvest&wrappedSpending=unbroken', {
    viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
  });
  const tags = mobile.locator('meta[name="theme-color"]');
  assert.deepEqual(await tags.evaluateAll(nodes => nodes.map(node => node.content)), ['#f7eed8', '#f7eed8']);
  const touch = await mobile.context().newCDPSession(mobile);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 148, y: 465 }] });
  for (const y of [435, 395, 350, 305, 255, 205, 155, 106]) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 148, y }] });
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await mobile.locator('[data-wrapped-panel="macro-prompt"][aria-current="true"]').waitFor();
  assert.deepEqual(await tags.evaluateAll(nodes => nodes.map(node => node.content)), ['#f7eed8', '#f7eed8']);
  assert.ok(!(await wrappedChapters(mobile)).includes('investment'));
  const mobileMacro = await wrappedChapter(mobile, 'macro');
  assert.equal(await mobileMacro.evaluate(node => getComputedStyle(node.querySelector('.we-scene')).animationName), 'none');
  assert.ok(await mobile.locator('.we-viewport').evaluate(node => node.scrollWidth <= node.clientWidth));
  const close = await mobile.getByRole('button', { name: 'Chiudi Wrapped' }).boundingBox();
  assert.ok(close && close.y >= 0 && close.y + close.height <= 568);
  await mobile.getByRole('button', { name: 'Chiudi Wrapped' }).click();
  await mobile.locator('.wrapped-shell').waitFor({ state: 'detached' });
  assert.deepEqual(await tags.evaluateAll(nodes => nodes.map(node => node.content)), ['#090909', '#FCFAF5']);
  await mobile.close();
  console.log('PASS Wrapped: macro → movimento, quiz, scontrini, ghiera, entrate, investimenti, replay, obiettivo e formato 320 px.');
} finally {
  await browser.close();
}
