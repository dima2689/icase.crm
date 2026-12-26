import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import type { StaffProfile, StorePoint } from '../../src/api/types';
import { QuickPreorderModal } from '../../src/features/preorders/QuickPreorderModal';
import { CreateRepairModal } from '../../src/pages/repairs/CreateRepairModal';

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider>{ui}</MantineProvider>
    </QueryClientProvider>,
  );
}

const OWNER_STAFF: StaffProfile = {
  id: 'staff-owner-repair-test',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'loc-main',
  phone: '+7 (986) 152-52-52',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const STORE_POINT: StorePoint = {
  id: 'loc-main',
  name: 'ТЦ Союз',
  address: 'пр. Циолковского, 76А',
  phone: '+7 (986) 152-52-52',
  cashWh: 'wh-cash',
  serviceWh: 'wh-service',
  singleShop: false,
  sort: 1,
  isActive: true,
};

describe('Приём в ремонт по IMEI и официальные спецификации предзаказа', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('CreateRepairModal: автоматически распознаёт модель по 15-значному IMEI без выдумывания памяти/цвета и блокирует 32-значный EID', async () => {
    renderWithProviders(
      <CreateRepairModal
        opened
        onClose={vi.fn()}
        staff={OWNER_STAFF}
        currentStore={STORE_POINT}
      />,
    );

    const imeiInput = await screen.findByPlaceholderText('Скан или ввод IMEI / S/N');
    const deviceInput = screen.getByPlaceholderText('iPhone 15 Pro, Dyson…') as HTMLInputElement;

    // 1. Случайный скан 32-значного EID коробки сбрасывается и не попадает в поле IMEI
    fireEvent.change(imeiInput, {
      target: { value: '89049032005008882600058714448546' },
    });
    expect((imeiInput as HTMLInputElement).value).toBe('');

    // 2. Ввод валидного 15-значного IMEI iPhone 16 Pro (TAC 35691418) определяет чистую модель без выдуманной памяти
    fireEvent.change(imeiInput, {
      target: { value: '356914180000129' },
    });

    await waitFor(() => {
      expect(deviceInput.value).toMatch(/iPhone 16 Pro/i);
    });
    // Строго без выдуманного объёма памяти
    expect(deviceInput.value).not.toMatch(/\b(?:128|256|512)\s*GB\b/i);
    expect(screen.getByText('✓ Luhn OK')).toBeTruthy();
    expect(screen.getByTestId('repair-imei-recognized-badge')).toBeTruthy();
  });

  it('QuickPreorderModal: фильтрует несуществующие объёмы памяти (скрывает 128GB для iPhone 15 Pro Max) и показывает официальные чипсы цветов', async () => {
    renderWithProviders(
      <QuickPreorderModal
        opened
        onClose={vi.fn()}
        currentStore={STORE_POINT}
        currentShift={null}
        requireShift={false}
      />,
    );

    const modelInput = await screen.findByPlaceholderText('Например: iPhone 16 Pro Max');
    fireEvent.change(modelInput, { target: { value: 'iPhone 15 Pro Max' } });

    await waitFor(() => {
      expect(screen.queryByTestId('preorder-memory-chip-128')).toBeNull();
      expect(screen.getByTestId('preorder-memory-chip-256')).toBeTruthy();
      expect(screen.getByTestId('preorder-memory-chip-512')).toBeTruthy();
      expect(screen.getByTestId('preorder-memory-chip-1TB')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('preorder-memory-chip-256'));
    fireEvent.click(screen.getByTestId('preorder-color-chip-Натуральный титан'));

    await waitFor(() => {
      expect(
        screen.getByText(/iPhone 15 Pro Max 256GB Натуральный титан/i),
      ).toBeTruthy();
    });
  });
});
