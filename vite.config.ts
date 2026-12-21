import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiTarget = env.VITE_SUPABASE_PROXY_TARGET || 'http://127.0.0.1:8000';

  return {
    base: env.VITE_BASE_PATH || './',
    publicDir: 'public',
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: {
        '/supabase-local': {
          target: apiTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/supabase-local/, ''),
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
            ],
            'vendor-table': ['mantine-react-table'],
            'vendor-data': ['@tanstack/react-query', '@supabase/supabase-js', 'react-hook-form', 'zod'],
          },
        },
      },
    },
  };
});
