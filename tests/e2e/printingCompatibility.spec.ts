import { expect, test } from '@playwright/test';
import { gotoCrmRoute, setupMockCrm } from './helpers/mockApi';

test('Владелец открывает конструктор, получает PDF и возвращается к шаблону', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.name));
  await page.setViewportSize({ width: 1366, height: 900 });
  await setupMockCrm(page, { role: 'owner' });
  await gotoCrmRoute(page, '/printing');
  await page.getByRole('tab', { name: 'Визуальный конструктор' }).click();
  const editor = page.getByTestId('template-designer');
  await expect(editor.locator('button').first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('Ошибка редактора', { exact: true })).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: testInfo.outputPath('template-designer.png'), animations: 'disabled' });
  await page.getByText('Предпросмотр PDF', { exact: true }).click();
  const frame = page.getByTitle('Живой предпросмотр PDF');
  await expect(frame).toHaveAttribute('src', /^blob:/, { timeout: 15000 });
  const signature = await frame.evaluate(async node => {
    const file = await fetch((node as HTMLIFrameElement).src);
    const data = await file.blob();
    return [data.type, await data.slice(0, 5).text()];
  });
  expect(signature).toEqual(['application/pdf', '%PDF-']);
  await page.getByText('Конструктор', { exact: true }).click();
  await expect(editor.locator('button').first()).toBeVisible();
  expect(errors).toEqual([]);
});

for (const [width, height] of [[1024, 768], [1366, 768], [1920, 1080]]) {
  test('Панель масштаба не перекрывает QR-код после вписывания при ' + width + ' px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await setupMockCrm(page, { role: 'owner' });
    await gotoCrmRoute(page, '/printing');
    await page.getByRole('tab', { name: 'Визуальный конструктор' }).click();
    const editor = page.getByTestId('template-designer');
    const qr = editor.locator('[title="qr_code"]').first();
    const toolbar = editor.locator('.pdfme-ui-control-bar');
    await expect(qr).toBeVisible({ timeout: 15000 });
    await expect(toolbar).toBeVisible();

    async function checkFit() {
      await expect.poll(async () => {
        const [code, control] = await Promise.all([qr.boundingBox(), toolbar.boundingBox()]);
        if (!code || !control) return false;
        return code.width > 0 && code.height > 0 && code.y + code.height <= control.y;
      }).toBe(true);
    }

    await checkFit();
    const initialSize = await qr.evaluate(el => el.getBoundingClientRect().width);
    await page.getByRole('button', { name: 'Уменьшить масштаб', exact: true }).first().click();
    await expect.poll(() => qr.evaluate(el => el.getBoundingClientRect().width)).toBeLessThan(initialSize - 1);
    await page.getByRole('button', { name: 'Вписать в экран', exact: true }).click();
    await expect.poll(() => qr.evaluate(el => el.getBoundingClientRect().width)).toBeCloseTo(initialSize, 0);
    await checkFit();
    await page.screenshot({ path: testInfo.outputPath('template-designer-' + width + '.png'), fullPage: true, animations: 'disabled' });
  });
}
