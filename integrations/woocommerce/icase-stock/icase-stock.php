<?php
/**
 * Plugin Name: iCase CRM — Остаток на витрине
 * Description: Показывает доступное количество в iCase. Не меняет цены и остатки WooCommerce.
 * Version: 0.1.0
 */
defined('ABSPATH') || exit;

function icase_crm_showroom_stock($attrs) {
    $sku = is_array($attrs) ? ($attrs['sku'] ?? '') : '';
    if (!is_string($sku) || $sku === '' || strlen($sku) > 480 || trim($sku) !== $sku) {
        return '';
    }
    if (!defined('ICASE_WEB_STOCK_URL') || !defined('ICASE_WEB_STOCK_SECRET') ||
        !is_string(ICASE_WEB_STOCK_SECRET) || strlen(ICASE_WEB_STOCK_SECRET) < 32 ||
        !is_string(ICASE_WEB_STOCK_URL) || wp_parse_url(ICASE_WEB_STOCK_URL, PHP_URL_SCHEME) !== 'https') {
        return '';
    }
    static $rendered = array();
    if (array_key_exists($sku, $rendered)) {
        return $rendered[$sku];
    }
    // Prevent a page with many embeds from accumulating request timeouts.
    if (count($rendered) >= 2) {
        return '';
    }
    $rendered[$sku] = '';
    $body = wp_json_encode(array('skus' => array($sku)));
    if (!is_string($body)) {
        return '';
    }
    $time = (string) time();
    $signature = hash_hmac('sha256', "icase-web-stock/v1\n" . $time . "\n" . $body, ICASE_WEB_STOCK_SECRET);
    $r = wp_safe_remote_post(ICASE_WEB_STOCK_URL, array(
        'timeout' => 2, 'redirection' => 0, 'limit_response_size' => 2048, 'body' => $body,
        'headers' => array('content-type' => 'application/json', 'x-icase-time' => $time, 'x-icase-signature' => $signature),
    ));
    if (is_wp_error($r) || (int) wp_remote_retrieve_response_code($r) !== 200) {
        return '';
    }
    $data = json_decode(wp_remote_retrieve_body($r), true);
    $item = $data['items'][0] ?? null;
    if (($item['sku'] ?? null) !== $sku || !is_int($item['available'] ?? null) || $item['available'] < 0) {
        return '';
    }
    $label = $item['available'] === 0
        ? 'На витрине нет в наличии'
        : 'Доступно на витрине — ' . $item['available'] . ' шт.';
    $rendered[$sku] = '<p class="icase-showroom-stock">' . esc_html($label) . '</p>';
    return $rendered[$sku];
}

add_shortcode('icase_showroom_stock', 'icase_crm_showroom_stock');
