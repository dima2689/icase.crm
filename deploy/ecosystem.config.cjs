/**
 * iCase CRM — Единая конфигурация PM2 для фоновых Node.js-сервисов продакшена.
 *
 * Запуск на сервере:
 *   cd /opt/icase/repo
 *   pm2 startOrReload deploy/ecosystem.config.cjs --env production
 *   pm2 save
 *   pm2 startup
 */
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const PRICE_MONITOR_DIR = path.join(REPO_ROOT, 'services', 'price-monitor');

function resolveLogDirectory() {
  const systemLogDir = '/var/log/icase';
  try {
    if (fs.existsSync(systemLogDir)) {
      fs.accessSync(systemLogDir, fs.constants.W_OK);
      return systemLogDir;
    }
  } catch {
    // Нет прав записи в /var/log/icase (например, непривилегированный пользователь) — пишем в локальный ./logs
  }
  const localLogDir = path.join(REPO_ROOT, 'logs');
  try {
    fs.mkdirSync(localLogDir, { recursive: true });
  } catch {
    // ignore
  }
  return localLogDir;
}

const LOG_DIR = resolveLogDirectory();

module.exports = {
  apps: [
    {
      name: 'icase-price-monitor',
      cwd: PRICE_MONITOR_DIR,
      script: './dist/server.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_restarts: 15,
      min_uptime: '10s',
      restart_delay: 2000,
      exp_backoff_restart_delay: 500,
      max_memory_restart: '350M',
      kill_timeout: 6000,
      merge_logs: true,
      time: true,
      out_file: path.join(LOG_DIR, 'price-monitor.out.log'),
      error_file: path.join(LOG_DIR, 'price-monitor.err.log'),
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      env: {
        NODE_ENV: 'development',
        PRICE_MONITOR_HOST: '127.0.0.1',
        PRICE_MONITOR_PORT: '4090',
        PRICE_MONITOR_AUTO_REFRESH: '0',
      },
      env_production: {
        NODE_ENV: 'production',
        PRICE_MONITOR_HOST: process.env.PRICE_MONITOR_HOST || '127.0.0.1',
        PRICE_MONITOR_PORT: process.env.PRICE_MONITOR_PORT || '4090',
        PRICE_MONITOR_AUTO_REFRESH: process.env.PRICE_MONITOR_AUTO_REFRESH || '1',
        PRICE_MONITOR_AUTO_INTERVAL_MINUTES:
          process.env.PRICE_MONITOR_AUTO_INTERVAL_MINUTES || '120',
        PRICE_MONITOR_REFRESH_ON_BOOT: process.env.PRICE_MONITOR_REFRESH_ON_BOOT || '1',
        PRICE_MONITOR_HTTP_TIMEOUT_MS: process.env.PRICE_MONITOR_HTTP_TIMEOUT_MS || '12000',
        PRICE_MONITOR_TELEGRAM_TIMEOUT_MS:
          process.env.PRICE_MONITOR_TELEGRAM_TIMEOUT_MS || '15000',
        PRICE_MONITOR_REQUIRE_AUTH: process.env.PRICE_MONITOR_REQUIRE_AUTH || '1',
        PRICE_MONITOR_MAX_BODY_BYTES: process.env.PRICE_MONITOR_MAX_BODY_BYTES || '65536',
        ...(process.env.SUPABASE_URL ? { SUPABASE_URL: process.env.SUPABASE_URL } : {}),
        ...(process.env.SUPABASE_ANON_KEY ? { SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY } : {}),
        ...(process.env.PRICE_MONITOR_ALLOWED_ORIGIN
          ? { PRICE_MONITOR_ALLOWED_ORIGIN: process.env.PRICE_MONITOR_ALLOWED_ORIGIN }
          : {}),
        ...(process.env.PRICE_MONITOR_SOURCES_PATH
          ? { PRICE_MONITOR_SOURCES_PATH: process.env.PRICE_MONITOR_SOURCES_PATH }
          : {}),
        ...(process.env.PRICE_MONITOR_OUTPUT_PATH
          ? { PRICE_MONITOR_OUTPUT_PATH: process.env.PRICE_MONITOR_OUTPUT_PATH }
          : {}),
      },
    },
  ],
};
