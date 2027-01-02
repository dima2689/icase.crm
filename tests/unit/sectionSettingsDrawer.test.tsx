import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StaffProfile } from '../../src/api/types';
import { PermissionsProvider } from '../../src/auth/permissions';
import {
  CRM_MODULE_CONFIG_STORAGE_KEY,
  crmModuleConfigSlot,
  DEFAULT_CRM_MODULE_CONFIG,
  useModuleConfig,
} from '../../src/core/config';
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
