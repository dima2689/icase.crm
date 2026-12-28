import { usePermissions } from '../../auth/permissions';
import { useEffect, useState } from 'react';
import { SafeDrawer } from '../../core/ui';
import {
  ActionIcon,
  Alert,
  Anchor,
  Avatar,
  Badge,
  Box,
  Button,
  CopyButton,
  Divider,
  Group,
  Paper,
  ScrollArea,
  SimpleGrid,
  Skeleton,
  Stack,
  Tabs,
  Text,
  Tooltip,
} from '@mantine/core';
import { useResponsive } from '../../hooks/useResponsive';
import {
  AlertCircle,
  ArrowLeftRight,
  Award,
  Calendar,
  Check,
  Copy,
  Edit3,
  ExternalLink,
  Mail,
  MessageSquareText,
  Phone,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Wrench,
} from 'lucide-react';
import { useClientHistory } from '../../api/clients';
import { useShopSettings } from '../../api/pos';
import { MessengerActionMenu } from '../../components/MessengerActionMenu';
import {
  REPAIR_STATUS_META,
  type ClientPurchaseItemRecord,
  type ClientRecord,
  type StaffProfile,
} from '../../api/types';
import {
  extractPhone10,
  formatDateShort,
  formatDateTime,
  formatMoney,
} from '../../utils/format';

function getClientInitials(name: string): string {
  const parts = name
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-zА-Яа-яЁё0-9]/g, ''))
    .filter(Boolean);
  if (parts.length === 0) return 'КЛ';
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

function renderWarrantyBadge(item: ClientPurchaseItemRecord) {
  if (item.warrantyStatus === 'returned') {
    return (
      <Badge color="red" variant="light" size="sm">
        Возврат
      </Badge>
    );
  }
  if (item.warrantyStatus === 'active' && item.warrantyUntil) {
    return (
      <Badge color="teal" variant="light" size="sm">
        Активна до {formatDateShort(item.warrantyUntil)}
      </Badge>
    );
  }
  if (item.warrantyStatus === 'expired' && item.warrantyUntil) {
    return (
      <Badge color="gray" variant="light" size="sm">
        Истекла {formatDateShort(item.warrantyUntil)}
      </Badge>
    );
  }
  return (
    <Badge color="gray" variant="outline" size="xs" c="dimmed">
      Без гарантии
    </Badge>
  );
}

function CopyCodeInline({ code }: { code: string }) {
  if (!code) return null;
  return (
    <Group gap={4} wrap="nowrap">
      <Text size="xs" className="mono-imei" c="dimmed">
        {code}
      </Text>
      <CopyButton value={code} timeout={1400}>
        {({ copied, copy }) => (
          <Tooltip label={copied ? 'Скопировано' : 'Копировать IMEI / S/N'} withArrow>
            <ActionIcon
              size="xs"
              variant="subtle"
              color={copied ? 'teal' : 'gray'}
              onClick={(e) => {
                e.stopPropagation();
                copy();
              }}
              aria-label="Копировать серийный номер"
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
            </ActionIcon>
          </Tooltip>
        )}
      </CopyButton>
    </Group>
  );
}

interface ClientDetailsDrawerProps {
  client: ClientRecord | null;
  opened: boolean;
  onClose: () => void;
  staff: StaffProfile;
  onEditClient: (client: ClientRecord) => void;
  onStartSaleForClient: (client: ClientRecord) => void;
  onStartRepairForClient: (client: ClientRecord) => void;
  onOpenRepairOrder?: (repairId: string) => void;
}

export function ClientDetailsDrawer({
  client,
  opened,
  onClose,
  staff,
  onEditClient,
  onStartSaleForClient,
  onStartRepairForClient,
  onOpenRepairOrder,
}: ClientDetailsDrawerProps) {
  const { isMobile } = useResponsive();
  const shopSettingsQuery = useShopSettings();
  const [activeTab, setActiveTab] = useState<string>('purchases');

  useEffect(() => {
    if (opened && client) {
      if (client.purchasesCount === 0 && client.repairsCount > 0) {
        setActiveTab('repairs');
      } else if (
        client.purchasesCount === 0 &&
        client.repairsCount === 0 &&
        client.tradeInCount > 0
      ) {
        setActiveTab('tradein');
      } else {
        setActiveTab('purchases');
      }
    }
  }, [opened, client?.id]);

  const historyQuery = useClientHistory(opened && client ? client.id : null);
  const history = historyQuery.data;

  const perms = usePermissions(staff);
  const canEdit = perms.canManageClients;
  const canPos = perms.canAccessSection('pos');
  const canRepairs = perms.canAccessSection('repairs');

  if (!client) return null;

  const phone10 = extractPhone10(client.phone);
  const telHref = phone10.length === 10 ? `tel:+7${phone10}` : undefined;
  const copyPhoneValue =
    phone10.length === 10 ? `+7${phone10}` : client.phoneDisplay || client.phone;

  const purchasesList = history?.purchases ?? [];
  const repairsList = history?.repairs ?? [];
  const tradeInsList = history?.tradeIns ?? [];
  const bonusBalance = history?.bonusBalance ?? 0;
  const activeWarrantiesCount = history?.activeWarrantiesCount ?? 0;

  const avgCheck =
    client.purchasesCount > 0
      ? Math.round(client.totalPurchasesAmount / client.purchasesCount)
      : 0;

  return (
    <SafeDrawer
      opened={opened}
      onClose={onClose}
      position="right"
      size={isMobile ? '100%' : 'lg'}
      padding={0}
      withCloseButton
      title={
        <Group gap="xs" px="md" pt="xs">
          <Text fw={700} size="md">
            Карточка клиента
          </Text>
          {client.discount > 0 && (
            <Badge color="blue" variant="light" size="sm" className="tabular-nums">
              Скидка {client.discount}%
            </Badge>
          )}
          {bonusBalance > 0 && (
            <Badge
              color="grape"
              variant="light"
              size="sm"
              leftSection={<Award size={11} />}
              className="tabular-nums"
            >
              {formatMoney(bonusBalance)} бонусов
            </Badge>
          )}
        </Group>
      }
      styles={{
        header: {
          borderBottom: '1px solid #E2E8F0',
          paddingBottom: 12,
          marginBottom: 0,
          backgroundColor: '#FFFFFF',
        },
        body: {
          height: 'calc(100dvh - 58px)',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: '#F8FAFC',
        },
      }}
    >
      <ScrollArea style={{ flex: 1, minHeight: 0 }} px="md" py="md">
        <Stack gap="md">
          {/* Шапка карточки клиента */}
          <Paper
            p="md"
            radius="md"
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
          >
            <Stack gap="sm">
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Group gap="sm" align="flex-start" wrap="nowrap" style={{ minWidth: 0 }}>
                  <Avatar
                    size={46}
                    radius="md"
                    color={client.blacklisted ? 'red' : 'blue'}
                    variant="light"
                  >
                    {getClientInitials(client.name)}
                  </Avatar>
                  <Box style={{ minWidth: 0 }}>
                    <Group gap={6} wrap="wrap">
                      <Text fw={700} size="lg" lh={1.25} style={{ wordBreak: 'break-word' }}>
                        {client.name}
                      </Text>
                      {client.blacklisted && (
                        <Badge color="red" variant="filled" size="xs">
                          Чёрный список
                        </Badge>
                      )}
                    </Group>

                    <Group gap="xs" mt={6} wrap="wrap">
                      {client.phoneDisplay ? (
                        <Group gap={4} wrap="nowrap">
                          <Phone size={14} color="#2563EB" />
                          {telHref ? (
                            <Anchor
                              href={telHref}
                              fw={600}
                              size="sm"
                              c="blue.7"
                              className="tabular-nums"
                            >
                              {client.phoneDisplay}
                            </Anchor>
                          ) : (
                            <Text fw={600} size="sm" className="tabular-nums">
                              {client.phoneDisplay}
                            </Text>
                          )}
                          <CopyButton value={copyPhoneValue} timeout={1500}>
                            {({ copied, copy }) => (
                              <Tooltip
                                label={copied ? 'Номер скопирован' : 'Копировать телефон'}
                                withArrow
                              >
                                <ActionIcon
                                  size="sm"
                                  variant="subtle"
                                  color={copied ? 'teal' : 'gray'}
                                  onClick={copy}
                                  aria-label="Копировать телефон клиента"
                                >
                                  {copied ? <Check size={14} /> : <Copy size={14} />}
                                </ActionIcon>
                              </Tooltip>
                            )}
                          </CopyButton>
                        </Group>
                      ) : (
                        <Text size="sm" c="dimmed">
                          Телефон не указан
                        </Text>
                      )}

                      {client.phone2Display && (
                        <Text size="xs" c="dimmed" className="tabular-nums">
                          Доп.: {client.phone2Display}
                        </Text>
                      )}

                      <MessengerActionMenu
                        phone={client.phone || client.phoneDisplay}
                        context="client"
                        defaultTemplateId="general_client"
                        variables={{
                          clientName: client.name,
                          model: repairsList[0]?.device,
                          orderNumber: repairsList[0]?.num,
                          sum: repairsList[0]?.displayAmount,
                          storeName: shopSettingsQuery.data?.shopName || 'iCase',
                        }}
                      />
                    </Group>
                  </Box>
                </Group>

                {canEdit && (
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<Edit3 size={14} />}
                    onClick={() => onEditClient(client)}
                  >
                    Редактировать
                  </Button>
                )}
              </Group>

              {client.blacklisted && (
                <Alert color="red" variant="light" icon={<ShieldAlert size={16} />} py="xs">
                  <Text size="xs" fw={600}>
                    {client.blackReason || 'Клиент внесён в чёрный список магазина'}
                  </Text>
                </Alert>
              )}

              {(client.tags.length > 0 || client.email || client.birthday || client.source) && (
                <Group gap="xs" wrap="wrap">
                  {client.tags.map((tag) => (
                    <Badge key={tag} color="blue" variant="outline" size="xs">
                      {tag}
                    </Badge>
                  ))}
                  {client.source && (
                    <Badge color="gray" variant="light" size="xs">
                      Источник: {client.source}
                    </Badge>
                  )}
                  {client.email && (
                    <Group gap={4} wrap="nowrap">
                      <Mail size={12} color="#64748B" />
                      <Text size="xs" c="dimmed">
                        {client.email}
                      </Text>
                    </Group>
                  )}
                  {client.birthday && (
                    <Group gap={4} wrap="nowrap">
                      <Calendar size={12} color="#64748B" />
                      <Text size="xs" c="dimmed" className="tabular-nums">
                        ДР: {formatDateShort(client.birthday)}
                      </Text>
                    </Group>
                  )}
                </Group>
              )}

              {client.note && (
                <Paper
                  p="xs"
                  radius="sm"
                  style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                >
                  <Group gap={6} align="flex-start" wrap="nowrap">
                    <MessageSquareText
                      size={15}
                      color="#475569"
                      style={{ marginTop: 2, flexShrink: 0 }}
                    />
                    <Text size="xs" c="dark.7" style={{ whiteSpace: 'pre-wrap' }}>
                      {client.note}
                    </Text>
                  </Group>
                </Paper>
              )}

              <Divider color="#E2E8F0" />

              {/* Компактная сводка LTV / покупок / ремонтов / гарантий */}
              <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
                <Paper
                  p="xs"
                  radius="sm"
                  style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                >
                  <Text size="xs" c="dimmed">
                    LTV / Общая сумма
                  </Text>
                  <Text fw={700} size="sm" mt={2} className="tabular-nums" c="dark.9">
                    {formatMoney(client.ltvAmount)}
                  </Text>
                  <Text size="11px" c="dimmed" className="tabular-nums">
                    покупки: {formatMoney(client.totalPurchasesAmount)}
                  </Text>
                </Paper>

                <Paper
                  p="xs"
                  radius="sm"
                  style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                >
                  <Text size="xs" c="dimmed">
                    Покупок
                  </Text>
                  <Text fw={700} size="sm" mt={2} className="tabular-nums">
                    {client.purchasesCount}
                  </Text>
                  <Text size="11px" c="dimmed" className="tabular-nums">
                    ср. чек {formatMoney(avgCheck)}
                  </Text>
                </Paper>

                <Paper
                  p="xs"
                  radius="sm"
                  style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                >
                  <Text size="xs" c="dimmed">
                    Ремонтов
                  </Text>
                  <Text fw={700} size="sm" mt={2} className="tabular-nums">
                    {client.repairsCount}
                  </Text>
                  <Text size="11px" c="dimmed" className="tabular-nums">
                    сервис: {formatMoney(client.totalRepairsAmount)}
                  </Text>
                </Paper>

                <Paper
                  p="xs"
                  radius="sm"
                  style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                >
                  <Text size="xs" c="dimmed">
                    Активных гарантий
                  </Text>
                  <Group gap={4} mt={2} align="center">
                    <ShieldCheck
                      size={14}
                      color={activeWarrantiesCount > 0 ? '#0D9488' : '#94A3B8'}
                    />
                    <Text
                      fw={700}
                      size="sm"
                      className="tabular-nums"
                      c={activeWarrantiesCount > 0 ? 'teal.7' : 'dark.7'}
                    >
                      {historyQuery.isLoading ? '…' : activeWarrantiesCount}
                    </Text>
                  </Group>
                  <Text size="11px" c="dimmed" className="tabular-nums">
                    визит: {formatDateShort(client.lastVisitAt)}
                  </Text>
                </Paper>
              </SimpleGrid>
            </Stack>
          </Paper>

          {/* Вкладки истории клиента */}
          <Paper
            p="sm"
            radius="md"
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0' }}
          >
            <Tabs value={activeTab} onChange={(v) => v && setActiveTab(v)}>
              <Box className="crm-scroll-strip">
                <Tabs.List grow={!isMobile} style={{ flexWrap: 'nowrap' }}>
                <Tabs.Tab
                  value="purchases"
                  leftSection={<ShoppingBag size={14} />}
                  rightSection={
                    <Badge size="xs" variant="light" color="blue" className="tabular-nums">
                      {history ? purchasesList.length : client.purchasesCount}
                    </Badge>
                  }
                >
                  Покупки и гарантии
                </Tabs.Tab>
                <Tabs.Tab
                  value="repairs"
                  leftSection={<Wrench size={14} />}
                  rightSection={
                    <Badge size="xs" variant="light" color="indigo" className="tabular-nums">
                      {history ? repairsList.length : client.repairsCount}
                    </Badge>
                  }
                >
                  Ремонты
                </Tabs.Tab>
                <Tabs.Tab
                  value="tradein"
                  leftSection={<ArrowLeftRight size={14} />}
                  rightSection={
                    <Badge size="xs" variant="light" color="teal" className="tabular-nums">
                      {history ? tradeInsList.length : client.tradeInCount}
                    </Badge>
                  }
                >
                  Trade-In
                </Tabs.Tab>
                </Tabs.List>
              </Box>

              {historyQuery.isError && (
                <Alert
                  mt="md"
                  color="red"
                  variant="light"
                  icon={<AlertCircle size={16} />}
                  title="Не удалось загрузить историю клиента"
                >
                  <Group justify="space-between" align="center">
                    <Text size="xs">
                      {historyQuery.error instanceof Error
                        ? historyQuery.error.message
                        : 'Проверьте соединение с сервером'}
                    </Text>
                    <Button
                      size="compact-xs"
                      variant="light"
                      color="red"
                      leftSection={<RefreshCw size={12} />}
                      onClick={() => void historyQuery.refetch()}
                    >
                      Повторить
                    </Button>
                  </Group>
                </Alert>
              )}

              {/* ВКЛАДКА 1: ПОКУПКИ И ГАРАНТИИ */}
              <Tabs.Panel value="purchases" pt="md">
                {historyQuery.isLoading ? (
                  <Stack gap="xs">
                    <Skeleton height={86} radius="md" />
                    <Skeleton height={86} radius="md" />
                  </Stack>
                ) : purchasesList.length === 0 ? (
                  <Stack align="center" py="xl" gap="xs">
                    <ShoppingBag size={28} color="#94A3B8" />
                    <Text size="sm" fw={600} c="dark.6">
                      Покупок у клиента пока нет
                    </Text>
                    <Text size="xs" c="dimmed" ta="center">
                      Все кассовые чеки, серийные номера IMEI и сроки гарантии появятся здесь
                    </Text>
                  </Stack>
                ) : (
                  <Stack gap="sm">
                    {purchasesList.map((sale) => (
                      <Paper
                        key={sale.id}
                        p="sm"
                        radius="md"
                        style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                      >
                        <Group justify="space-between" align="center" mb="xs" wrap="wrap">
                          <Group gap="xs">
                            <Text fw={700} size="sm" className="tabular-nums">
                              Чек {sale.num}
                            </Text>
                            <Text size="xs" c="dimmed" className="tabular-nums">
                              {formatDateTime(sale.createdAt)}
                            </Text>
                            {sale.status === 'returned' && (
                              <Badge color="red" variant="light" size="xs">
                                Полный возврат
                              </Badge>
                            )}
                            {sale.status === 'partial' && (
                              <Badge color="orange" variant="light" size="xs">
                                Частичный возврат
                              </Badge>
                            )}
                          </Group>

                          <Group gap="xs">
                            {sale.tradeInAmount > 0 && (
                              <Badge
                                color="teal"
                                variant="outline"
                                size="xs"
                                className="tabular-nums"
                              >
                                Trade-In −{formatMoney(sale.tradeInAmount)}
                              </Badge>
                            )}
                            <Text fw={700} size="sm" className="tabular-nums" c="dark.9">
                              {formatMoney(sale.total)}
                            </Text>
                          </Group>
                        </Group>

                        {sale.items.length > 0 ? (
                          <Stack gap={6}>
                            {sale.items.map((item) => (
                              <Paper
                                key={`${sale.id}-${item.id}`}
                                px="xs"
                                py={8}
                                radius="sm"
                                style={{
                                  backgroundColor: '#FFFFFF',
                                  border: '1px solid #E2E8F0',
                                }}
                              >
                                <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                                  <Box style={{ flex: 1, minWidth: 180 }}>
                                    <Group gap={6} wrap="wrap">
                                      <Text size="sm" fw={600} lh={1.3}>
                                        {item.name}
                                      </Text>
                                      {item.qty > 1 && (
                                        <Badge
                                          size="xs"
                                          color="gray"
                                          variant="light"
                                          className="tabular-nums"
                                        >
                                          × {item.qty} шт.
                                        </Badge>
                                      )}
                                      {item.condition && (
                                        <Badge size="xs" color="gray" variant="outline">
                                          {item.condition}
                                          {item.batteryHealth != null
                                            ? ` · АКБ ${item.batteryHealth}%`
                                            : ''}
                                        </Badge>
                                      )}
                                    </Group>
                                    {item.serial && (
                                      <Box mt={4}>
                                        <CopyCodeInline code={item.serial} />
                                      </Box>
                                    )}
                                  </Box>

                                  <Stack gap={4} align="flex-end">
                                    <Text size="sm" fw={600} className="tabular-nums">
                                      {formatMoney(item.netAmount)}
                                    </Text>
                                    {renderWarrantyBadge(item)}
                                  </Stack>
                                </Group>
                              </Paper>
                            ))}
                          </Stack>
                        ) : (
                          <Text size="xs" c="dimmed">
                            Позиции чека недоступны
                          </Text>
                        )}
                      </Paper>
                    ))}
                  </Stack>
                )}
              </Tabs.Panel>

              {/* ВКЛАДКА 2: РЕМОНТЫ */}
              <Tabs.Panel value="repairs" pt="md">
                {historyQuery.isLoading ? (
                  <Stack gap="xs">
                    <Skeleton height={76} radius="md" />
                    <Skeleton height={76} radius="md" />
                  </Stack>
                ) : repairsList.length === 0 ? (
                  <Stack align="center" py="xl" gap="xs">
                    <Wrench size={28} color="#94A3B8" />
                    <Text size="sm" fw={600} c="dark.6">
                      Обращений в сервисный центр не было
                    </Text>
                    <Text size="xs" c="dimmed" ta="center">
                      При приёме устройства в ремонт заказ автоматически привяжется к клиенту
                    </Text>
                  </Stack>
                ) : (
                  <Stack gap="sm">
                    {repairsList.map((rep) => {
                      const statusMeta = REPAIR_STATUS_META[rep.status] ?? {
                        label: rep.status,
                        color: 'gray',
                      };
                      return (
                        <Paper
                          key={rep.id}
                          p="sm"
                          radius="md"
                          style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                        >
                          <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                            <Box style={{ flex: 1, minWidth: 200 }}>
                              <Group gap="xs" wrap="wrap">
                                <Text fw={700} size="sm" className="tabular-nums">
                                  {rep.num}
                                </Text>
                                <Badge color={statusMeta.color} variant="light" size="sm">
                                  {statusMeta.label}
                                </Badge>
                                <Text size="xs" c="dimmed" className="tabular-nums">
                                  {formatDateShort(rep.createdAt)}
                                </Text>
                              </Group>

                              <Text fw={600} size="sm" mt={4}>
                                {rep.device}
                              </Text>

                              {rep.imei && (
                                <Box mt={2}>
                                  <CopyCodeInline code={rep.imei} />
                                </Box>
                              )}

                              <Text size="xs" c="dimmed" mt={4} lineClamp={2}>
                                Неисправность: {rep.problem || '—'}
                              </Text>
                              {rep.diagnosis && (
                                <Text size="xs" c="dark.6" mt={2} lineClamp={2}>
                                  Диагноз / работы: {rep.diagnosis}
                                </Text>
                              )}
                            </Box>

                            <Stack gap={6} align="flex-end">
                              <Text fw={700} size="sm" className="tabular-nums">
                                {formatMoney(rep.displayAmount)}
                              </Text>

                              {rep.warrantyUntil && (
                                <Badge
                                  color={rep.warrantyActive ? 'teal' : 'gray'}
                                  variant="light"
                                  size="xs"
                                >
                                  {rep.warrantyActive
                                    ? `Гарантия до ${formatDateShort(rep.warrantyUntil)}`
                                    : `Гарантия истекла ${formatDateShort(rep.warrantyUntil)}`}
                                </Badge>
                              )}

                              {onOpenRepairOrder && canRepairs && (
                                <Button
                                  size="compact-xs"
                                  variant="subtle"
                                  color="blue"
                                  rightSection={<ExternalLink size={12} />}
                                  onClick={() => onOpenRepairOrder(rep.id)}
                                >
                                  Открыть заказ
                                </Button>
                              )}
                            </Stack>
                          </Group>
                        </Paper>
                      );
                    })}
                  </Stack>
                )}
              </Tabs.Panel>

              {/* ВКЛАДКА 3: TRADE-IN И ВЫКУП */}
              <Tabs.Panel value="tradein" pt="md">
                {historyQuery.isLoading ? (
                  <Stack gap="xs">
                    <Skeleton height={72} radius="md" />
                  </Stack>
                ) : tradeInsList.length === 0 ? (
                  <Stack align="center" py="xl" gap="xs">
                    <ArrowLeftRight size={28} color="#94A3B8" />
                    <Text size="sm" fw={600} c="dark.6">
                      Сданных устройств по Trade-In нет
                    </Text>
                    <Text size="xs" c="dimmed" ta="center">
                      Устройства, принятые в зачёт при покупке или по договору выкупа/комиссии,
                      отобразятся в этом разделе
                    </Text>
                  </Stack>
                ) : (
                  <Stack gap="sm">
                    {tradeInsList.map((ti) => (
                      <Paper
                        key={ti.id}
                        p="sm"
                        radius="md"
                        style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}
                      >
                        <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                          <Box style={{ flex: 1, minWidth: 190 }}>
                            <Group gap="xs" wrap="wrap">
                              <Text fw={700} size="sm" className="tabular-nums">
                                {ti.refNum}
                              </Text>
                              <Badge color={ti.statusColor} variant="light" size="xs">
                                {ti.statusLabel}
                              </Badge>
                              <Badge color="gray" variant="outline" size="xs">
                                {ti.sourceKind === 'pos_tradein'
                                  ? 'Trade-In в чеке'
                                  : ti.sourceKind === 'commission'
                                    ? 'Комиссия'
                                    : 'Прямой выкуп'}
                              </Badge>
                              <Text size="xs" c="dimmed" className="tabular-nums">
                                {formatDateShort(ti.createdAt)}
                              </Text>
                            </Group>

                            <Text fw={600} size="sm" mt={4}>
                              {ti.device}
                            </Text>

                            {ti.imei && (
                              <Box mt={2}>
                                <CopyCodeInline code={ti.imei} />
                              </Box>
                            )}

                            {ti.note && (
                              <Text size="xs" c="dimmed" mt={4}>
                                {ti.note}
                              </Text>
                            )}
                          </Box>

                          <Stack gap={2} align="flex-end">
                            <Text fw={700} size="sm" c="teal.7" className="tabular-nums">
                              {formatMoney(ti.amount)}
                            </Text>
                            {ti.salePrice != null && ti.salePrice > 0 && (
                              <Text size="11px" c="dimmed" className="tabular-nums">
                                витрина: {formatMoney(ti.salePrice)}
                              </Text>
                            )}
                          </Stack>
                        </Group>
                      </Paper>
                    ))}
                  </Stack>
                )}
              </Tabs.Panel>
            </Tabs>
          </Paper>
        </Stack>
      </ScrollArea>

      {/* Футер быстрых действий */}
      {(canPos || canRepairs) && (
        <Box
          px="md"
          py="sm"
          style={{
            backgroundColor: '#FFFFFF',
            borderTop: '1px solid #E2E8F0',
          }}
        >
          <Group grow={!isMobile} wrap="wrap" gap="sm">
            {canPos && (
              <Button
                color="blue"
                className="crm-touch-btn"
                style={{ flex: '1 1 160px' }}
                leftSection={<ShoppingCart size={16} />}
                onClick={() => onStartSaleForClient(client)}
              >
                Новая продажа
              </Button>
            )}
            {canRepairs && (
              <Button
                variant={canPos ? 'light' : 'filled'}
                color="indigo"
                className="crm-touch-btn"
                style={{ flex: '1 1 160px' }}
                leftSection={<Wrench size={16} />}
                onClick={() => onStartRepairForClient(client)}
              >
                Принять в ремонт
              </Button>
            )}
          </Group>
        </Box>
      )}
    </SafeDrawer>
  );
}
