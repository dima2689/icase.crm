import { useEffect, useState } from 'react';
import { Badge, Box, Divider, Group, Paper, ScrollArea, Stack, Text, ThemeIcon } from '@mantine/core';
import { ArrowRightLeft, CheckCircle2, ShoppingBag, Store, Tag } from 'lucide-react';
import {
  displayId,
  readCustomerDisplayState,
  subscribeCustomerDisplayState,
  type CustomerDisplayState,
} from '../../features/pos/customerDisplaySync';
import { formatMoney, fromKopeks } from '../../utils/format';

function formatKopeks(kopeks: number): string {
  return formatMoney(fromKopeks(Math.max(0, kopeks)));
}

const PAYMENT_MODE_LABELS: Record<NonNullable<CustomerDisplayState['paymentMode']>, string> = {
  cash: 'Наличные',
  card: 'Карта',
  sbp: 'СБП',
  split: 'Смешанная оплата',
};

export function CustomerDisplayPage() {
  const [state, setState] = useState<CustomerDisplayState>(() => readCustomerDisplayState());

  useEffect(() => {
    document.title = `Экран покупателя · ${state.storeName || 'iCase'}`;
  }, [state.storeName]);

  useEffect(() => {
    return subscribeCustomerDisplayState((next) => {
      setState(next);
    });
  }, []);

  const totalCount = state.items.reduce((sum, item) => sum + item.qty, 0);
  const isEmpty = state.items.length === 0;

  return (
    <Box
      mih="100dvh"
      p={{ base: 'md', sm: 'xl' }}
      style={{
        backgroundColor: '#F8FAFC',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Шапка магазина */}
      <Group justify="space-between" align="center" mb="lg" wrap="wrap" gap="sm">
        <Group gap="sm">
          <ThemeIcon size={44} radius="md" color="blue" variant="light">
            <Store size={22} />
          </ThemeIcon>
          <div>
            <Text fw={700} fz={{ base: 'lg', sm: 'xl' }} c="#0F172A" lh={1.2}>
              {state.storeName || 'iCase'}
            </Text>
            <Text fz="xs" c="dimmed">
              Экран покупателя
            </Text>
          </div>
        </Group>

        <Badge
          size="lg"
          radius="sm"
          variant="light"
          color={state.status === 'paid' ? 'teal' : isEmpty ? 'gray' : 'blue'}
        >
          {state.status === 'paid'
            ? 'Чек оплачен'
            : isEmpty
              ? 'Ожидание заказа'
              : `Позиций: ${totalCount}`}
        </Badge>
      </Group>

      {/* Основное содержимое */}
      {state.status === 'paid' ? (
        <Paper
          withBorder
          radius="lg"
          p={{ base: 'xl', sm: 48 }}
          style={{
            flex: 1,
            backgroundColor: '#FFFFFF',
            borderColor: '#E2E8F0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Stack align="center" gap="md" ta="center">
            <ThemeIcon size={80} radius="xl" color="teal" variant="light">
              <CheckCircle2 size={44} />
            </ThemeIcon>
            <Text fw={700} fz={{ base: 28, sm: 38 }} c="#0F172A">
              Спасибо за покупку!
            </Text>
            <Text fz={{ base: 'md', sm: 'lg' }} c="dimmed" maw={480}>
              Ваш чек успешно оформлен. Будем рады видеть вас снова в {state.storeName || 'iCase'}.
            </Text>
          </Stack>
        </Paper>
      ) : isEmpty ? (
        <Paper
          withBorder
          radius="lg"
          p={{ base: 'xl', sm: 48 }}
          style={{
            flex: 1,
            backgroundColor: '#FFFFFF',
            borderColor: '#E2E8F0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Stack align="center" gap="md" ta="center">
            <ThemeIcon size={84} radius="xl" color="blue" variant="light">
              <ShoppingBag size={42} />
            </ThemeIcon>
            <Text fw={700} fz={{ base: 26, sm: 36 }} c="#0F172A">
              Добро пожаловать в {state.storeName || 'iCase'}
            </Text>
            <Text fz={{ base: 'md', sm: 'lg' }} c="dimmed" maw={520}>
              {displayId
                ? 'Здесь отобразятся выбранные товары, скидки, зачёт Trade-In и итоговая сумма к оплате.'
                : 'В кассе нажмите «Открыть экран покупателя», чтобы связать этот экран с нужным чеком.'}
            </Text>
          </Stack>
        </Paper>
      ) : (
        <Group
          align="stretch"
          gap="lg"
          style={{ flex: 1, minHeight: 0 }}
          wrap="wrap"
        >
          {/* Список позиций */}
          <Paper
            withBorder
            radius="lg"
            p={{ base: 'md', sm: 'lg' }}
            style={{
              flex: '2 1 360px',
              backgroundColor: '#FFFFFF',
              borderColor: '#E2E8F0',
              display: 'flex',
              flexDirection: 'column',
              minWidth: 0,
            }}
          >
            <Text fw={700} fz="sm" c="dimmed" tt="uppercase" mb="sm">
              Ваш заказ
            </Text>
            <Divider color="#E2E8F0" mb="sm" />
            <ScrollArea style={{ flex: 1 }} offsetScrollbars>
              <Stack gap="sm">
                {state.items.map((item) => (
                  <Group
                    key={item.id}
                    justify="space-between"
                    align="flex-start"
                    wrap="nowrap"
                    gap="md"
                    p="sm"
                    style={{
                      borderRadius: 10,
                      backgroundColor: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                    }}
                  >
                    <Box style={{ minWidth: 0, flex: 1 }}>
                      <Text fw={600} fz={{ base: 'md', sm: 'lg' }} c="#0F172A" lineClamp={2}>
                        {item.name}
                      </Text>
                      <Group gap="xs" mt={4}>
                        <Text fz="sm" c="dimmed" className="tabular-nums">
                          {item.qty} × {formatKopeks(item.unitPriceKopeks)}
                        </Text>
                        {item.discountKopeks > 0 && (
                          <Badge size="sm" variant="light" color="teal" leftSection={<Tag size={11} />}>
                            Скидка {formatKopeks(item.discountKopeks)}
                          </Badge>
                        )}
                      </Group>
                    </Box>
                    <Text
                      fw={700}
                      fz={{ base: 'md', sm: 'xl' }}
                      c="#0F172A"
                      className="tabular-nums"
                      style={{ whiteSpace: 'nowrap' }}
                    >
                      {formatKopeks(item.lineTotalKopeks)}
                    </Text>
                  </Group>
                ))}
              </Stack>
            </ScrollArea>
          </Paper>

          {/* Итог к оплате */}
          <Paper
            withBorder
            radius="lg"
            p={{ base: 'lg', sm: 'xl' }}
            style={{
              flex: '1 1 280px',
              backgroundColor: '#FFFFFF',
              borderColor: '#E2E8F0',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              minWidth: 0,
            }}
          >
            <Stack gap="md">
              <Text fw={700} fz="sm" c="dimmed" tt="uppercase">
                Расчёт
              </Text>
              <Divider color="#E2E8F0" />

              <Group justify="space-between">
                <Text fz="md" c="#475569">
                  Товары и услуги ({totalCount})
                </Text>
                <Text fz="md" fw={600} c="#0F172A" className="tabular-nums">
                  {formatKopeks(state.grossKopeks)}
                </Text>
              </Group>

              {state.discountKopeks > 0 && (
                <Group justify="space-between">
                  <Text fz="md" c="teal.7">
                    Скидка
                  </Text>
                  <Text fz="md" fw={600} c="teal.7" className="tabular-nums">
                    −{formatKopeks(state.discountKopeks)}
                  </Text>
                </Group>
              )}

              {state.tradeInEnabled && state.tradeInKopeks > 0 && (
                <Paper
                  withBorder
                  radius="md"
                  p="sm"
                  style={{ backgroundColor: '#F0F9FF', borderColor: '#BAE6FD' }}
                >
                  <Group justify="space-between" wrap="nowrap" gap="xs">
                    <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                      <ArrowRightLeft size={16} color="#0284C7" />
                      <Text fz="sm" fw={600} c="#0369A1" lineClamp={1}>
                        Trade-In{state.tradeInDevice ? `: ${state.tradeInDevice}` : ''}
                      </Text>
                    </Group>
                    <Text fz="sm" fw={700} c="#0369A1" className="tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                      −{formatKopeks(state.tradeInKopeks)}
                    </Text>
                  </Group>
                </Paper>
              )}

              {state.paymentMode && (
                <Group justify="space-between">
                  <Text fz="sm" c="dimmed">
                    Способ оплаты
                  </Text>
                  <Badge variant="outline" color="blue" size="md">
                    {PAYMENT_MODE_LABELS[state.paymentMode]}
                  </Badge>
                </Group>
              )}
            </Stack>

            <Box mt="xl" pt="lg" style={{ borderTop: '2px solid #E2E8F0' }}>
              <Text fz="sm" fw={600} c="dimmed" tt="uppercase" mb={4}>
                К оплате
              </Text>
              <Text
                fw={800}
                fz={{ base: 36, sm: 52 }}
                c="#0F172A"
                lh={1.05}
                className="tabular-nums"
              >
                {formatKopeks(state.totalKopeks)}
              </Text>
            </Box>
          </Paper>
        </Group>
      )}
    </Box>
  );
}

export default CustomerDisplayPage;
