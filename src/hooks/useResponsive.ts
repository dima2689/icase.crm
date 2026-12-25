import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { useMediaQuery } from '@mantine/hooks';
import type {
  MRT_DensityState,
  MRT_VisibilityState,
} from 'mantine-react-table';

export interface ResponsiveState {
  /** Смартфоны: <= 768px (max-width: 48em) */
  isMobile: boolean;
  /** Планшеты и смартфоны: <= 992px (max-width: 62em) */
  isTablet: boolean;
  /** Сенсорные экраны и мобильные устройства: отключает автовызов экранной клавиатуры в POS */
  isTouchDevice: boolean;
  /** Единый размер правых шторок Drawer: 100% на мобильном, lg на десктопе */
  drawerSize: string;
}

export function useResponsive(): ResponsiveState {
  const mobileMatch = useMediaQuery('(max-width: 48em)', false, {
    getInitialValueInEffect: false,
  });
  const tabletMatch = useMediaQuery('(max-width: 62em)', false, {
    getInitialValueInEffect: false,
  });

  const isMobile = Boolean(mobileMatch);
  const isTablet = Boolean(tabletMatch);
  const isTouchDevice =
    isMobile ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches);

  return {
    isMobile,
    isTablet,
    isTouchDevice,
    drawerSize: isMobile ? '100%' : 'lg',
  };
}

export const RESPONSIVE_MRT_CONTAINER_PROPS: { style: CSSProperties } = {
  style: {
    maxWidth: '100%',
    overflowX: 'auto',
    WebkitOverflowScrolling: 'touch',
  },
};

export interface ResponsiveMrtTableState {
  density: MRT_DensityState;
  onDensityChange: Dispatch<SetStateAction<MRT_DensityState>>;
  columnVisibility: MRT_VisibilityState;
  onColumnVisibilityChange: Dispatch<SetStateAction<MRT_VisibilityState>>;
}

/**
 * Управляет плотностью строк и видимостью второстепенных колонок mantine-react-table:
 * на < 768px автоматически скрывает переданные колонки по умолчанию и включает компактный режим 'xs',
 * оставляя пользователю возможность вручную включить любую колонку через меню «Колонки».
 */
export function useResponsiveMrtState(
  mobileHiddenColumns: MRT_VisibilityState,
  isMobile: boolean,
): ResponsiveMrtTableState {
  const hiddenSignature = JSON.stringify(mobileHiddenColumns);

  const [density, setDensity] = useState<MRT_DensityState>(() => (isMobile ? 'xs' : 'md'));
  const [columnVisibility, setColumnVisibility] = useState<MRT_VisibilityState>(() =>
    isMobile ? { ...mobileHiddenColumns } : {},
  );

  const prevMobileRef = useRef<boolean>(isMobile);
  const prevSigRef = useRef<string>(hiddenSignature);

  useEffect(() => {
    if (prevMobileRef.current !== isMobile || prevSigRef.current !== hiddenSignature) {
      prevMobileRef.current = isMobile;
      prevSigRef.current = hiddenSignature;
      setDensity(isMobile ? 'xs' : 'md');
      setColumnVisibility(isMobile ? { ...mobileHiddenColumns } : {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMobile, hiddenSignature]);

  return {
    density,
    onDensityChange: setDensity,
    columnVisibility,
    onColumnVisibilityChange: setColumnVisibility,
  };
}
