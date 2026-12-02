<?php
define('ABSPATH', __DIR__);
define('ICASE_WEB_STOCK_SECRET', str_repeat('stock-test-key-', 3));
define('ICASE_WEB_STOCK_URL', 'https://example.invalid/functions/v1/workflow-web-stock');
$calls = 0;
function check($good) { if (!$good) { throw new RuntimeException('Stock widget test failed'); } }
function add_shortcode($tag, $fn) { check($tag === 'icase_showroom_stock' && is_callable($fn)); }
function wp_parse_url($url, $component) { return parse_url($url, $component); }
function wp_json_encode($value) { return json_encode($value); }
function wp_safe_remote_post($url, $args) {
    global $calls;
    ++$calls;
    $h = $args['headers'];
    $body = $args['body'];
    $sku = json_decode($body, true)['skus'][0];
    check($url === ICASE_WEB_STOCK_URL && $args['timeout'] === 2 && $args['redirection'] === 0);
    check($h['x-icase-signature'] === hash_hmac('sha256', "icase-web-stock/v1\n" . $h['x-icase-time'] . "\n" . $body, ICASE_WEB_STOCK_SECRET));
    return array('code' => 200, 'body' => json_encode(array('items' => $sku === 'GLASS' ? array(array('sku' => 'GLASS','available' => 0)) : array())));
}
function is_wp_error($value) { return $value === false; }
function wp_remote_retrieve_response_code($value) { return $value['code']; }
function wp_remote_retrieve_body($value) { return $value['body']; }
function esc_html($value) { return htmlspecialchars($value); }
require __DIR__ . '/../icase-stock/icase-stock.php';
check(icase_crm_showroom_stock(array()) === '' && $calls === 0);
check(strpos(icase_crm_showroom_stock(array('sku' => 'GLASS')), 'нет в наличии') !== false && $calls === 1);
check(icase_crm_showroom_stock(array('sku' => 'GLASS')) !== '' && $calls === 1);
check(icase_crm_showroom_stock(array('sku' => 'HIDDEN')) === '' && $calls === 2);
check(icase_crm_showroom_stock(array('sku' => 'TOO-MANY')) === '' && $calls === 2);
echo "Stock widget tests passed\n";
