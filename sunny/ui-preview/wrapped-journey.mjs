import assert from 'node:assert/strict';
import { chromium, browserOptions } from './browser.mjs';

const browser = await chromium.launch(browserOptions);
const preview = 'http://127.0.0.1:4177/ui-preview/index.html';

async function openWrapped(params, options = {}) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, ...options });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.clock.install({ time: new Date('2026-12-22T10:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-22T10:00:01Z'));
  await page.goto(`${preview}?ui=3&${params}`);
  await page.getByRole('button', { name: 'Wrapped test', exact: true }).click();
  await page.locator('[data-wrapped-feed]').waitFor({ timeout: 5000 });
  return page;
}

async function visibleChapter(feed, id) {
  await feed.locator(`[data-wrapped-panel="${id}"][aria-current="true"]`).waitFor();
}

async function checkCover(feed) {
  const cover = feed.locator('[data-wrapped-story="cover"]');
  assert.equal((await cover.innerText()).replace(/\s+/g, ' ').trim(),
    'Sunny Wrapped 2026 Anche noi l’abbiamo fatto. Scorri per continuare ↓');
  assert.ok(await cover.evaluate(node => {
    const frame = node.querySelector('.wrapped-feed-frame');
    const hint = node.querySelector('.wrapped-feed-hint');
    return frame.offsetWidth === node.clientWidth
      && getComputedStyle(frame).paddingInlineStart === '0px'
      && node.clientHeight === node.parentElement.clientHeight
      && hint.getBoundingClientRect().bottom <= node.parentElement.getBoundingClientRect().bottom + 1;
  }), 'the cover artwork and swipe hint fill a single screen');
}

try {
  const page = await openWrapped('theme=dark&wrappedSpending=rich');
  const shell = page.locator('.wrapped-shell');
  const feed = shell.locator('[data-wrapped-feed]');
  const header = shell.locator('header');
  assert.equal((await header.textContent()).trim(), 'Sunny Wrapped');
  assert.ok(await header.evaluate(node => {
    const style = getComputedStyle(node);
    return style.borderBottomWidth === '0px' && style.backgroundColor === 'rgba(0, 0, 0, 0)'
      && node.getBoundingClientRect().top === node.nextElementSibling.getBoundingClientRect().top;
  }), 'brand and close overlay the same canvas as the cover');
  assert.equal(await header.getByRole('button', { name: 'Chiudi', exact: true }).count(), 1);
  const chapters = feed.locator('[data-wrapped-story]');
  const ids = await chapters.evaluateAll(nodes => nodes.map(node => node.dataset.wrappedStory));
  const panels = await feed.locator('[data-wrapped-panel]').evaluateAll(nodes => nodes.map(node => node.dataset.wrappedPanel));
  assert.deepEqual(panels, ['cover', ...ids.slice(1).flatMap(id => [`${id}-question`, id]), 'summary']);
  const isSeen = () => Object.keys(localStorage).some(key =>
    key.startsWith('sunny:wrapped:seen:') && localStorage.getItem(key) === '1',
  );
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ['expense', 'income', 'invested', 'count', 'macroAreas', 'topCategory', 'largest', 'frequentExpense']) {
    assert.ok(ids.includes(id), `Capitolo mancante: ${id}`);
  }
  assert.equal(await shell.getByRole('button', { name: /^(Avanti|Indietro|Metti in pausa)$/ }).count(), 0);
  await page.clock.runFor(45000);
  await visibleChapter(feed, 'cover');
  await checkCover(feed);
  assert.equal(await page.evaluate(isSeen), false);
  await feed.hover();
  await page.mouse.wheel(0, 600);
  await visibleChapter(feed, `${ids[1]}-question`);
  await page.mouse.wheel(0, -600);
  await visibleChapter(feed, 'cover');
  await feed.press('PageDown');
  await visibleChapter(feed, `${ids[1]}-question`);

  const habit = feed.locator('[data-wrapped-question="frequentExpense"]');
  const habitAnswer = feed.locator('[data-wrapped-story="frequentExpense"]');
  await habit.getByRole('heading', { name: /Quante volte/ }).waitFor({ timeout: 3000 });
  assert.equal(await habit.getByText('480,00 €', { exact: false }).count(), 0);
  await habit.getByRole('button', { name: '38 volte', exact: true }).click();
  assert.match(await habit.getByRole('status').innerText(), /Un attimo/);
  await habitAnswer.evaluate(node => node.scrollIntoView({ block: 'start' }));
  await visibleChapter(feed, 'frequentExpense');
  assert.equal(await habitAnswer.locator('.wrapped-ticket').count(), 0);
  await page.clock.runFor(1300);
  assert.match(await habit.getByRole('status').innerText(), /memoria/);
  assert.doesNotMatch(await habit.getByRole('status').innerText(), /48/);
  assert.equal(await habitAnswer.locator('.wrapped-ticket').count(), 1);
  assert.equal(await habitAnswer.getByText('48', { exact: true }).count(), 1);

  const category = feed.locator('[data-wrapped-question="topCategory"]');
  await category.evaluate(node => node.scrollIntoView({ block: 'start' }));
  await category.getByRole('heading', { name: 'Dove hai speso di più?', exact: true }).waitFor();
  await category.getByRole('button', { name: 'Casa', exact: true }).click();
  assert.match(await category.getByRole('status').innerText(), /Un attimo/);
  await page.clock.runFor(1300);
  assert.equal(await category.getByRole('status').innerText(), 'Bravo, ti conosci bene.');
  assert.equal(await category.getByRole('button', { name: 'Casa', exact: true }).getAttribute('aria-pressed'), 'true');

  const peak = feed.locator('[data-wrapped-question="peakMonth"]');
  await peak.evaluate(node => node.scrollIntoView({ block: 'start' }));
  await peak.getByText('Scorri per la risposta', { exact: false }).waitFor();
  const peakAnswer = feed.locator('[data-wrapped-story="peakMonth"]');
  await peakAnswer.evaluate(node => node.scrollIntoView({ block: 'start' }));
  await visibleChapter(feed, 'peakMonth');
  await peakAnswer.getByRole('heading', { name: 'Marzo', exact: true }).waitFor();

  const summary = feed.locator('[data-wrapped-summary]');
  await summary.evaluate(node => node.scrollIntoView({ block: 'start' }));
  await feed.locator('[data-wrapped-summary][aria-current="true"]').waitFor();
  assert.equal((await header.textContent()).trim(), 'Sunny Wrapped');
  assert.equal(await page.evaluate(isSeen), true);
  const card = summary.getByRole('figure', { name: 'Anteprima dell’immagine' });
  const showAmounts = summary.getByRole('checkbox', { name: 'Includi gli importi nell’immagine' });
  assert.doesNotMatch(await card.innerText(), /€/);
  await showAmounts.check();
  assert.match(await card.innerText(), /€/);
  await summary.getByRole('button', { name: 'Torna all’inizio' }).click();
  await visibleChapter(feed, 'cover');
  assert.equal(await feed.evaluate(node => node === document.activeElement), true);
  assert.doesNotMatch(await card.innerText(), /€/);
  assert.equal(await habit.getByRole('heading', { name: /Quante volte/ }).count(), 1);
  assert.equal(await habit.getByRole('button', { name: '38 volte', exact: true }).getAttribute('aria-pressed'), 'false');
  await summary.evaluate(node => node.scrollIntoView({ block: 'start' }));
  await summary.getByRole('button', { name: /Imposta l.obiettivo 2027/ }).click();
  await shell.getByRole('button', { name: 'Imposta obiettivo', exact: true }).click();
  await shell.getByText('Obiettivo impostato', { exact: false }).waitFor();
  await page.keyboard.press('Escape');
  await shell.waitFor({ state: 'detached' });
  const planWrites = page.locator('#preview-plan-writes');
  assert.equal(await planWrites.innerText(), '1');
  assert.ok((await planWrites.getAttribute('data-months')).split(',').includes('2027-01'));
  await page.close();

  const mobile = await openWrapped('theme=light&noInvest&wrappedSpending=planned', {
    viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce',
  });
  const mobileFeed = mobile.locator('[data-wrapped-feed]');
  await checkCover(mobileFeed);
  const mobileIds = await mobileFeed.locator('[data-wrapped-story]').evaluateAll(nodes => nodes.map(node => node.dataset.wrappedStory));
  assert.ok(mobileIds.includes('count'));
  assert.ok(!mobileIds.includes('invested'));
  assert.equal(await mobileFeed.locator('[data-wrapped-summary]').getByText('Investito', { exact: true }).count(), 0);
  assert.equal(await mobileFeed.evaluate(node => node.scrollWidth > node.clientWidth), false);
  const closedMonthQuiz = mobileFeed.locator('[data-wrapped-question="peakMonth"]');
  const closedMonthPlot = mobileFeed.locator('[data-wrapped-story="peakMonth"]').getByRole('list', { name: 'Uscite dei mesi conclusi' });
  assert.equal(await closedMonthQuiz.getByRole('button', { name: 'Dicembre', exact: true }).count(), 0);
  assert.equal(await closedMonthPlot.getByRole('listitem').count(), 11);
  assert.equal(await closedMonthPlot.getByRole('listitem', { name: /Dicembre/ }).count(), 0);
  assert.equal(await mobileFeed.getByText('Statistiche mensili fino a novembre.', { exact: true }).count(), 1);

  const touchClient = await mobile.context().newCDPSession(mobile);
  await touchClient.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 150, y: 475 }] });
  for (const y of [435, 385, 330, 275, 210, 145]) {
    await touchClient.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 150, y }] });
  }
  await touchClient.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await visibleChapter(mobileFeed, `${mobileIds[1]}-question`);
  const mobileQuestion = mobileFeed.locator('[data-wrapped-question][aria-current="true"]');
  assert.equal(await mobileQuestion.getByRole('button').count(), 3);
  assert.ok(await mobileQuestion.evaluate(node =>
    node.scrollWidth === node.clientWidth && node.clientHeight === node.parentElement.clientHeight));
  await mobileQuestion.getByRole('button').first().click();
  assert.doesNotMatch(await mobileQuestion.getByRole('status').innerText(), /Un attimo/);
  await mobile.close();
  console.log('PASS Wrapped: copertina continua, quiz e suspense, risposte a scorrimento, mesi conclusi, carta privata e obiettivo.');
} finally {
  await browser.close();
}
