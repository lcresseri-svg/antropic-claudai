export async function wrappedChapters(page) {
  await page.getByRole('button', { name: 'Capitoli', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Capitoli di Sunny Wrapped' });
  const ids = await menu.locator('[data-wrapped-chapter-link]').evaluateAll(nodes => nodes.map(node => node.dataset.wrappedChapterLink));
  await menu.getByRole('button', { name: 'Chiudi capitoli', exact: true }).click();
  return ids;
}

export async function wrappedChapter(page, id) {
  await page.getByRole('button', { name: 'Capitoli', exact: true }).click();
  await page.getByRole('dialog', { name: 'Capitoli di Sunny Wrapped' }).locator(`[data-wrapped-chapter-link="${id}"]`).click();
  const panel = page.locator(`[data-wrapped-panel="${id}"]`);
  await panel.waitFor();
  return panel;
}
