import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StaffProfile } from '../../src/api/types';
import { PermissionsProvider } from '../../src/auth/permissions';
import {
  addModuleDictionaryItem,
  CRM_MODULE_CONFIG_STORAGE_KEY,
  crmModuleConfigSlot,
  DEFAULT_CRM_MODULE_CONFIG,
  loadModuleConfig,
  resetAllModuleSections,
  resetModuleSection,
  setModuleLogic,
  setModuleToggle,
  useModuleConfig,
} from '../../src/core/config';
import {
  applyCrmBackup,
  buildCrmBackupPayload,
  parseAndValidateBackup,
} from '../../src/services/configBackupService';
import { SectionSettingsButton } from '../../src/core/ui';
import { crmTheme } from '../../src/theme';

function makeStaff(role: StaffProfile['role']): StaffProfile {
  return {
    id: `staff-${role}`,
    authUid: `uid-${role}`,
    fullName: `Тест ${role}`,
    role,
    pointId: 'pt-1',
    isActive: true,
  };
}

function TestWrapper({
  staff,
  children,
}: {
  staff: StaffProfile;
  children: React.ReactNode;
}) {
  return (
    <MantineProvider theme={crmTheme}>
      <PermissionsProvider staff={staff}>{children}</PermissionsProvider>
    </MantineProvider>
  );
}

function LivePosConfigProbe({ staff }: { staff: StaffProfile }) {
  const { sectionConfig: posCfg } = useModuleConfig('pos');
  return (
    <div>
      <SectionSettingsButton section="pos" staff={staff} />
      <span data-testid="probe-pos-tradein">
        {posCfg.toggles.showTradeInOffset ? 'visible' : 'hidden'}
      </span>
      <span data-testid="probe-pos-services-count">
        {posCfg.dictionaries.quickServices.length}
      </span>
      <span data-testid="probe-pos-custom-fields-count">
        {posCfg.customFields.length}
      </span>
    </div>
  );
}

describe('SectionSettingsButton & SectionSettingsDrawer (Stage 1)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('strictly hides gear button for seller and master, and renders it for owner and admin', () => {
    const seller = makeStaff('seller');
    const { unmount: unmountSeller } = render(
      <TestWrapper staff={seller}>
        <SectionSettingsButton section="pos" staff={seller} />
        <SectionSettingsButton section="stock" staff={seller} />
        <SectionSettingsButton section="repairs" staff={seller} />
      </TestWrapper>,
    );

    expect(screen.queryByTestId('section-settings-btn-pos')).toBeNull();
    expect(screen.queryByTestId('section-settings-btn-stock')).toBeNull();
    expect(screen.queryByTestId('section-settings-btn-repairs')).toBeNull();
    expect(screen.queryByLabelText('Настройки раздела')).toBeNull();
    unmountSeller();

    const master = makeStaff('master');
    const { unmount: unmountMaster } = render(
      <TestWrapper staff={master}>
        <SectionSettingsButton section="repairs" staff={master} />
      </TestWrapper>,
    );
    expect(screen.queryByTestId('section-settings-btn-repairs')).toBeNull();
    unmountMaster();

    const admin = makeStaff('admin');
    const { unmount: unmountAdmin } = render(
      <TestWrapper staff={admin}>
        <SectionSettingsButton section="stock" staff={admin} />
      </TestWrapper>,
    );
    expect(screen.getByTestId('section-settings-btn-stock')).toBeTruthy();
    unmountAdmin();

    const owner = makeStaff('owner');
    render(
      <TestWrapper staff={owner}>
        <SectionSettingsButton section="pos" staff={owner} />
      </TestWrapper>,
    );
    expect(screen.getByTestId('section-settings-btn-pos')).toBeTruthy();
  });

  it('immediately updates toggles, dictionaries and custom fields in crm_module_config_v1 and persists across reads', async () => {
    const owner = makeStaff('owner');
    render(
      <TestWrapper staff={owner}>
        <LivePosConfigProbe staff={owner} />
      </TestWrapper>,
    );

    expect(screen.getByTestId('probe-pos-tradein').textContent).toBe('visible');
    const initialServicesCount = DEFAULT_CRM_MODULE_CONFIG.pos.dictionaries.quickServices.length;
    expect(Number(screen.getByTestId('probe-pos-services-count').textContent)).toBe(
      initialServicesCount,
    );

    // 1. Open right settings drawer
    fireEvent.click(screen.getByTestId('section-settings-btn-pos'));
    expect(await screen.findByText('Настройки раздела «Касса»')).toBeTruthy();

    // 2. Toggle off Trade-In block in "Поля и вид"
    const tradeInSwitch = screen.getByTestId('section-toggle-pos-showTradeInOffset');
    fireEvent.click(tradeInSwitch);

    await waitFor(() => {
      expect(screen.getByTestId('probe-pos-tradein').textContent).toBe('hidden');
    });
    expect(crmModuleConfigSlot.read().pos.toggles.showTradeInOffset).toBe(false);

    // 3. Switch to "Справочники" and add a new priced quick service
    fireEvent.click(screen.getByTestId('section-settings-tab-dictionaries'));
    const labelInput = await screen.findByTestId('section-dict-new-label');
    fireEvent.change(labelInput, { target: { value: 'Гидрогелевая броня 360' } });

    const priceInput = screen.getByTestId('section-dict-new-price');
    fireEvent.change(priceInput, { target: { value: '1990' } });

    fireEvent.click(screen.getByTestId('section-dict-add-btn'));

    await waitFor(() => {
      expect(Number(screen.getByTestId('probe-pos-services-count').textContent)).toBe(
        initialServicesCount + 1,
      );
    });

    const persistedAfterAdd = crmModuleConfigSlot.read();
    const addedSvc = persistedAfterAdd.pos.dictionaries.quickServices.find(
      (s) => s.label === 'Гидрогелевая броня 360',
    );
    expect(addedSvc).toBeDefined();
    expect(addedSvc?.name).toBe('Гидрогелевая броня 360');
    expect(addedSvc?.price).toBe(1990);
    expect(addedSvc?.defaultPrice).toBe(1990);

    // 4. Switch to "Логика и свои поля" and add a custom field
    fireEvent.click(screen.getByTestId('section-settings-tab-logic'));
    fireEvent.click(await screen.findByTestId('section-custom-field-open-btn'));

    const cfLabelInput = await screen.findByTestId('section-custom-field-label');
    fireEvent.change(cfLabelInput, { target: { value: 'Источник трафика' } });
    fireEvent.click(screen.getByTestId('section-custom-field-submit'));

    await waitFor(() => {
      expect(Number(screen.getByTestId('probe-pos-custom-fields-count').textContent)).toBe(1);
    });
    expect(crmModuleConfigSlot.read().pos.customFields[0]?.label).toBe('Источник трафика');

    // Verify raw localStorage envelope exists under crm_module_config_v1
    const rawJson = window.localStorage.getItem(CRM_MODULE_CONFIG_STORAGE_KEY);
    expect(rawJson).toBeTruthy();
    const parsedEnvelope = JSON.parse(rawJson!);
    expect(parsedEnvelope.__v).toBe(1);
    expect(parsedEnvelope.data.pos.toggles.showTradeInOffset).toBe(false);
  });

  it('resets only the active section to defaults without affecting other sections, and migrates older v1 configs without data loss', async () => {
    // Seed an older v1 payload missing the new Stage 1 logic/toggle keys, with custom repairs & pos tweaks
    window.localStorage.setItem(
      CRM_MODULE_CONFIG_STORAGE_KEY,
      JSON.stringify({
        __v: 1,
        updatedAt: '2026-12-30T10:00:00.000Z',
        data: {
          pos: {
            toggles: {
              showQuickServices: false,
            },
            dictionaries: {
              quickServices: [{ id: 'custom-pos-svc', label: 'Экспресс-чистка', price: 700 }],
              discountReasons: [],
              expenseCategories: [],
            },
            customFields: [],
          },
          repairs: {
            toggles: {
              showKit: false,
            },
            dictionaries: {
              services: [{ id: 'custom-rep-svc', label: 'Реболл модема', price: 6500 }],
            },
            customFields: [
              { id: 'cf_shelf', label: 'Номер ячейки', type: 'text', required: false },
            ],
          },
        },
      }),
    );

    // Pre-existing settings must survive schema expansion!
    const migrated = crmModuleConfigSlot.read();
    expect(migrated.pos.toggles.showQuickServices).toBe(false);
    expect(migrated.pos.dictionaries.quickServices[0]?.label).toBe('Экспресс-чистка');
    expect(migrated.repairs.toggles.showEquipmentChips).toBe(false);
    expect(migrated.repairs.dictionaries.services[0]?.label).toBe('Реболл модема');
    expect(migrated.repairs.customFields[0]?.label).toBe('Номер ячейки');

    const owner = makeStaff('owner');
    render(
      <TestWrapper staff={owner}>
        <SectionSettingsButton section="pos" staff={owner} />
      </TestWrapper>,
    );

    fireEvent.click(screen.getByTestId('section-settings-btn-pos'));
    expect(await screen.findByText('Настройки раздела «Касса»')).toBeTruthy();

    // Reset only POS section
    fireEvent.click(screen.getByTestId('section-settings-reset-btn'));
    fireEvent.click(await screen.findByTestId('section-settings-reset-confirm-btn'));

    await waitFor(() => {
      const afterReset = crmModuleConfigSlot.read();
      expect(afterReset.pos.toggles.showQuickServices).toBe(true);
      expect(afterReset.pos.dictionaries.quickServices).toEqual(
        DEFAULT_CRM_MODULE_CONFIG.pos.dictionaries.quickServices,
      );
      // Repairs custom settings remain completely untouched
      expect(afterReset.repairs.toggles.showEquipmentChips).toBe(false);
      expect(afterReset.repairs.dictionaries.services[0]?.label).toBe('Реболл модема');
      expect(afterReset.repairs.customFields[0]?.label).toBe('Номер ячейки');
    });
  });
});


describe('SectionSettings Stage 2 — all remaining CRM sections, live logic & backup round-trip', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('strictly hides gear button for seller across all 6 Stage 2 sections and shows for owner', () => {
    const seller = makeStaff('seller');
    const { unmount } = render(
      <TestWrapper staff={seller}>
        <SectionSettingsButton section="preorders" staff={seller} />
        <SectionSettingsButton section="shifts" staff={seller} />
        <SectionSettingsButton section="clients" staff={seller} />
        <SectionSettingsButton section="tradeIn" staff={seller} />
        <SectionSettingsButton section="summary" staff={seller} />
        <SectionSettingsButton section="analytics" staff={seller} />
        <SectionSettingsButton section="print" staff={seller} />
        <SectionSettingsButton section="priceMonitor" staff={seller} />
      </TestWrapper>,
    );

    for (const sec of ['preorders', 'shifts', 'clients', 'tradeIn', 'summary', 'analytics', 'print', 'priceMonitor']) {
      expect(screen.queryByTestId(`section-settings-btn-${sec}`)).toBeNull();
    }
    unmount();

    const owner = makeStaff('owner');
    render(
      <TestWrapper staff={owner}>
        <SectionSettingsButton section="preorders" staff={owner} />
        <SectionSettingsButton section="shifts" staff={owner} />
        <SectionSettingsButton section="clients" staff={owner} />
        <SectionSettingsButton section="tradeIn" staff={owner} />
        <SectionSettingsButton section="summary" staff={owner} />
        <SectionSettingsButton section="analytics" staff={owner} />
        <SectionSettingsButton section="print" staff={owner} />
        <SectionSettingsButton section="priceMonitor" staff={owner} />
      </TestWrapper>,
    );

    for (const sec of ['preorders', 'shifts', 'clients', 'tradeIn', 'summary', 'analytics', 'print', 'priceMonitor']) {
      expect(screen.getByTestId(`section-settings-btn-${sec}`)).toBeTruthy();
    }
  });

  it('reads, updates, and resets all 6 new blocks (preorders, shifts, clients, tradeIn, summary/analytics, print/priceMonitor)', () => {
    // 1. Preorders
    setModuleToggle('preorders', 'showSupplierNote', false);
    setModuleLogic('preorders', { requirePrepaymentOnCreate: true });
    setModuleLogic('preorders', { highlightOverdueDays: 5 });
    addModuleDictionaryItem('preorders', 'cancelReasons', 'Задержан поставщиком');

    // 2. Shifts
    setModuleToggle('shifts', 'showEncashmentBlock', false);
    setModuleLogic('shifts', { warnMidnightOpenShift: false });
    setModuleLogic('shifts', { blockSalesWithoutOpenShift: false });
    addModuleDictionaryItem('shifts', 'expenseCategories', 'Курьер Яндекс');

    // 3. Clients
    setModuleToggle('clients', 'showQuickMessengers', false);
    setModuleLogic('clients', { autoApplyTagDiscount: true });
    setModuleLogic('clients', { tagDiscounts: { VIP: 10, Постоянный: 5 } });
    addModuleDictionaryItem('clients', 'clientTags', 'Партнёр');

    // 4. Trade-In
    setModuleToggle('tradeIn', 'showAvitoGenerator', false);
    setModuleLogic('tradeIn', { blockBuybackWithoutFmiOff: true });
    setModuleLogic('tradeIn', { avitoDefaultFooterText: 'Магазин iCase, проверка на месте. Рассрочка не упоминается.' });
    addModuleDictionaryItem('tradeIn', 'conditionGrades', 'Как новый A+');

    // 5. Summary & Analytics (paired)
    setModuleToggle('summary', 'showMarginWidget', false);
    setModuleLogic('summary', { defaultPeriod: '7d' });
    setModuleLogic('summary', { dailyRevenueTarget: 250000 });
    setModuleLogic('analytics', { monthlyRevenueTarget: 6500000 });
    setModuleLogic('analytics', { deductExpensesFromNetProfit: false });

    // 6. Print & PriceMonitor (paired)
    setModuleToggle('print', 'showPrintPreviewBeforePrint', true);
    setModuleToggle('priceMonitor', 'showCompetitorDiffBadge', false);
    setModuleLogic('print', { defaultLabelTemplateId: 'tpl-label-custom' });
    setModuleLogic('priceMonitor', { priceDiffAlertPercent: 8 });
    addModuleDictionaryItem('priceMonitor', 'markupPresets', '+18%');

    const cfg = loadModuleConfig();
    expect(cfg.preorders.toggles.showSupplierNote).toBe(false);
    expect(cfg.preorders.logic.requirePrepaymentOnCreate).toBe(true);
    expect(cfg.preorders.logic.highlightOverdueDays).toBe(5);
    expect(cfg.preorders.dictionaries.cancelReasons.some((x) => x.label === 'Задержан поставщиком')).toBe(true);

    expect(cfg.shifts.toggles.showEncashmentBlock).toBe(false);
    expect(cfg.shifts.logic.warnMidnightOpenShift).toBe(false);
    expect(cfg.shifts.logic.blockSalesWithoutOpenShift).toBe(false);
    expect(cfg.shifts.dictionaries.expenseCategories.some((x) => x.label === 'Курьер Яндекс')).toBe(true);

    expect(cfg.clients.toggles.showQuickMessengers).toBe(false);
    expect(cfg.clients.logic.autoApplyTagDiscount).toBe(true);
    expect(cfg.clients.logic.tagDiscounts.VIP).toBe(10);
    expect(cfg.clients.dictionaries.clientTags.some((x) => x.label === 'Партнёр')).toBe(true);

    expect(cfg.tradeIn.toggles.showAvitoGenerator).toBe(false);
    expect(cfg.tradeIn.logic.blockBuybackWithoutFmiOff).toBe(true);
    expect(cfg.tradeIn.logic.avitoDefaultFooterText.toLowerCase()).not.toContain('рассроч');
    expect(cfg.tradeIn.dictionaries.conditionGrades.some((x) => x.label === 'Как новый A+')).toBe(true);

    expect(cfg.summary.toggles.showMarginWidget).toBe(false);
    expect(cfg.analytics.toggles.showMarginWidget).toBe(false);
    expect(cfg.analytics.logic.defaultPeriod).toBe('7d');
    expect(cfg.summary.logic.dailyRevenueTarget).toBe(250000);
    expect(cfg.analytics.logic.monthlyRevenueTarget).toBe(6500000);
    expect(cfg.summary.logic.deductExpensesFromNetProfit).toBe(false);

    expect(cfg.print.toggles.showPrintPreviewBeforePrint).toBe(true);
    expect(cfg.priceMonitor.toggles.showCompetitorDiffBadge).toBe(false);
    expect(cfg.print.logic.defaultLabelTemplateId).toBe('tpl-label-custom');
    expect(cfg.print.logic.priceDiffAlertPercent).toBe(8);
    expect(cfg.priceMonitor.dictionaries.markupPresets.some((x) => x.label === '+18%')).toBe(true);

    // Reset single section (preorders) without touching shifts
    resetModuleSection('preorders');
    const afterSingleReset = loadModuleConfig();
    expect(afterSingleReset.preorders.logic.requirePrepaymentOnCreate).toBe(false);
    expect(afterSingleReset.shifts.logic.blockSalesWithoutOpenShift).toBe(false);

    // Reset all sections
    resetAllModuleSections();
    const afterResetAll = loadModuleConfig();
    expect(afterResetAll.shifts.logic.blockSalesWithoutOpenShift).toBe(true);
    expect(afterResetAll.clients.logic.autoApplyTagDiscount).toBe(false);
    expect(afterResetAll.summary.logic.dailyRevenueTarget).toBe(0);
    expect(afterResetAll.print.logic.defaultLabelTemplateId).toBe('');
  });

  it('enforces blockBuybackWithoutFmiOff and requirePrepaymentOnCreate via live drawer switches', async () => {
    const owner = makeStaff('owner');
    const { unmount } = render(
      <TestWrapper staff={owner}>
        <SectionSettingsButton section="preorders" staff={owner} />
        <SectionSettingsButton section="tradeIn" staff={owner} />
      </TestWrapper>,
    );

    // Preorders: enable requirePrepaymentOnCreate
    fireEvent.click(screen.getByTestId('section-settings-btn-preorders'));
    expect(await screen.findByText('Настройки раздела «Предзаказы»')).toBeTruthy();
    fireEvent.click(screen.getByTestId('section-settings-tab-logic'));
    const reqPrepSwitch = await screen.findByTestId('section-logic-preorders-requirePrepaymentOnCreate');
    expect(loadModuleConfig().preorders.logic.requirePrepaymentOnCreate).toBe(false);
    fireEvent.click(reqPrepSwitch);
    await waitFor(() => {
      expect(loadModuleConfig().preorders.logic.requirePrepaymentOnCreate).toBe(true);
    });
    unmount();

    // Trade-In: toggle blockBuybackWithoutFmiOff (default true -> false -> true)
    render(
      <TestWrapper staff={owner}>
        <SectionSettingsButton section="tradeIn" staff={owner} />
      </TestWrapper>,
    );
    fireEvent.click(screen.getByTestId('section-settings-btn-tradeIn'));
    expect(await screen.findByText('Настройки раздела «Б/У и Trade-In»')).toBeTruthy();
    fireEvent.click(screen.getByTestId('section-settings-tab-logic'));
    const fmiBlockSwitch = await screen.findByTestId('section-logic-tradeIn-blockBuybackWithoutFmiOff');
    expect(loadModuleConfig().tradeIn.logic.blockBuybackWithoutFmiOff).toBe(true);
    fireEvent.click(fmiBlockSwitch);
    await waitFor(() => {
      expect(loadModuleConfig().tradeIn.logic.blockBuybackWithoutFmiOff).toBe(false);
    });
    fireEvent.click(fmiBlockSwitch);
    await waitFor(() => {
      expect(loadModuleConfig().tradeIn.logic.blockBuybackWithoutFmiOff).toBe(true);
    });
  });

  it('exports and imports full crm_module_config_v1 via configBackupService without data loss', () => {
    setModuleLogic('preorders', { requirePrepaymentOnCreate: true });
    setModuleLogic('preorders', { highlightOverdueDays: 7 });
    addModuleDictionaryItem('shifts', 'expenseCategories', 'Аренда терминала');
    setModuleLogic('clients', { autoApplyTagDiscount: true });
    setModuleLogic('clients', { tagDiscounts: { VIP: 12 } });
    setModuleLogic('tradeIn', { blockBuybackWithoutFmiOff: false });
    setModuleLogic('summary', { dailyRevenueTarget: 320000 });
    setModuleLogic('analytics', { monthlyRevenueTarget: 8000000 });
    setModuleLogic('print', { defaultPriceTagTemplateId: 'tpl-price-custom' });
    addModuleDictionaryItem('priceMonitor', 'markupPresets', '+25%');

    const payload = buildCrmBackupPayload({ includeSecrets: false });
    const serialized = JSON.stringify(payload);

    // Wipe localStorage completely and restore from backup
    window.localStorage.clear();
    expect(loadModuleConfig().preorders.logic.requirePrepaymentOnCreate).toBe(false);

    const parsed = parseAndValidateBackup(serialized);
    expect(parsed.backup.sections.moduleConfig).toBeTruthy();

    const applied = applyCrmBackup(parsed.backup, 'replace');
    expect(applied.appliedSectionsCount).toBeGreaterThan(0);

    const restored = loadModuleConfig();
    expect(restored.preorders.logic.requirePrepaymentOnCreate).toBe(true);
    expect(restored.preorders.logic.highlightOverdueDays).toBe(7);
    expect(restored.shifts.dictionaries.expenseCategories.some((x) => x.label === 'Аренда терминала')).toBe(true);
    expect(restored.clients.logic.autoApplyTagDiscount).toBe(true);
    expect(restored.clients.logic.tagDiscounts.VIP).toBe(12);
    expect(restored.tradeIn.logic.blockBuybackWithoutFmiOff).toBe(false);
    expect(restored.summary.logic.dailyRevenueTarget).toBe(320000);
    expect(restored.analytics.logic.monthlyRevenueTarget).toBe(8000000);
    expect(restored.print.logic.defaultPriceTagTemplateId).toBe('tpl-price-custom');
    expect(restored.priceMonitor.dictionaries.markupPresets.some((x) => x.label === '+25%')).toBe(true);
  });
});
