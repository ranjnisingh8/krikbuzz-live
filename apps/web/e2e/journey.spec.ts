import AxeBuilder from '@axe-core/playwright';
import { expect, open, signUp, test } from './fixtures.ts';

const figures = (page: import('@playwright/test').Page) => page.getByRole('region', { name: 'Score', exact: true }).locator('.figures');

test('anyone can watch: balls arrive without a reload', async ({ page, game }) => {
  await page.goto('/');
  await expect(figures(page)).toBeVisible();
  const before = await game.score();
  await game.bowl('four');
  await expect(figures(page).locator('strong')).toHaveText(`${before.runs + 4}/${before.wickets}`);
  await expect(page.getByRole('article', { name: 'Latest ball' })).toContainText('four');
  await expect(page.locator('[aria-live=polite][aria-atomic]')).toContainText('four. ');
  await game.bowl('wicket');
  await expect(figures(page).locator('strong')).toHaveText(`${before.runs + 4}/${before.wickets + 1}`);
  // The scorecard comes from the same balls.
  if (await page.getByRole('link', { name: 'Card', exact: true }).isVisible()) await open(page, 'Card');
  await expect(page.getByRole('region', { name: 'Scorecard' }).locator('tfoot')).toContainText(`${before.runs + 4}/${before.wickets + 1}`);
});

test('signing in continues the call, and points arrive when the over ends', async ({ page, game }) => {
  await game.finishOver();
  await page.goto('/');
  const card = page.getByRole('region', { name: 'Your call' }).first();
  await expect(card).toContainText('Closes with the next ball');
  await card.getByRole('button', { name: '0–5' }).click();
  await signUp(page, 'Meera');
  await expect(card.getByRole('button', { name: '0–5' })).toHaveAttribute('aria-pressed', 'true');
  await game.bowl('dot');
  await expect(card).toContainText('You called 0–5');
  await expect(card).toContainText('100%');
  await game.bowl('dot', 5);
  await open(page, 'Predict');
  const predict = page.getByRole('region', { name: 'Predict', exact: true });
  await expect(predict.locator('.ranks')).toContainText('Meera (you)');
  await expect(predict.locator('.calls')).toContainText('+10');
  // The buttons are where a fan looks for them, at every size.
  const next = predict.getByRole('region', { name: 'Next over' });
  await expect(next).toContainText('Predict over');
  await next.getByRole('button', { name: '6–10' }).click();
  await expect(next).toContainText('Prediction locked in');
  await expect(predict.locator('.calls li')).toHaveCount(2);
  // The session survives a reload.
  await page.reload();
  await expect(predict.locator('.calls')).toContainText('+10');
});

test('two fans chat; abuse is refused and stays in the box; markup stays text', async ({ page, browser, game }) => {
  const other = await browser.newPage({ baseURL: game.baseUrl });
  await Promise.all([page.goto('/#chat'), other.goto('/#chat')]);
  const box = page.getByLabel('Your message');
  await box.fill('great six');
  await box.press('Enter');
  await signUp(page, '<b>Ravi</b>');
  await expect(other.getByRole('list', { name: 'Messages' })).toContainText('great six');
  await expect(other.getByRole('list', { name: 'Messages' })).toContainText('<b>Ravi</b>');
  await expect(box).toHaveValue('');
  await box.fill('you are an idiot');
  await box.press('Enter');
  await expect(page.getByRole('region', { name: 'Chat' }).getByRole('alert')).not.toBeEmpty();
  await expect(box).toHaveValue('you are an idiot');
  await expect(other.getByRole('list', { name: 'Messages' })).not.toContainText('idiot');
  await other.close();
});

test('Ask answers from the scorecard and shows the balls behind it', async ({ page, game }) => {
  await game.bowl('six');
  await page.goto('/#ask');
  await page.getByRole('button', { name: 'What happened in the last over?' }).click();
  await signUp(page, 'Asha');
  const answers = page.getByRole('list', { name: 'Questions and answers' });
  await expect(answers.locator('.answered')).toBeVisible();
  await answers.getByText(/^Show .* behind this/).click();
  await expect(answers.locator('.evidence li').first()).toBeVisible();
});

test('an outage keeps the score on screen, and missed balls arrive afterwards', async ({ page, game }) => {
  await page.goto('/');
  await expect(figures(page)).toBeVisible();
  const before = await game.score();
  await game.stop();
  await expect(page.getByText('Reconnecting.')).toBeVisible();
  await expect(figures(page).locator('strong')).toHaveText(`${before.runs}/${before.wickets}`);
  await game.restart();
  await game.bowl('four', 2);
  await expect(figures(page).locator('strong')).toHaveText(`${before.runs + 8}/${before.wickets}`, { timeout: 15_000 });
  await expect(page.getByText('Reconnecting.')).toBeHidden();
});

test('newcomers get a new account first, and returning fans the sign-in form, which explains mistakes', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Account', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Create an account or sign in' }).press('Enter');
  await expect(page.getByRole('dialog', { name: 'Create an account' })).toBeVisible();
  await page.getByLabel('Email').fill('kabir');
  await page.getByLabel('Password').fill('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  for (const text of ['Enter a name.', 'Enter a full email address', 'Use at least 8 characters.']) await expect(page.getByText(text)).toBeVisible();
  await page.getByLabel('Email').fill('');
  await page.getByRole('button', { name: 'I already have an account' }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await dialog.getByLabel('Email').fill('nobody@example.com');
  await dialog.getByLabel('Password').fill('wrong-password');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('create one below');
  await dialog.getByRole('button', { name: 'New here? Create an account' }).click();
  await expect(page.getByLabel('Email')).toHaveValue('nobody@example.com');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Create an account or sign in' }).click();
  await signUp(page, 'Kabir');
  await page.getByRole('button', { name: 'Kabir' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Create an account or sign in' }).click();
  await expect(dialog).toBeVisible();
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`no accessibility faults or sideways scrolling, ${colorScheme}`, async ({ page, game, viewport }) => {
    for (const scenario of ['four', 'six', 'wide', 'wicket', 'noball', 'dot']) await game.bowl(scenario);
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('.feed .chip').first()).toBeVisible();
    for (const tab of ['Live', 'Card', 'Predict', 'Chat', 'Ask']) {
      const link = page.getByRole('link', { name: tab, exact: true });
      if (await link.isVisible()) await link.click();
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
      expect(violations.map((v) => `${tab}: ${v.id} ${v.nodes.map((n) => `${n.target} ${n.any[0]?.message ?? ''}`).join(' | ')}`)).toEqual([]);
      for (const width of [320, viewport!.width]) {
        await page.setViewportSize({ width, height: viewport!.height });
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${tab} at ${width}`).toBeLessThanOrEqual(0);
      }
    }
  });
}
