import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { createStorageSlot } from '../storage/createStorageSlot';

export const TRAINEE_MODE_STORAGE_KEY = 'crm_trainee_simple_ui_v1';
export const TRAINEE_MODE_UPDATED_EVENT = 'crm-trainee-mode-updated';

export const traineeModeSlot = createStorageSlot<boolean>({
  key: TRAINEE_MODE_STORAGE_KEY,
  version: 1,
  schema: z.boolean(),
  fallback: false,
  migrate: (oldData) => Boolean(oldData),
});

function notifyTraineeModeUpdated(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(TRAINEE_MODE_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

export function getTraineeModeEnabled(): boolean {
  return Boolean(traineeModeSlot.read());
}

export function setTraineeModeEnabled(enabled: boolean): boolean {
  const next = Boolean(enabled);
  traineeModeSlot.write(next);
  notifyTraineeModeUpdated();
  return next;
}

export function toggleTraineeModeEnabled(): boolean {
  return setTraineeModeEnabled(!getTraineeModeEnabled());
}

/**
 * Переключаемый режим «Стажёр» (простой интерфейс для новых продавцов и мастеров):
 * скрывает конструктор колонок таблиц, сохранённые виды, сложные аналитические фильтры,
 * шестерёнки конструктора разделов и второстепенные меню импорта/выгрузки.
 */
export function useTraineeMode() {
  const [isTraineeMode, setIsTraineeMode] = useState<boolean>(() => getTraineeModeEnabled());

  const refresh = useCallback(() => {
    setIsTraineeMode(getTraineeModeEnabled());
  }, []);

  useEffect(() => {
    const unsub = traineeModeSlot.subscribe(() => refresh());
    window.addEventListener(TRAINEE_MODE_UPDATED_EVENT, refresh);
    return () => {
      unsub();
      window.removeEventListener(TRAINEE_MODE_UPDATED_EVENT, refresh);
    };
  }, [refresh]);

  const setTraineeMode = useCallback((next: boolean) => {
    const applied = setTraineeModeEnabled(next);
    setIsTraineeMode(applied);
    return applied;
  }, []);

  const toggleTraineeMode = useCallback(() => {
    const applied = toggleTraineeModeEnabled();
    setIsTraineeMode(applied);
    return applied;
  }, []);

  return {
    isTraineeMode,
    setTraineeMode,
    toggleTraineeMode,
  };
}
