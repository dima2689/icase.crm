import type { ReactNode } from 'react';
import { Box, Drawer, Modal, type DrawerProps, type ModalProps } from '@mantine/core';
import { CrmErrorBoundary } from '../../components/CrmErrorBoundary';
import { useResponsive } from '../../hooks/useResponsive';

export interface SafeModalProps extends ModalProps {
  /** Закреплённый нижний футер с кнопками действий */
  footer?: ReactNode;
  /** Имя секции для встроенного ErrorBoundary, если `title` является JSX-узлом */
  boundaryTitle?: string;
}

/**
 * Защищённое модальное окно формы CRM:
 * - по умолчанию `closeOnClickOutside={false}` (защита от случайной потери заполненной формы),
 * - автоматически включает `fullScreen` на мобильных экранах (`375px`),
 * - оборачивает дочерний контент в компактный `CrmErrorBoundary`, чтобы сбой внутри модалки никогда не ронял экран под ней,
 * - поддерживает прокручиваемое тело и закреплённый футер (`footer`).
 */
export function SafeModal({
  fullScreen,
  centered = true,
  footer,
  boundaryTitle,
  title,
  children,
  ...rest
}: SafeModalProps) {
  const { isMobile } = useResponsive();
  const resolvedSectionTitle =
    boundaryTitle || (typeof title === 'string' && title.trim() ? title.trim() : 'Модальное окно');

  return (
    <Modal
      closeOnClickOutside={false}
      fullScreen={fullScreen ?? isMobile}
      centered={centered}
      title={title}
      {...rest}
    >
      <CrmErrorBoundary compact sectionTitle={resolvedSectionTitle}>
        {footer ? (
          <Box className="crm-modal-form">
            <Box className="crm-modal-body">{children}</Box>
            <Box className="crm-sticky-modal-footer">{footer}</Box>
          </Box>
        ) : (
          children
        )}
      </CrmErrorBoundary>
    </Modal>
  );
}

export interface SafeDrawerProps extends DrawerProps {
  footer?: ReactNode;
  boundaryTitle?: string;
}

/**
 * Защищённая боковая или нижняя шторка CRM (`Drawer`):
 * - боковые шторки (`left` / `right`) на мобильных устройствах автоматически занимают `100%` ширины,
 * - нижние шторки (`bottom`) сохраняют переданный `size` (например `92dvh`),
 * - изолирует ошибки рендера внутри `CrmErrorBoundary`,
 * - поддерживает прокручиваемое тело и закреплённый `footer`.
 */
export function SafeDrawer({
  position = 'right',
  size,
  footer,
  boundaryTitle,
  title,
  children,
  ...rest
}: SafeDrawerProps) {
  const { isMobile } = useResponsive();
  const isSideDrawer = position === 'left' || position === 'right';
  const resolvedSize =
    isSideDrawer && isMobile ? '100%' : (size ?? (isMobile ? '100%' : 'lg'));
  const resolvedSectionTitle =
    boundaryTitle || (typeof title === 'string' && title.trim() ? title.trim() : 'Карточка');

  return (
    <Drawer
      position={position}
      size={resolvedSize}
      title={title}
      {...rest}
    >
      <CrmErrorBoundary compact sectionTitle={resolvedSectionTitle}>
        {footer ? (
          <Box className="crm-modal-form">
            <Box className="crm-modal-body">{children}</Box>
            <Box className="crm-sticky-modal-footer">{footer}</Box>
          </Box>
        ) : (
          children
        )}
      </CrmErrorBoundary>
    </Drawer>
  );
}
