<?php
define('ABSPATH', __DIR__);
define('ICASE_WOO_STATUS_SECRET', str_repeat('read-test-key-', 3));
define('ICASE_WOO_STATUS_URL', 'https://example.invalid/functions/v1/workflow-woo-status');
class WC_Order {
    private $owner;
    public function __construct($owner) { $this->owner = $owner; }
    public function get_customer_id() { return $this->owner; }
    public function get_id() { return 803; }
}
$logged = true;
$endpoint = true;
$calls = 0;
$result = array('code' => 200, 'body' => '{"id":"803","fulfillment":"collected"}');
function check($good) { if (!$good) { throw new RuntimeException('Woo status test failed'); } }
function is_account_page() { return true; }
function is_wc_endpoint_url($name) { global $endpoint; return $endpoint && $name === 'view-order'; }
function is_user_logged_in() { global $logged; return $logged; }
function get_current_user_id() { return 10; }
function add_action($hook, $callback) { check($hook === 'woocommerce_order_details_after_order_table' && is_callable($callback)); }
function wp_parse_url($url, $component) { return parse_url($url, $component); }
function wp_safe_remote_post($url, $args) {
    global $calls, $result;
    ++$calls;
    check($url === ICASE_WOO_STATUS_URL && $args['timeout'] === 2 && $args['redirection'] === 0);
    $h = $args['headers'];
    check($h['x-icase-order'] === '803' && abs(time() - (int) $h['x-icase-time']) <= 1);
    check($h['x-icase-signature'] === hash_hmac('sha256', "icase-woo-status/v1\n" . $h['x-icase-time'] . "\n803", ICASE_WOO_STATUS_SECRET));
    return $result;
}
function is_wp_error($x) { return $x === false; }
function wp_remote_retrieve_response_code($x) { return $x['code']; }
function wp_remote_retrieve_body($x) { return $x['body']; }
function esc_html($x) { return htmlspecialchars($x); }
require __DIR__ . '/../icase-fulfillment/icase-fulfillment.php';
function render($owner) {
    ob_start();
    icase_crm_fulfillment_show(new WC_Order($owner));
    return ob_get_clean();
}
check(render(11) === '' && $calls === 0);
$logged = false;
check(render(10) === '' && $calls === 0);
$logged = true;
$endpoint = false;
check(render(10) === '' && $calls === 0);
$endpoint = true;
check(strpos(render(10), 'Выдан в магазине') !== false && $calls === 1);
$result['body'] = '{"id":"803","fulfillment":"refunded"}';
check(strpos(render(10), 'Возврат оформлен') !== false);
$result['body'] = '{"id":"804","fulfillment":"collected"}';
check(render(10) === '');
$result['body'] = '{"id":"803","fulfillment":"<script>"}';
check(render(10) === '');
$result = false;
check(render(10) === '');
echo "Woo status plugin tests passed\n";
