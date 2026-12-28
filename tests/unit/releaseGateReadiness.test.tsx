import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MantineProvider } from '@mantine/core';
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeBlastRadius } from '../../scripts/check-blast-radius.mjs';
import { composePreorderModelTitle } from '../../src/api/preorders';
import type { PreorderRecord, StaffProfile, StorePoint } from '../../src/api/types';
import { crmTheme } from '../../src/theme';

const INITIAL_PREORDER: PreorderRecord = {
  id: 'po-1',
  num: 'ПЗ-0042',
  pointId: 'pt-soyuz',
  pointName: 'ТЦ Союз',
  customerId: 'cl-1',
  customerName: 'Алексей Смирнов',
  customerPhone: '+79991234567',
  customerPhoneDisplay: '+7 (999) 123-45-67',
  productId: '',
  productName: 'Apple iPhone 16 Pro',
  displayModelName: 'Apple iPhone 16 Pro 256GB Natural Titanium',
  memory: '256GB',
  color: 'Natural Titanium',
  specsSummary: '256GB · Natural Titanium',
  trackSerial: true,
  unitId: null,
  reservedImei: '',
  reservedSerialNo: '',
  availableUnits: [],
  availableStockQty: 0,
  price: 114990,
  depositPaid: 10000,
  depositMethod: 'cash',
  remainingAmount: 104990,
  dbStatus: 'waiting',
  status: 'waiting',
  manualReady: false,
  dueDate: '2026-12-30',
  comment: 'Позвонить за час',
  rawNote: '[ПАМЯТЬ: 256GB] [ЦВЕТ: Natural Titanium] Позвонить за час',
  saleId: null,
  fulfilledSaleNum: '',
  cancelReason: '',
  createdAt: '2026-12-27T09:00:00Z',
  arrivedAt: null,
  closedAt: null,
};

let mockPreordersStore: PreorderRecord[] = [{ ...INITIAL_PREORDER }];

vi.mock('../../src/api/preorders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/preorders')>();
  return {
    ...actual,
    usePreorders: () =>
      useQuery({
        queryKey: ['test-preorders-live'],
        queryFn: async () => mockPreordersStore.map((item) => ({ ...item })),
      }),
    useUpdatePreorder: () => {
      const qc = useQueryClient();
      return useMutation({
        mutationFn: async (input: {
          preorder: PreorderRecord;
          customerName: string;
          customerPhone: string;
          modelName: string;
          memory: string;
          color: string;
          pointId: string | null;
          price: number;
          additionalDeposit: number;
          dueDate: string | null;
          status: 'waiting' | 'arrived';
          comment: string;
        }) => {
          const nextDeposit = input.preorder.depositPaid + Math.max(0, input.additionalDeposit);
          const nextDisplay = actual.composePreorderModelTitle(
            input.modelName,
            input.memory,
            input.color,
          );
          const updated: PreorderRecord = {
            ...input.preorder,
            customerName: input.customerName,
            customerPhone: input.customerPhone,
            customerPhoneDisplay: input.customerPhone || input.preorder.customerPhoneDisplay,
            productName: input.modelName,
            displayModelName: nextDisplay,
            memory: input.memory,
            color: input.color,
            pointId: input.pointId,
            price: input.price,
            depositPaid: nextDeposit,
            remainingAmount: Math.max(0, input.price - nextDeposit),
            dueDate: input.dueDate,
            status: input.status,
            comment: input.comment,
          };
          mockPreordersStore = mockPreordersStore.map((row) =>
            row.id === updated.id ? updated : row,
          );
          await qc.invalidateQueries({ queryKey: ['test-preorders-live'] });
          return updated;
        },
      });
    },
  };
});

import { PreordersPage } from '../../src/pages/preorders/PreordersPage';

const TEST_OWNER: StaffProfile = {
  id: 'staff-owner',
  email: 'owner@icase52.ru',
  fullName: 'Дмитрий Владелец',
  role: 'owner',
  pointId: 'pt-soyuz',
  phone: '+79990001122',
  isActive: true,
  mustChangePassword: false,
  deniedAccess: [],
};

const TEST_STORE: StorePoint = {
  id: 'pt-soyuz',
  name: 'ТЦ Союз',
  address: 'Дзержинск, пр-т Циолковского, 76',
  phone: '+79990001122',
  cashWh: 'wh-soyuz-retail',
  serviceWh: 'wh-soyuz-service',
  singleShop: false,
  sort: 1,
  isActive: true,
};

describe('Финальный предрелизный контур (Release Gatekeeper Readiness)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState({}, '', '/preorders');
    mockPreordersStore = [{ ...INITIAL_PREORDER }];
    expect(composePreorderModelTitle('Apple iPhone 16 Pro', '256GB', 'Natural Titanium')).toContain(
      '256GB',
    );
  });

  it('check-blast-radius: вычисляет транзитивный обратный граф импортов и блокирует изменения в db/ и supabase/', () => {
    const virtualRepo = {
      'src/core/format/money.ts': 'export const fmt = (n: number) => String(n);',
      'src/utils/priceHelper.ts':
        "import { fmt } from '../core/format/money';\nexport const p = fmt(10);",
      'src/features/pos/PosTotal.tsx':
        "import { p } from '../../utils/priceHelper';\nexport const view = p;",
      'src/pages/repairs/RepairsList.tsx': 'export const independent = true;',
    };

    const coreReport = analyzeBlastRadius(['src/core/format/money.ts'], virtualRepo);
    expect(coreReport.untouchableViolations).toEqual([]);
    expect(coreReport.touchesCore).toBe(true);
    expect(coreReport.impactedSourceFiles).toEqual([
      'src/core/format/money.ts',
      'src/features/pos/PosTotal.tsx',
      'src/utils/priceHelper.ts',
    ]);
    expect(coreReport.affectedDomains).toContain('features/pos');
    expect(coreReport.impactedSourceFiles).not.toContain('src/pages/repairs/RepairsList.tsx');

    const forbiddenReport = analyzeBlastRadius(
      ['db/migrations/001.sql', 'supabase/functions/pos-sale/index.ts'],
      virtualRepo,
    );
    expect(forbiddenReport.untouchableViolations).toEqual([
      'db/migrations/001.sql',
      'supabase/functions/pos-sale/index.ts',
    ]);
  });

  it('Предзаказы (/preorders): клик по строке таблицы и по иконке карандаша открывает EditPreorderModal, сохраняет поля и мгновенно обновляет список', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={qc}>
        <MantineProvider theme={crmTheme} defaultColorScheme="light" forceColorScheme="light">
          <PreordersPage
            staff={TEST_OWNER}
            stores={[TEST_STORE]}
            currentStore={TEST_STORE}
            currentShift={null}
            requireShift={false}
            onRequestOpenShift={vi.fn()}
            onIssueInPos={vi.fn()}
          />
        </MantineProvider>
      </QueryClientProvider>,
    );

    const row = await screen.findByTestId('preorder-row-po-1');
    expect(row).toHaveTextContent('Apple iPhone 16 Pro 256GB Natural Titanium');

    // 1. Клик по строке открывает EditPreorderModal
    fireEvent.click(row);
    const editForm = await screen.findByTestId('edit-preorder-form');
    expect(editForm).toBeTruthy();

    const modelInput = screen.getByPlaceholderText(
      'Например: Apple iPhone 16 Pro',
    ) as HTMLInputElement;
    fireEvent.change(modelInput, { target: { value: 'Apple iPhone 16 Pro Max' } });

    const memoryInput = screen.getByPlaceholderText('Например: 256GB') as HTMLInputElement;
    fireEvent.change(memoryInput, { target: { value: '512GB' } });

    fireEvent.click(screen.getByTestId('edit-preorder-save-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('edit-preorder-form')).toBeNull();
      expect(screen.getByTestId('preorder-row-po-1')).toHaveTextContent(
        /Apple iPhone 16 Pro Max 512GB/i,
      );
    });

    // 2. Клик по кнопке-карандашу также надёжно открывает EditPreorderModal с уже обновлёнными данными
    const pencilBtn = screen.getByTestId('edit-preorder-btn-po-1');
    fireEvent.click(pencilBtn);
    await waitFor(() => {
      expect(screen.getByTestId('edit-preorder-form')).toBeTruthy();
    });
  });

  it('deploy/: права chmod +x, согласованность конфигов, Canary-проверка ассетов и автоматический откат deploy-release.sh', () => {
    const repoRoot = path.resolve(__dirname, '../..');

    const executableRelPaths = [
      'deploy/deploy-release.sh',
      'deploy/verify-backend.sh',
      'deploy/deploy.sh',
      'deploy/icase-release',
      'scripts/arch-guard.mjs',
      'scripts/check-blast-radius.mjs',
      '.githooks/pre-commit',
    ];

    for (const rel of executableRelPaths) {
      const stat = fs.statSync(path.join(repoRoot, rel));
      expect(
        stat.mode & 0o111,
        `${rel} обязан иметь бит исполнения chmod +x`,
      ).toBeGreaterThan(0);
    }

    const envExample = fs.readFileSync(
      path.join(repoRoot, 'deploy/.env.production.example'),
      'utf8',
    );
    const nginxConf = fs.readFileSync(path.join(repoRoot, 'deploy/nginx-crm.conf'), 'utf8');
    const ecosystemConf = fs.readFileSync(
      path.join(repoRoot, 'deploy/ecosystem.config.cjs'),
      'utf8',
    );

    expect(envExample).toContain('BACKEND_API_PORT=8000');
    expect(envExample).toContain('PRICE_MONITOR_PORT=4090');
    expect(envExample).toContain('CRM_STATIC_ROOT=/srv/icase/crm');
    expect(nginxConf).toContain('location = /index.html');
    expect(nginxConf).toContain('location = /js/config.js');
    expect(nginxConf).toContain('no-store, no-cache, must-revalidate');
    expect(ecosystemConf).toContain("'4090'");

    // Песочница для живой проверки Canary и Auto-Rollback в deploy-release.sh
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'icase-deploy-canary-'));
    try {
      const deployScript = path.join(repoRoot, 'deploy/deploy-release.sh');
      const liveStaticDir = path.join(tmpRoot, 'srv-crm');
      const stateDir = path.join(tmpRoot, 'state');
      const relV1 = path.join(tmpRoot, 'rel-v1');
      const relV2 = path.join(tmpRoot, 'rel-v2');
      const relBroken = path.join(tmpRoot, 'rel-broken');

      const writeBundle = (dir: string, marker: string, jsContent: string) => {
        fs.mkdirSync(path.join(dir, 'dist/js'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'VERSION'), marker, 'utf8');
        fs.writeFileSync(
          path.join(dir, 'dist/js/config.js'),
          'window.ICASE_CONFIG = {};\n',
          'utf8',
        );
        fs.writeFileSync(path.join(dir, `dist/js/app-${marker}.js`), jsContent, 'utf8');
        fs.writeFileSync(
          path.join(dir, `dist/js/app-${marker}.css`),
          'body { margin: 0; }\n',
          'utf8',
        );
        fs.writeFileSync(
          path.join(dir, 'dist/index.html'),
          `<!doctype html><html><head><link rel="stylesheet" href="/js/app-${marker}.css"><script src="/js/config.js"></script></head><body><div id="root">${marker}</div><script type="module" src="/js/app-${marker}.js"></script></body></html>`,
          'utf8',
        );
      };

      writeBundle(relV1, 'v1', 'console.info("bundle-v1");\n');
      writeBundle(relV2, 'v2', 'console.info("bundle-v2");\n');
      writeBundle(relBroken, 'v3-bad', '<!DOCTYPE html><html><body>SPA fallback</body></html>');

      // 1. Canary-only пропускает валидный бандл и блокирует HTML-подмену внутри .js чанка
      execFileSync('bash', [deployScript, '--canary-only', path.join(relV1, 'dist')], {
        stdio: 'pipe',
      });

      expect(() =>
        execFileSync('bash', [deployScript, '--canary-only', path.join(relBroken, 'dist')], {
          stdio: 'pipe',
        }),
      ).toThrow();

      const envVars = {
        ...process.env,
        CRM_STATIC_ROOT: liveStaticDir,
        ICASE_STATE_DIR: stateDir,
      };

      // 2. Выкладка v1 -> v2 и атомарный откат --rollback обратно на v1
      const tarV1 = path.join(tmpRoot, 'v1.tar.gz');
      const tarV2 = path.join(tmpRoot, 'v2.tar.gz');
      execFileSync('tar', ['-C', relV1, '-czf', tarV1, '.']);
      execFileSync('tar', ['-C', relV2, '-czf', tarV2, '.']);

      execFileSync(
        'bash',
        [deployScript, '--archive', tarV1, '--frontend-only', '--skip-http-canary'],
        { env: envVars, stdio: 'pipe' },
      );
      expect(fs.readFileSync(path.join(stateDir, 'CURRENT'), 'utf8').trim()).toBe('v1');

      execFileSync(
        'bash',
        [deployScript, '--archive', tarV2, '--frontend-only', '--skip-http-canary'],
        { env: envVars, stdio: 'pipe' },
      );
      expect(fs.readFileSync(path.join(stateDir, 'CURRENT'), 'utf8').trim()).toBe('v2');
      expect(fs.readFileSync(path.join(liveStaticDir, 'index.html'), 'utf8')).toContain(
        'app-v2.js',
      );

      execFileSync('bash', [deployScript, '--rollback'], { env: envVars, stdio: 'pipe' });
      expect(fs.readFileSync(path.join(stateDir, 'CURRENT'), 'utf8').trim()).toBe('v1');
      expect(fs.readFileSync(path.join(liveStaticDir, 'index.html'), 'utf8')).toContain(
        'app-v1.js',
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
