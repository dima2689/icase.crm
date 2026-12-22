import type { ReactNode } from 'react';
import { Stack, type MantineSpacing } from '@mantine/core';

export interface PageContainerProps {
  children: ReactNode;
  gap?: MantineSpacing;
  maxWidth?: number | string;
}

/**
 * Единый контейнер для всех стандартных страниц CRM (кроме 100dvh экрана POS).
 * Внешние отступы p={{ base: 'sm', md: 'lg' }} заданы централизованно в AppShell.Main.
 */
export function PageContainer({
  children,
  gap = 'md',
  maxWidth = '100%',
}: PageContainerProps) {
  return (
    <Stack
      gap={gap}
      className="crm-page-shell"
      style={{
        minWidth: 0,
        width: '100%',
        maxWidth,
        marginInline: maxWidth !== '100%' ? 'auto' : undefined,
      }}
    >
      {children}
    </Stack>
  );
}
