import * as fs from 'node:fs';
import * as path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { listPrintTemplatesSync } from '../../src/api/printTemplates';
import { buildDefaultPrintTemplates } from '../../src/features/printing/presets';
import {
  applyCrmBackup,
  buildCrmBackupPayload,
} from '../../src/features/settings/configBackupService';
import { computeShiftDrawerSummary } from '../../src/features/shifts/cashOutService';
import { calculateReceiptTotals } from '../../src/validators/sale.schema';

function walkFiles(dir: string, exts: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, exts));
    } else if (exts.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out.sort();
}

describe('Final 10-Pillar System Polish Invariants', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('enforces closeOnClickOutside={false} and fullScreen on 100% of <Modal> instances across src/', () => {
    const srcRoot = path.resolve(__dirname, '../../src');
    const tsxFiles = walkFiles(srcRoot, new Set(['.tsx']));
    const missingClose: string[] = [];
    const missingFullScreen: string[] = [];

    for (const file of tsxFiles) {
      const lines = fs.readFileSync(file, 'utf-8').split('\n');
      lines.forEach((line, idx) => {
        if (/<Modal\b/.test(line)) {
          const windowChunk = lines.slice(idx, idx + 24).join('\n');
          const rel = path.relative(srcRoot, file) + ':' + (idx + 1);
          if (!windowChunk.includes('closeOnClickOutside={false}')) {
            missingClose.push(rel);
          }
          if (!windowChunk.includes('fullScreen=')) {
            missingFullScreen.push(rel);
          }
        }
      });
    }

    expect(missingClose).toEqual([]);
    expect(missingFullScreen).toEqual([]);
  });

  it('enforces strict code hygiene: zero @ts-ignore/@ts-expect-error, zero console.log/debug, zero empty catch {}, and zero installment text in src/', () => {
    const srcRoot = path.resolve(__dirname, '../../src');
    const allSrcFiles = walkFiles(srcRoot, new Set(['.ts', '.tsx']));
    const violations: string[] = [];

    for (const file of allSrcFiles) {
      const rel = path.relative(srcRoot, file);
      const text = fs.readFileSync(file, 'utf-8');
      if (/@ts-(?:ignore|expect-error)/.test(text)) {
        violations.push(`${rel}: contains @ts-ignore/@ts-expect-error`);
      }
      if (/\bconsole\.(?:log|debug)\s*\(/.test(text)) {
        violations.push(`${rel}: contains console.log/debug`);
      }
      if (/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(text)) {
        violations.push(`${rel}: contains empty catch {}`);
      }
      if (rel !== 'api/printTemplates.ts' && /рассрочк/i.test(text)) {
        violations.push(`${rel}: contains prohibited installment ('рассрочка') text`);
      }
    }

    expect(violations).toEqual([]);
  });

  it('contains zero installment mentions in factory print templates and scrubs legacy cached preset text', () => {
    const defaults = buildDefaultPrintTemplates();
    expect(JSON.stringify(defaults)).not.toMatch(/рассрочк/i);

    const legacy = defaults.map((tpl, idx) =>
      idx === 1
        ? {
            ...tpl,
            schema: JSON.parse(
              JSON.stringify(tpl.schema).replace(
                'Официальная проверка · Trade-In · Гарантия магазина',
                'Официальная проверка · Trade-In · Рассрочка · Гарантия магазина',
              ),
            ),
          }
        : tpl,
    );
    window.localStorage.setItem('icase_print_templates_v1', JSON.stringify(legacy));
    const loaded = listPrintTemplatesSync();
    expect(JSON.stringify(loaded)).not.toMatch(/рассрочк/i);
  });

  it('clamps POS Trade-In deduction so total never goes negative or produces NaN', () => {
    const totals = calculateReceiptTotals({
      items: [
        {
          lineId: '1',
          kind: 'product',
          isCustom: false,
          productId: 'p1',
          unitId: 'u1',
          name: 'iPhone 15 128GB',
          imei: '356914189999776',
          serialNo: '',
          trackSerial: true,
          maxQty: 1,
          qty: 1,
          basePrice: 60000,
          price: 60000,
          discount: 0,
          discountMode: 'rub',
          discountInput: 0,
          comment: '',
          cost: null,
        },
      ],
      tradeIn: {
        enabled: true,
        device: 'iPhone 16 Pro Max 512GB',
        imei: '356914189999776',
        amount: 95000,
      },
      prepaidDeposit: 10000,
      paymentMode: 'cash',
      cashReceived: '',
      splitCash: 0,
      splitCard: 0,
      splitSbp: 0,
    });

    expect(totals.totalKopeks).toBe(0);
    expect(Number.isNaN(totals.totalKopeks)).toBe(false);
    expect(Number.isNaN(totals.changeKopeks)).toBe(false);
  });

  it('computes unified cash-in-drawer formula (open + cashSales + cashIn - refunds - encashment - expenses)', () => {
    const summary = computeShiftDrawerSummary(
      {
        id: 'shift-1',
        num: 'S-101',
        pointId: 'pt-1',
        pointName: 'ТЦ Союз',
        openedBy: 'st-1',
        openedByName: 'Иван',
        status: 'open',
        openedAt: '2026-12-26T09:00:00Z',
        closedAt: null,
        openCash: 5000,
        expectedCash: 0,
        metrics: {
          receiptsCount: 3,
          revenueTotal: 100000,
          averageCheck: 32000,
          cashSales: 50000,
          cardSales: 40000,
          sbpSales: 10000,
          cashInTotal: 2000,
          cashOutTotal: 11500,
          refundsTotal: 4000,
          cashRefundsTotal: 4000,
          tradeInTotal: 0,
          expectedCashInDrawer: 0,
        },
        manualOps: [],
      },
      [
        {
          id: 'op-1',
          opCode: 'CO-AAA111',
          shiftId: 'shift-1',
          locationId: 'pt-1',
          type: 'encashment',
          category: 'encashment',
          categoryLabel: 'Инкассация',
          amount: 10000,
          comment: 'В сейф',
          staffId: 'st-1',
          staffName: 'Иван',
          createdAt: '2026-12-26T12:00:00Z',
        },
        {
          id: 'op-2',
          opCode: 'CO-BBB222',
          shiftId: 'shift-1',
          locationId: 'pt-1',
          type: 'expense',
          category: 'consumables',
          categoryLabel: 'Расходники / пакеты',
          amount: 1500,
          comment: 'Пакеты',
          staffId: 'st-1',
          staffName: 'Иван',
          createdAt: '2026-12-26T13:00:00Z',
        },
      ],
      'pt-1',
    );

    // 5000 (открытие) + 50000 (нал продажи) + 2000 (внесения) - 4000 (возвраты) - 10000 (инкассация) - 1500 (хозрасходы) = 41500
    expect(summary.currentCashInDrawer).toBe(41500);
    expect(summary.encashmentTotal).toBe(10000);
    expect(summary.expensesTotal).toBe(1500);
  });

  it('backs up and restores persisted crm_page_* UI preferences alongside core config sections', () => {
    window.localStorage.setItem('crm_page_stock_tab', JSON.stringify('services'));
    window.localStorage.setItem('crm_page_pos_quick_filter', JSON.stringify('accessories'));

    const payload = buildCrmBackupPayload({ includeSecrets: false });
    expect(payload.sections.uiPreferences).toEqual({
      crm_page_stock_tab: JSON.stringify('services'),
      crm_page_pos_quick_filter: JSON.stringify('accessories'),
    });

    window.localStorage.clear();
    applyCrmBackup(payload, 'replace');
    expect(window.localStorage.getItem('crm_page_stock_tab')).toBe(JSON.stringify('services'));
    expect(window.localStorage.getItem('crm_page_pos_quick_filter')).toBe(
      JSON.stringify('accessories'),
    );
  });
});
