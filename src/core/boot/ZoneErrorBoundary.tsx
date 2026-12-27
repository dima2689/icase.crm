import { useCallback, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CrmErrorBoundary } from '../../components/CrmErrorBoundary';
import { resetZoneLocalFilters } from './bootWatchdog';

export interface ZoneErrorBoundaryProps {
  zoneKey: string;
  sectionTitle: string;
  resetKey?: string | number;
  children: ReactNode;
}

/**
 * Модульный предохранитель маршрута CRM:
 * - ошибка внутри одного раздела («Склад», «Ремонты», «Предзаказы», «Аналитика» и др.)
 *   не роняет боковую навигацию и шапку приложения;
 * - кнопка «Перезапустить раздел» сбрасывает локальные фильтры/шторку только этого раздела
 *   и перезапрашивает его данные без полной перезагрузки CRM и без потери сессии или `crm_offline_outbox_v1`.
 */
export function ZoneErrorBoundary({
  zoneKey,
  sectionTitle,
  resetKey,
  children,
}: ZoneErrorBoundaryProps) {
  const queryClient = useQueryClient();

  const handleRestartZone = useCallback(() => {
    resetZoneLocalFilters(zoneKey);
    void queryClient.invalidateQueries();
  }, [zoneKey, queryClient]);

  return (
    <CrmErrorBoundary
      sectionTitle={sectionTitle}
      resetKey={resetKey}
      onRestartZone={handleRestartZone}
    >
      {children}
    </CrmErrorBoundary>
  );
}
