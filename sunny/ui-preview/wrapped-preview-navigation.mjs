export async function wrappedChapters(page) {
  return page.locator('[data-wrapped-panel]').evaluateAll(nodes => nodes.map(node => node.dataset.wrappedPanel));
}

export async function wrappedChapter(page, id) {
  const panel = page.locator(`[data-wrapped-panel="${id}"]`);
  await panel.evaluate(async node => {
    const feed = node.parentElement;
    // Jump to an arbitrary fixture chapter without consuming the snap stops
    // reserved for real gestures. Keep the viewport at that reel on restore.
    feed.style.scrollSnapType = 'none';
    feed.scrollTo({ top: node.offsetTop, behavior: 'instant' });
    await new Promise(resolve => requestAnimationFrame(resolve));
    feed.style.removeProperty('scroll-snap-type');
  });
  await panel.and(page.locator('[aria-current="true"]')).waitFor();
  return panel;
}
