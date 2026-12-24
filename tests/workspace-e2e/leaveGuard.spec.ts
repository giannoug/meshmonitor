/**
 * Back with the cursor still in a field (#6365). Back moves no focus, so the
 * leave guard's sheet takes it from the field, and only a real browser shows
 * whether that blur saves the value the sheet is asking about.
 */
import { expect, test, type Request } from '@playwright/test';
import { BOARDS } from './boards';
import { routeFixtures } from './fixtureRoutes';

for (const c of [
  { board: 'r4-server-general', from: '/server/general', path: '/server/backup', label: 'Maximum Backups to Keep' },
  { board: '13-04-map-prefs', from: '/preferences/language', path: '/preferences/map', label: 'Map Click Zoom Gate' },
]) test(`${c.path}: Back asks, saves nothing, and Discard goes back`, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await routeFixtures(page, BOARDS.find((b) => b.id === c.board)!.fixtures);
  const saves: string[] = [];
  page.on('request', (r: Request) => { if (r.method() !== 'GET' && new URL(r.url()).pathname.endsWith('/api/settings')) saves.push(r.postData() ?? ''); });
  await page.goto(c.from);
  await page.locator(`a[href$="${c.path}"]`).first().click();
  const field = page.getByLabel(c.label);
  const entries = () => page.evaluate(() => window.history.length);
  const before = await entries();
  await field.fill('9');
  await expect(field).toBeFocused();
  // The guard puts its own history entry on top once the page has rendered the edit.
  await expect.poll(entries).toBe(before + 1);
  const sheet = page.getByRole('dialog', { name: 'Discard unsaved changes?' });

  await page.goBack();
  await expect(sheet).toContainText(c.label);
  // Long enough for a blur's save to have gone out and closed the sheet.
  await page.waitForTimeout(500);
  await expect(sheet).toBeVisible();
  expect(saves).toEqual([]);

  await sheet.getByRole('button', { name: 'Keep editing' }).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('9');
  expect(saves).toEqual([]);

  await page.goBack();
  await sheet.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page).toHaveURL(new RegExp(`${c.from}$`));
  expect(saves).toEqual([]);
});
