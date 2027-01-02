import { readFile } from 'node:fs/promises';
import { PDFDocument } from '@pdfme/pdf-lib';
import { expect, it, vi } from 'vitest';
import { generateRawPdfBytesCore } from '../../src/services/printing/printEngineCore';

it('формирует две страницы с русским текстом и шрифтом CRM без обращения к принтеру', async () => {
  vi.stubGlobal('fetch', async (path: string) => {
    if (!/^\/fonts\/Montserrat-(Regular|Bold|Italic)\.ttf$/.test(path)) {
      throw new Error('В тесте разрешены только встроенные шрифты');
    }
    const data = await readFile('public' + path);
    return new Response(new Uint8Array(data));
  });
  try {
    const bytes = await generateRawPdfBytesCore({
      basePdf: { width: 58, height: 40, padding: [0, 0, 0, 0] },
      schemas: [[{
        name: 'model', type: 'text', position: { x: 2, y: 3 },
        width: 54, height: 18, fontName: 'Montserrat', fontSize: 10,
      }]],
    }, [{ model: 'Кабель 123,45 ₽' }, { model: 'Чехол 70 ₽' }]);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
    for (const page of pdf.getPages()) {
      expect(page.getWidth() * 25.4 / 72).toBeCloseTo(58, 1);
      expect(page.getHeight() * 25.4 / 72).toBeCloseTo(40, 1);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
