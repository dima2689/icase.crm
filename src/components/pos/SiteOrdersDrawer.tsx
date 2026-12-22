import { useCrmNetworkStatus } from '../../utils/offlineCatalogSync';
import { useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Drawer,
  Group,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { AlertCircle, CheckCircle2, Globe, Phone, User, XCircle } from 'lucide-react';
import {
  useCancelSiteOrder,
  useCompleteSiteOrder,
  type SiteOrderRecord,
} from '../../api/woo';
import { useResponsive } from '../../hooks/useResponsive';
import { formatDateTime, formatMoney, formatPhoneDisplay } from '../../utils/format';

export interface SiteOrdersDrawerProps {
  opened: boolean;
  onClose: () => void;
  orders: SiteOrderRecord[];
}

export function SiteOrdersDrawer({ opened, onClose, orders }: SiteOrdersDrawerProps) {
  const { isMobile } = useResponsive();
  const { online } = useCrmNetworkStatus();
  const completeMutation = useCompleteSiteOrder();
  const cancelMutation = useCancelSiteOrder();

  const [paymentMethods, setPaymentMethods] = useState<
    Record<string, 'cash' | 'card' | 'sbp'>
  >({});

  const handleComplete = async (order: SiteOrderRecord) => {
    const method = paymentMethods[order.id] ?? (order.paid ? 'card' : 'sbp');
    try {
      await completeMutation.mutateAsync({
        orderId: order.id,
        wooId: order.woo_id,
        payments: [{ method, amount: Number(order.total) || 0 }],
      });
      notifications.show({
        color: 'teal',
        title: `Заказ ${order.num} пробит на кассе`,
        message: order.woo_id
          ? `Резерв списан, статус «completed» отправлен в WooCommerce (#${order.woo_id})`
          : 'Резерв успешно списан в продажу',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Не удалось пробить интернет-заказ',
        message: err instanceof Error ? err.message : 'Проверьте открытую смену и резерв товара',
      });
    }
  };

  const handleCancel = async (order: SiteOrderRecord) => {
    try {
      await cancelMutation.mutateAsync({
        orderId: order.id,
        wooId: order.woo_id,
        reason: 'Отменён кассиром в POS',
      });
      notifications.show({
        color: 'orange',
        title: `Заказ ${order.num} отменён`,
        message: 'Зарезервированный товар возвращён в свободный остаток склада',
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Ошибка отмены заказа',
        message: err instanceof Error ? err.message : 'Попробуйте позже',
      });
    }
  };

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size={isMobile ? '100%' : 440}
      title={
        <Group gap="xs">
          <Globe size={18} color="#2563EB" />
          <Text fw={700} size="md">
            Интернет-заказы (WooCommerce)
          </Text>
          <Badge size="sm" color="blue" variant="light" className="tabular-nums">
            {orders.length}
          </Badge>
        </Group>
      }
    >
      <Stack gap="sm">
        {orders.length === 0 ? (
          <Paper p="lg" radius="md" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
            <Text size="sm" c="dimmed" ta="center">
              Новых интернет-заказов в резерве сейчас нет.
            </Text>
          </Paper>
        ) : (
          orders.map((order) => {
            const method = paymentMethods[order.id] ?? (order.paid ? 'card' : 'sbp');
            return (
              <Paper
                key={order.id}
                p="sm"
                radius="md"
                style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
              >
                <Stack gap="xs">
                  <Group justify="space-between" align="center" wrap="wrap" gap={6}>
                    <Group gap={6}>
                      <Text fw={700} size="sm">
                        {order.num}
                      </Text>
                      {order.woo_id && (
                        <Badge size="xs" variant="outline" color="blue">
                          WC #{order.woo_id}
                        </Badge>
                      )}
                      {order.paid && (
                        <Badge size="xs" variant="light" color="teal">
                          Оплачен онлайн
                        </Badge>
                      )}
                    </Group>
                    <Text size="xs" c="dimmed" className="tabular-nums">
                      {formatDateTime(order.created_at)}
                    </Text>
                  </Group>

                  {(order.name || order.phone) && (
                    <Group gap="md" wrap="wrap">
                      {order.name && (
                        <Group gap={4}>
                          <User size={13} color="#64748B" />
                          <Text size="xs">{order.name}</Text>
                        </Group>
                      )}
                      {order.phone && (
                        <Group gap={4}>
                          <Phone size={13} color="#64748B" />
                          <Text size="xs" className="tabular-nums">
                            {formatPhoneDisplay(order.phone)}
                          </Text>
                        </Group>
                      )}
                    </Group>
                  )}

                  {order.problems && (
                    <Alert color="orange" variant="light" p="xs" icon={<AlertCircle size={14} />}>
                      <Text size="xs">{order.problems}</Text>
                    </Alert>
                  )}

                  <Divider color="#E2E8F0" />

                  <Stack gap={4}>
                    {(Array.isArray(order.items) ? order.items : []).map((it, idx) => (
                      <Group key={idx} justify="space-between" wrap="nowrap" gap="xs">
                        <Box style={{ minWidth: 0, flex: 1 }}>
                          <Text size="xs" fw={500} lineClamp={1}>
                            {it.name || it.sku || 'Товар'}
                          </Text>
                          {it.sku && (
                            <Text size="10px" c="dimmed" className="mono-imei">
                              SKU: {it.sku}
                            </Text>
                          )}
                        </Box>
                        <Text size="xs" className="tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                          {it.qty ?? 1} × {formatMoney(Number(it.price) || 0)}
                        </Text>
                      </Group>
                    ))}
                  </Stack>

                  <Group justify="space-between" align="center" pt={2}>
                    <Text size="xs" c="dimmed">
                      Итого по заказу:
                    </Text>
                    <Text fw={800} size="md" c="#2563EB" className="tabular-nums">
                      {formatMoney(Number(order.total) || 0)}
                    </Text>
                  </Group>

                  <SegmentedControl
                    size="xs"
                    fullWidth
                    value={method}
                    onChange={(val) =>
                      setPaymentMethods((prev) => ({
                        ...prev,
                        [order.id]: val as 'cash' | 'card' | 'sbp',
                      }))
                    }
                    data={[
                      { label: 'СБП', value: 'sbp' },
                      { label: 'Карта', value: 'card' },
                      { label: 'Наличные', value: 'cash' },
                    ]}
                  />

                  <Group grow gap="xs">
                    <Button
                      size="xs"
                      variant="light"
                      color="red"
                      leftSection={<XCircle size={14} />}
                      loading={cancelMutation.isPending}
                      onClick={() => void handleCancel(order)}
                    >
                      Снять резерв
                    </Button>
                    <Tooltip disabled={online} label="Нет подключения к интернету" withArrow>
                      <Box component="span" style={{ display: 'inline-flex', flex: 1 }}>
                        <Button
                          size="xs"
                          fullWidth
                          color="teal"
                          leftSection={<CheckCircle2 size={14} />}
                          loading={completeMutation.isPending}
                          disabled={!online}
                          onClick={() => void handleComplete(order)}
                        >
                          Пробить чек
                        </Button>
                      </Box>
                    </Tooltip>
                  </Group>
                </Stack>
              </Paper>
            );
          })
        )}
      </Stack>
    </Drawer>
  );
}
