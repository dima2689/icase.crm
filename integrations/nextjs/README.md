# iCase CRM ↔ сайт на Next (App Router)

Готовый серверный комплект двусторонней интеграции витрины Next с iCase CRM: каталог и б/у устройства по IMEI, заказы с резервированием, 5-шаговый калькулятор и заявки Trade-In, заявки на ремонт, предзаказ и обратный звонок, онлайн-согласование ремонта и мгновенный сброс кэша по вебхукам CRM.

## 1. Переменные окружения сервера
```env
ICASE_API_URL=<API_ORIGIN>/functions/v1/site-api
ICASE_API_KEY=…        # CRM → Настройки → Сайт → «Ключ API»
ICASE_HOOK_SECRET=…    # CRM → Настройки → Сайт → «Секрет уведомлений»
```
Не используйте префикс `NEXT_PUBLIC_` — ключи остаются только на сервере.

## 2. Состав комплекта
- `lib/icase.ts` — функции `getCatalog`, `getProduct`, `getProductBySku`, `getProductById`, `getCategories`, `createOrder`, `cancelOrder`, `markOrderPaid`, `getOrderStatus`, `createTradeInRequest`, `getTradeInCatalog`, `createInquiry`, `createServiceRequest`, `createPreorderRequest`, `getInquiryStatus`, `getCustomerProfile`, `getRepairQuote`, `getRepairStatus`, `decideRepair`.
- `app/api/icase/route.ts` — вебхук от CRM (`X-Icase-Signature` HMAC-SHA256): сбрасывает кэш каталога (`revalidateTag`) и принимает обновления статусов `orders[]` и `inquiries[]`.
- `app/api/order/route.ts` — оформление заказа с проверкой актуальной цены и остатка в CRM и поддержкой встроенного `trade_in`.
- `app/api/tradein/route.ts` — `GET` справочника моделей для калькулятора и `POST` заявки на оценку Trade-In (`ЗС-…`).
- `app/api/inquiry/route.ts` — `POST` заявок на сервис и ремонт, предзаказ, лист ожидания и покупку в 1 клик + `GET` статуса заявки.
- `app/repair/approve/page.tsx` — готовая страница согласования сметы ремонта клиентом по ссылке из сообщения.

## 3. Настройка в CRM
Откройте **Настройки → Сайт**:
1. Выберите режим **«Свой сайт (Next, icase-store, CMS)»**.
2. Включите отдачу каталога, приём заказов и приём заявок, отметьте склады витрины.
3. Укажите адрес вебхука `<SITE_ORIGIN>/api/icase` (и при наличии headless WordPress — адрес моста `<CMS_ORIGIN>`) и нажмите **«Проверить подключение»**.