<?php
/**
 * Plugin Name: iCase CRM — Статус выдачи
 * Description: Показывает статус выдачи iCase владельцу заказа. Не меняет заказ или оплату WooCommerce.
 * Version: 0.1.0
 */
defined('ABSPATH') || exit;

function icase_crm_fulfillment_show($order) {
    if (!is_account_page() || !is_wc_endpoint_url('view-order') ||
        !is_user_logged_in() || !($order instanceof WC_Order) ||
        (int) $order->get_customer_id() !== get_current_user_id()) {
        return;
    }
    if (!defined('ICASE_WOO_STATUS_URL') || !defined('ICASE_WOO_STATUS_SECRET') ||
        !is_string(ICASE_WOO_STATUS_SECRET) || strlen(ICASE_WOO_STATUS_SECRET) < 32 ||
        !is_string(ICASE_WOO_STATUS_URL) || wp_parse_url(ICASE_WOO_STATUS_URL, PHP_URL_SCHEME) !== 'https') {
        return;
    }
    $id = (string) $order->get_id();
    if (!preg_match('/^[1-9][0-9]{0,15}$/D', $id)) {
        return;
    }
    $time = (string) time();
    $signature = hash_hmac('sha256', "icase-woo-status/v1\n" . $time . "\n" . $id, ICASE_WOO_STATUS_SECRET);
    $result = wp_safe_remote_post(ICASE_WOO_STATUS_URL, array(
        'timeout' => 2,
        'redirection' => 0,
        'limit_response_size' => 2048,
        'headers' => array('x-icase-order' => $id, 'x-icase-time' => $time, 'x-icase-signature' => $signature),
    ));
    if (is_wp_error($result) || wp_remote_retrieve_response_code($result) !== 200) {
        return;
    }
    $status = json_decode(wp_remote_retrieve_body($result), true);
    if (($status['id'] ?? null) !== $id || !is_string($status['fulfillment'] ?? null)) {
        return;
    }
    $labels = array(
        'awaiting_confirmation' => 'Уточняется',
        'reserved' => 'Товар зарезервирован',
        'ready' => 'Готов к выдаче',
        'collected' => 'Выдан в магазине',
        'partially_refunded' => 'Частичный возврат оформлен',
        'refunded' => 'Возврат оформлен',
        'cancelled' => 'Отменён',
    );
    if (isset($labels[$status['fulfillment']])) {
        echo '<p class="icase-order-fulfillment"><strong>Выдача в магазине</strong> — ' .
            esc_html($labels[$status['fulfillment']]) . '</p>';
    }
}

add_action('woocommerce_order_details_after_order_table', 'icase_crm_fulfillment_show');
