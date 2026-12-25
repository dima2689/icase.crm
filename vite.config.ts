import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function ensureRuntimeConfigStub(): Plugin {
  return {
    name: 'icase-runtime-config-stub',
    closeBundle() {
      const target = path.resolve(process.cwd(), 'dist/js/config.js');
      if (!fs.existsSync(target)) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(
          target,
          '/* Заглушка сборки; на сервере перезаписывается deploy/deploy.sh */\nwindow.ICASE_CONFIG = window.ICASE_CONFIG || {};\n',
          'utf8',
        );
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiTarget = env.VITE_SUPABASE_PROXY_TARGET || 'http://127.0.0.1:8000';

  return {
    base: env.VITE_BASE_PATH || '/',
    publicDir: 'public',
    plugins: [react(), ensureRuntimeConfigStub()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: {
        '/supabase-local': {
          target: apiTarget,
          changeOrigin: true,
          rewrite: (p) => p.replace(/^\/supabase-local/, ''),
        },
      },
    },
    build: {
      outDir: 'dist',
      assetsDir: 'js',
      emptyOutDir: true,
      target: 'es2022',
      sourcemap: false,
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom'],
            'vendor-mantine': [
              '@mantine/core',
              '@mantine/hooks',
              '@mantine/notifications',
              '@mantine/dropzone',
              '@mantine/dates',
              '@mantine/spotlight',
            ],
            'vendor-table': ['mantine-react-table'],
            'vendor-charts': ['@mantine/charts', 'recharts'],
            'vendor-data': ['@tanstack/react-query', '@supabase/supabase-js', 'react-hook-form', 'zod'],
          },
        },
      },
    },
  };
});
