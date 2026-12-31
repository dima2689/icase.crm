import React from 'react';
import ReactDOM from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
import '@mantine/notifications/styles.css';
import '@mantine/dropzone/styles.css';
import '@mantine/charts/styles.css';
import '@mantine/spotlight/styles.css';
import 'mantine-react-table/styles.css';
import './styles/app.css';
import { App } from './App';
import { hydratePrintTemplatesFromIdb } from './api/printTemplates';
import {
  BOOT_HYDRATION_WATCHDOG_MS,
  hydrateBootCachesWithWatchdog,
} from './core/boot/bootWatchdog';
import { installFlightRecorderGlobalHandlers } from './core/telemetry/flightRecorder';
import { hydrateUsedPhotosMetaFromIdb } from './services/stock/stockPhotoStorage';
import { crmTheme } from './theme';
import { installVitePreloadErrorHandler } from './utils/lazyWithRetry';
import {
  hydrateOfflineQueryCache,
  isLikelyNetworkOfflineError,
  subscribeOfflineQueryCache,
} from './utils/offlineCache';
import { requestPersistentBrowserStorage } from './utils/storageQuotaGuard';

installFlightRecorderGlobalHandlers();
installVitePreloadErrorHandler();
void requestPersistentBrowserStorage();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 1000 * 60 * 60 * 24 * 7,
      retry: (failureCount, error) => {
        if (isLikelyNetworkOfflineError(error)) return false;
        return failureCount < 1;
      },
      refetchOnWindowFocus: false,
    },
  },
});

subscribeOfflineQueryCache(queryClient);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            void reg.update().catch(() => undefined);
          }
        });
      })
      .catch(() => undefined);
  });
}

async function bootstrapCrmApp(): Promise<void> {
  await hydrateBootCachesWithWatchdog(
    [
      hydrateOfflineQueryCache(queryClient),
      hydratePrintTemplatesFromIdb(),
      hydrateUsedPhotosMetaFromIdb(),
    ],
    {
      timeoutMs: BOOT_HYDRATION_WATCHDOG_MS,
      queryClient,
    },
  );

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <MantineProvider theme={crmTheme} defaultColorScheme="light" forceColorScheme="light">
          <Notifications position="top-right" zIndex={2000} />
          <App />
        </MantineProvider>
      </QueryClientProvider>
    </React.StrictMode>,
  );
}

void bootstrapCrmApp();
