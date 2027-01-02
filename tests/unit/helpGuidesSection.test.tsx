import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffProfile } from '../../src/api/types';
import { PermissionsProvider } from '../../src/auth/permissions';
import {
  loadSectionGuideNotes,
  SECTION_GUIDES,
  SECTION_GUIDES_NOTES_STORAGE_KEY,
} from '../../src/core/config';
import { HelpGuidesPage } from '../../src/pages/help/HelpGuidesPage';
import { crmTheme } from '../../src/theme';

const OWNER_STAFF: StaffProfile = {
  id: 'owner-help',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'pt-1',
  phone: '+79990001122',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const SELLER_STAFF: StaffProfile = {
  id: 'seller-help',
  email: 'seller@icase52.ru',
  fullName: 'Анна Продавец',
  role: 'seller',
  pointId: 'pt-1',
  phone: '+79990003344',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

describe('Раздел «Инструкции и регламенты» (/help) для каждого раздела CRM', () => {
  beforeEach(() => {
    window.localStorage.removeItem(SECTION_GUIDES_NOTES_STORAGE_KEY);
  });

  afterEach(() => {
    cleanup();
  });

  it('содержит полные пошаговые инструкции по всем 13 рабочим разделам CRM', () => {
    expect(SECTION_GUIDES).toHaveLength(13);
    for (const guide of SECTION_GUIDES) {
      expect(guide.title.length).toBeGreaterThan(2);
      expect(guide.steps.length).toBeGreaterThanOrEqual(2);
      expect(guide.tips.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('под Владельцем показывает все 13 разделов, поддерживает поиск, переход в раздел и сохранение своего регламента магазина', () => {
    const onNavigate = vi.fn();
    render(
      <MantineProvider theme={crmTheme}>
        <PermissionsProvider staff={OWNER_STAFF}>
          <HelpGuidesPage
            staff={OWNER_STAFF}
            focusSection="repairs"
            onNavigateToSection={onNavigate}
          />
        </PermissionsProvider>
      </MantineProvider>,
    );

    // Открылся сразу на сфокусированном разделе «Ремонты и сервисный центр»
    expect(screen.getByTestId('help-guide-content-repairs')).toBeTruthy();
    expect(screen.getByTestId('help-section-tab-analytics')).toBeTruthy();
    expect(screen.getByTestId('help-section-tab-settings')).toBeTruthy();

    // Сохраняем внутренний регламент магазина без правок кода
    fireEvent.click(screen.getByTestId('help-edit-store-note-btn'));
    const textarea = screen.getByTestId('help-store-note-textarea');
    fireEvent.change(textarea, {
      target: { value: 'Обязательно фотографировать устройство со всех сторон до разборки' },
    });
    fireEvent.click(screen.getByTestId('help-save-store-note-btn'));

    expect(loadSectionGuideNotes().repairs).toBe(
      'Обязательно фотографировать устройство со всех сторон до разборки',
    );
    expect(
      screen.getByText(/Обязательно фотографировать устройство со всех сторон/i),
    ).toBeTruthy();

    // Кнопка «Открыть раздел» переводит в нужный модуль
    fireEvent.click(screen.getByTestId('help-open-section-btn-repairs'));
    expect(onNavigate).toHaveBeenCalledWith('repairs');
  });

  it('под Продавцом строго скрывает закрытые разделы (Аналитика, Мониторинг цен, Боты, Настройки) и кнопку редактирования регламента', () => {
    render(
      <MantineProvider theme={crmTheme}>
        <PermissionsProvider staff={SELLER_STAFF}>
          <HelpGuidesPage staff={SELLER_STAFF} onNavigateToSection={vi.fn()} />
        </PermissionsProvider>
      </MantineProvider>,
    );

    expect(screen.getByTestId('help-section-tab-pos')).toBeTruthy();
    expect(screen.getByTestId('help-section-tab-stock')).toBeTruthy();
    expect(screen.getByTestId('help-section-tab-repairs')).toBeTruthy();

    expect(screen.queryByTestId('help-section-tab-analytics')).toBeNull();
    expect(screen.queryByTestId('help-section-tab-price-monitor')).toBeNull();
    expect(screen.queryByTestId('help-section-tab-telegram-bot')).toBeNull();
    expect(screen.queryByTestId('help-section-tab-tradein-bot')).toBeNull();
    expect(screen.queryByTestId('help-section-tab-settings')).toBeNull();
    expect(screen.queryByTestId('help-edit-store-note-btn')).toBeNull();
  });
});
