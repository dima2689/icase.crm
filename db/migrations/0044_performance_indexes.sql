-- 0044: Індекси для прискорення частих запитів

-- Пошук товарів по штрих-коду та артикулу (приймання, касса)
CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode) WHERE barcode IS NOT NULL AND barcode != '';
CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku) WHERE sku IS NOT NULL AND sku != '';

-- Пошук клієнтів по телефону (касса, ремонти)
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);

-- Залишки по складу (звіти, приймання)
CREATE INDEX IF NOT EXISTS idx_stock_warehouse ON stock(warehouse_id) WHERE qty > 0;
CREATE INDEX IF NOT EXISTS idx_stock_product_wh ON stock(product_id, warehouse_id);

-- Продажі по точці та даті (звіти)
CREATE INDEX IF NOT EXISTS idx_sales_point_date ON sales(point_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);

-- Ремонти по точці та статусу (дошка ремонтів)
CREATE INDEX IF NOT EXISTS idx_repairs_point_status ON repairs(point_id, status) WHERE status NOT IN ('done','cancel');
CREATE INDEX IF NOT EXISTS idx_repairs_customer ON repairs(customer_id);

-- Документи по складу та статусу (приймання, переміщення)
CREATE INDEX IF NOT EXISTS idx_stock_docs_wh_status ON stock_docs(wh_to, status) WHERE wh_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stock_docs_created ON stock_docs(created_at DESC);

-- Юніти (IMEI/SN) по статусу та товару (резервування)
CREATE INDEX IF NOT EXISTS idx_units_product_status ON units(product_id, status);
CREATE INDEX IF NOT EXISTS idx_units_code ON units(code) WHERE code IS NOT NULL;

-- Рухи товарів по складу (аналітика)
CREATE INDEX IF NOT EXISTS idx_movements_wh_date ON stock_movements(wh_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_movements_product ON stock_movements(product_id);

-- Фінансові операції по рахунку та даті (звіти)
CREATE INDEX IF NOT EXISTS idx_fin_ops_account_date ON fin_ops(account_id, at DESC);

-- Задачі по виконавцю та статусу (канбан)
CREATE INDEX IF NOT EXISTS idx_tasks_assignee_status ON tasks(assignee, status) WHERE status != 'done';

-- Часткові індекси для активних записів
CREATE INDEX IF NOT EXISTS idx_products_active ON products(id) WHERE archived = false;
CREATE INDEX IF NOT EXISTS idx_customers_active ON customers(id) WHERE merged_into IS NULL;
