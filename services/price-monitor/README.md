# Автономный парсер и HTTP-сервис мониторинга цен (`@icase/price-monitor`)

Изолированный микросервис на **Node.js 18+ / TypeScript / Cheerio**, который собирает оптовые прайсы поставщиков из публичных лент Telegram (`https://t.me/s/{username}`) и розничные цены конкурентов (`@GStore52`, `https://iphomania.com/`, `https://iphoriya.ru/` со строгим приоритетом скидочных цен `<ins>` / `sale_price` над зачёркнутыми `<del>`).

Результаты нормализуются к единому `normalizedKey` (например, `apple_iphone_16_pro_256gb`) и атомарно записываются в `public/data/market-prices.json` (или в директорию собранного фронтенда CRM).

## 1. Установка и однократный тестовый запуск на сервере

```bash
cd /opt/icase/app/services/price-monitor
npm install
npm run build

# Проверка автотестов парсера (Telegram + скидочные цены iphoriya.ru / iphomania.com)
npm test

# Однократный боевой сбор прайсов со всех включённых источников в sources.json
npm run parse
```

Для прямой записи обновлённого JSON сразу в раздаваемую Caddy директорию фронтенда CRM можно запустить сервер/парсер или настроить симлинк:

```bash
mkdir -p /var/www/icase-crm/data
ln -sfn /opt/icase/app/public/data/market-prices.json /var/www/icase-crm/data/market-prices.json
```

## 2. Запуск лёгкого HTTP-сервера (`:4090`) для кнопки «Обновить прайсы» и управления источниками из CRM

HTTP-сервер слушает порт `4090` (CORS включён) и обрабатывает:
- `GET /api/market-prices` — текущий снимок цен + список источников;
- `POST /api/market-prices/refresh` — ручной запуск парсинга из интерфейса CRM;
- `GET /api/market-prices/sources` и `PUT /api/market-prices/sources` — включение/выключение и добавление Telegram-каналов и сайтов из модалки «Источники».

### Вариант А: запуск через `systemd` (рекомендуется для VDS Ubuntu/Debian)

Создайте `/etc/systemd/system/icase-price-monitor.service`:

```ini
[Unit]
Description=iCase Price Monitor HTTP & Parser Service
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/icase/app/services/price-monitor
Environment=NODE_ENV=production
Environment=PRICE_MONITOR_PORT=4090
Environment=PRICE_MONITOR_HOST=127.0.0.1
ExecStart=/usr/bin/node /opt/icase/app/services/price-monitor/dist/server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Активируйте сервис:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now icase-price-monitor.service
sudo systemctl status icase-price-monitor.service
```

*(Опционально в `Caddyfile` домена `crm.icase-dzr.ru` для работы по HTTPS без проброса порта наружу):*

```caddyfile
handle /api/market-prices* {
    reverse_proxy 127.0.0.1:4090
}
```

### Вариант Б: запуск через `pm2`

```bash
cd /opt/icase/app/services/price-monitor
npm run build
pm2 start dist/server.js --name icase-price-monitor
pm2 save
```

## 3. Автоматическое обновление каждые 2 часа (`crontab`)

Откройте `crontab -e` и добавьте строку:

```cron
0 */2 * * * cd /opt/icase/app/services/price-monitor && /usr/bin/node dist/index.js >> /var/log/icase-price-monitor.log 2>&1
```

Либо дёргайте локальный HTTP-воркер по расписанию:

```cron
0 */2 * * * curl -fsS -X POST http://127.0.0.1:4090/api/market-prices/refresh >/dev/null 2>&1
```
