import { beforeEach, describe, expect, it } from 'vitest';
import type { CreatedSaleReceipt } from '../../src/api/types';
import { buildSaleReceiptMessengerText } from '../../src/components/pos/SaleSuccessModal';
import {
  addModuleCustomField,
  createDefaultCrmModuleConfig,
  evaluatePosSaleRules,
  formatPrintableCustomFields,
  loadModuleConfig,
  MODULE_CONFIG_STORAGE_KEY,
  normalizeCrmModuleConfig,
} from '../../src/core/config/moduleConfig';

describe('Конструктор правил без кода (No-Code Rules Engine)', () => {
  beforeEach(() => {
    window.localStorage.removeItem(MODULE_CONFIG_STORAGE_KEY);
  });

  it('requireCustomerOnSale блокирует закрытие чека без телефона и пропускает с корректным телефоном', () => {
    const blocked = evaluatePosSaleRules({
      logic: { requireCustomerOnSale: true, maxSellerDiscountPct: 0 },
      customerPhone: '',
      baseGrossKopeks: 5000000,
      totalMarkdownKopeks: 0,
      canBypassDiscountLimit: false,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toContain('телефон');

    const allowed = evaluatePosSaleRules({
      logic: { requireCustomerOnSale: true, maxSellerDiscountPct: 0 },
      customerPhone: '+7 (999) 123-45-67',
      baseGrossKopeks: 5000000,
      totalMarkdownKopeks: 0,
      canBypassDiscountLimit: false,
    });
    expect(allowed.allowed).toBe(true);
  });

  it('maxSellerDiscountPct ограничивает скидку продавца, но не мешает владельцу/админу', () => {
    const sellerOver = evaluatePosSaleRules({
      logic: { requireCustomerOnSale: false, maxSellerDiscountPct: 10 },
      customerPhone: '',
      baseGrossKopeks: 10000000, // 100 000 ₽
      totalMarkdownKopeks: 1500000, // 15%
      canBypassDiscountLimit: false,
    });
    expect(sellerOver.allowed).toBe(false);
    expect(sellerOver.reason).toContain('10%');

    const sellerOk = evaluatePosSaleRules({
      logic: { requireCustomerOnSale: false, maxSellerDiscountPct: 10 },
      customerPhone: '',
      baseGrossKopeks: 10000000,
      totalMarkdownKopeks: 800000, // 8%
      canBypassDiscountLimit: false,
    });
    expect(sellerOk.allowed).toBe(true);

    const ownerBypass = evaluatePosSaleRules({
      logic: { requireCustomerOnSale: false, maxSellerDiscountPct: 10 },
      customerPhone: '',
      baseGrossKopeks: 10000000,
      totalMarkdownKopeks: 2500000, // 25%
      canBypassDiscountLimit: true,
    });
    expect(ownerBypass.allowed).toBe(true);
  });

  it('кастомное поле с флагом showInPrint сохраняется, нормализуется и попадает в печатный список', () => {
    addModuleCustomField('pos', {
      label: 'Номер купона',
      type: 'text',
      showInPrint: true,
    });
    addModuleCustomField('pos', {
      label: 'Внутренняя заметка кассира',
      type: 'text',
      showInPrint: false,
    });

    const loaded = loadModuleConfig();
    const fields = loaded.pos.customFields;
    expect(fields).toHaveLength(2);
    expect(fields[0].showInPrint).toBe(true);
    expect(fields[1].showInPrint).toBeUndefined();

    const printable = formatPrintableCustomFields(fields, {
      [fields[0].id]: 'VIP-2027',
      [fields[1].id]: 'Скрытая заметка',
    });
    expect(printable).toEqual([{ label: 'Номер купона', value: 'VIP-2027' }]);
  });

  it('обратная совместимость: старый конфиг без новых полей безопасно нормализуется', () => {
    const legacy = createDefaultCrmModuleConfig() as unknown as Record<string, unknown>;
    const posCopy = { ...(legacy.pos as Record<string, unknown>) };
    posCopy.logic = { requireImeiForSerial: true, scannerSoundEnabled: false, autoPrintAfterSale: true };
    legacy.pos = posCopy;

    const normalized = normalizeCrmModuleConfig(legacy);
    expect(normalized.pos.logic.requireCustomerOnSale).toBe(false);
    expect(normalized.pos.logic.maxSellerDiscountPct).toBe(0);
    expect(normalized.pos.logic.autoPrintAfterSale).toBe(true);
  });

  it('электронный чек для мессенджеров включает комментарии и доп. поля позиции', () => {
    const receipt: CreatedSaleReceipt = {
      saleId: 's-1',
      saleNum: '2027-0100',
      createdAt: '2027-01-02T12:00:00.000Z',
      storeName: 'iCase',
      storeAddress: '',
      cashierName: 'Анна',
      customerName: 'Иван',
      customerPhone: '+79991234567',
      items: [
        {
          name: 'Чистка сеточек динамика',
          qty: 1,
          price: 500,
          discount: 0,
          comment: '[Доп. поля: Номер купона: VIP-2027]',
        },
      ],
      tradeIn: null,
      total: 500,
      payments: [{ method: 'cash', amount: 500 }],
      changeAmount: 0,
    };
    const msg = buildSaleReceiptMessengerText(receipt);
    expect(msg).toContain('Чистка сеточек динамика');
    expect(msg).toContain('VIP-2027');
  });
});
