import { chromium, browserOptions } from './browser.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const output = process.env.SUNNY_EVIDENCE || '/workspace/ui3-wrapped';
const widths = (process.env.SUNNY_WIDTHS || '390').split(',').map(Number);
const report = [];
await mkdir(output, { recursive: true });
const browser = await chromium.launch(browserOptions);

async function collectPalette(shell) {
  return shell.evaluate(element => {
    const style = getComputedStyle(element);
    const rgb = name => style.getPropertyValue(name).trim().split(/\s+/).map(Number);
    const luminance = color => color.map(value => value / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
      .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
    const surfaces = [[255, 255, 255], [255, 244, 223], [248, 248, 250]];
    return {
      background: rgb('--c-bg'),
      paint: style.background,
      contrast: Object.fromEntries(['primary', 'secondary', 'tertiary', 'gold', 'green', 'red'].map(tone =>
        [tone, Math.min(...surfaces.map(surface => contrast(rgb(`--c-${tone}`), surface)))])),
    };
  });
}

async function capturePanel(page, shell, selector, filename, details) {
  const panel = shell.locator(selector);
  await panel.evaluate(element => element.scrollIntoView({ block: 'start' }));
  await shell.locator(`${selector}[aria-current="true"]`).waitFor();
  const styles = await panel.evaluate(element => {
    const style = getComputedStyle(element);
    return { background: style.background, color: style.color, font: style.font, border: style.border, radius: style.borderRadius };
  });
  await page.screenshot({ path: `${output}/${filename}.png`, animations: 'disabled' });
  report.push({ ...details, text: await panel.innerText(), styles });
  assert.equal(await panel.evaluate(element => element.scrollWidth > element.clientWidth), false);
}

try {
  for (const width of widths) {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
      await page.clock.setFixedTime(new Date('2026-10-12T10:00:00Z'));
      await page.goto(`http://127.0.0.1:4177/ui-preview/index.html?ui=${process.env.SUNNY_UI || '3'}&theme=${theme}`);
      await page.locator('#preview-writes').waitFor();
      // A closed editor must release modal ownership before Wrapped opens.
      await page.getByRole('button', { name: 'Apri editor test' }).click();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('[inert]').count(), 0);
      await page.evaluate(() => {
        history.pushState({}, '', '/wrapped/2026');
        dispatchEvent(new PopStateEvent('popstate'));
      });

      const shell = page.locator('.wrapped-shell');
      const feed = shell.locator('[data-wrapped-feed]');
      await feed.waitFor();
      const palette = await collectPalette(shell);
      assert.deepEqual(palette.background, theme === 'light' ? [255, 255, 255] : [9, 9, 9]);
      assert.ok(palette.paint.includes(theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(9, 9, 9)'));
      if (theme === 'light') {
        for (const [tone, ratio] of Object.entries(palette.contrast)) assert.ok(ratio >= 4.5, `${tone}: ${ratio}`);
      }

      const ids = await feed.locator('[data-wrapped-story]').evaluateAll(panels => panels.map(panel => panel.dataset.wrappedStory));
      assert.equal(ids[0], 'cover');
      for (const [index, id] of ids.entries()) {
        const filename = `${width}-${theme}-${String(index).padStart(2, '0')}`;
        await capturePanel(page, shell, `[data-wrapped-story="${id}"]`, filename, { width, theme, palette, step: index, id });
      }
      await capturePanel(page, shell, '[data-wrapped-summary]', `${width}-${theme}-summary`, { width, theme, palette, step: 'summary' });
      assert.equal(await feed.evaluate(element => element.scrollWidth > element.clientWidth), false);

      await shell.getByRole('button', { name: /Imposta l.obiettivo 2027/ }).click();
      await shell.getByRole('button', { name: 'Imposta obiettivo', exact: true }).waitFor();
      await page.screenshot({ path: `${output}/${width}-${theme}-goal.png`, animations: 'disabled' });
      const before = await shell.innerText();
      await shell.getByRole('button', { name: 'Aggiungi 50 euro', exact: true }).click();
      await shell.getByRole('button', { name: 'Togli 50 euro', exact: true }).click();
      assert.equal(await shell.innerText(), before);
      if (theme === 'light') {
        const cta = await shell.getByRole('button', { name: 'Imposta obiettivo', exact: true }).evaluate(element => ({
          color: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor,
        }));
        assert.deepEqual(cta, { color: 'rgb(36, 23, 4)', background: 'rgb(242, 196, 109)' });
      }
      assert.equal(await shell.evaluate(element => element.scrollWidth > element.clientWidth), false);
      await shell.getByRole('button', { name: 'Chiudi', exact: true }).click();
      await shell.waitFor({ state: 'detached' });
      assert.equal(await page.locator('[inert]').count(), 0);
      assert.equal(await page.locator('html').evaluate(element => element.classList.contains('light')), theme === 'light');
      await page.close();
    }
  }
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
  console.log('PASS Wrapped stories, summary, goal, close and editor cleanup');
} finally {
  await browser.close();
}
