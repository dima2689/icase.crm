import {
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Modal,
  Paper,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { useState } from 'react';
import { useResponsive } from '../../hooks/useResponsive';
import { CheckCircle2, FileText, Plus, Printer } from 'lucide-react';
import type { CreatedSaleReceipt } from '../../api/types';
import {
  receiptToThermalPrintData,
  receiptToWarrantyPrintData,
} from '../../features/printing/presets';
import {
  printByTemplateType,
  printSalesReceipt80mm,
} from '../../features/printing/printEngine';
import { formatDateTime, formatMoney, toKopeks } from '../../utils/format';

const PAY_METHOD_LABELS: Record<string, string> = {
  cash: 'Наличные',
  card: 'Банковская карта',
  sbp: 'СБП (QR)',
  transfer: 'Перевод',
};

interface SaleSuccessModalProps {
  receipt: CreatedSaleReceipt | null;
  receiptFooter?: string;
  onNewSale: () => void;
}

export function SaleSuccessModal({
  receipt,
  receiptFooter = 'Спасибо за покупку!',
  onNewSale,
}: SaleSuccessModalProps) {
  const { isMobile } = useResponsive();
  const [printingWarranty, setPrintingWarranty] = useState(false);
  const [printingReceipt, setPrintingReceipt] = useState(false);
  const formattedDate = receipt ? formatDateTime(receipt.createdAt) : '';

  const handlePrintWarranty = async () => {
    if (!receipt) return;
    setPrintingWarranty(true);
    try {
      await printByTemplateType('document', [receiptToWarrantyPrintData(receipt)]);
    } catch {
      // уведомление уже показано printDocuments
    } finally {
      setPrintingWarranty(false);
    }
  };

  const handlePrintReceipt = async () => {
    if (!receipt) return;
    setPrintingReceipt(true);
    try {
      await printSalesReceipt80mm([receiptToThermalPrintData(receipt)]);
    } catch {
      // уведомление уже показано printDocuments
    } finally {
      setPrintingReceipt(false);
    }
  };

  return (
    <>
      <Modal
        opened={Boolean(receipt)}
        onClose={onNewSale}
        closeOnClickOutside={false}
        title={
          <Group gap="xs">
            <ThemeIcon color="teal" variant="light" radius="xl" size={28}>
              <CheckCircle2 size={18} />
            </ThemeIcon>
            <Text fw={700}>Продажа успешно проведена</Text>
          </Group>
        }
        centered
        size="md"
        fullScreen={isMobile}
      >
        {receipt && (
          <Stack gap="md">
            <Paper p="md" style={{ backgroundColor: '#F8FAFC' }}>
              <Group justify="space-between" align="flex-start">
                <Box>
                  <Text size="xs" c="dimmed">
                    Номер чека
                  </Text>
                  <Title order={4} className="tabular-nums">
                    №{receipt.saleNum}
                  </Title>
                  <Text size="xs" c="dimmed" mt={2}>
                    {formattedDate} · {receipt.storeName}
                  </Text>
                </Box>
                <Badge color="teal" size="lg" variant="light" className="tabular-nums">
                  {formatMoney(receipt.total)}
                </Badge>
              </Group>

              <Divider my="sm" color="#E2E8F0" />

              <Stack gap={6}>
                {receipt.items.map((item, idx) => {
                  const lineTotal =
                    (toKopeks(item.price) * item.qty - toKopeks(item.discount)) / 100;
                  return (
                    <Group
                      key={`${item.name}-${idx}`}
                      justify="space-between"
                      align="flex-start"
                      wrap="nowrap"
                    >
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Group gap={6} wrap="nowrap">
                          <Text size="xs" fw={600} lineClamp={1}>
                            {item.name} {item.qty > 1 ? `× ${item.qty}` : ''}
                          </Text>
                          {item.isCustom && (
                            <Badge
                              size="xs"
                              variant="light"
                              color={item.customKind === 'goods' ? 'indigo' : 'grape'}
                              style={{ flexShrink: 0 }}
                            >
                              {item.customKind === 'goods' ? 'Свой товар' : 'Услуга'}
                            </Badge>
                          )}
                        </Group>
                        {item.imei && (
                          <Text size="11px" c="dimmed" className="mono-imei">
                            {/^\d{15}$/.test(item.imei) ? 'IMEI' : 'S/N'}: {item.imei}
                          </Text>
                        )}
                        {item.comment && (
                          <Text size="11px" c="dimmed">
                            {item.comment}
                          </Text>
                        )}
                      </Box>
                      <Text size="xs" fw={600} className="tabular-nums">
                        {formatMoney(lineTotal)}
                      </Text>
                    </Group>
                  );
                })}
              </Stack>

              {receipt.tradeIn && (
                <>
                  <Divider my="xs" variant="dashed" color="#E2E8F0" />
                  <Group justify="space-between">
                    <Text size="xs" c="dimmed">
                      Зачёт Trade-In ({receipt.tradeIn.device})
                    </Text>
                    <Text size="xs" fw={600} c="teal" className="tabular-nums">
                      −{formatMoney(receipt.tradeIn.amount)}
                    </Text>
                  </Group>
                </>
              )}

              <Divider my="xs" color="#E2E8F0" />

              <Stack gap={4}>
                {receipt.payments.map((p, idx) => (
                  <Group key={`${p.method}-${idx}`} justify="space-between">
                    <Text size="xs" c="dimmed">
                      {PAY_METHOD_LABELS[p.method] ?? p.method}
                    </Text>
                    <Text size="xs" fw={600} className="tabular-nums">
                      {formatMoney(p.amount)}
                    </Text>
                  </Group>
                ))}
                {receipt.changeAmount > 0 && (
                  <Group justify="space-between">
                    <Text size="xs" fw={600} c="teal">
                      Сдача клиенту
                    </Text>
                    <Text size="xs" fw={700} c="teal" className="tabular-nums">
                      {formatMoney(receipt.changeAmount)}
                    </Text>
                  </Group>
                )}
              </Stack>
            </Paper>

            <Stack gap="xs" className="crm-sticky-modal-footer">
              <Button
                variant="light"
                color="indigo"
                fullWidth
                leftSection={<FileText size={16} />}
                loading={printingWarranty}
                onClick={() => void handlePrintWarranty()}
              >
                Печать гарантийного талона
              </Button>
              <Group grow>
                <Button
                  variant="default"
                  leftSection={<Printer size={16} />}
                  loading={printingReceipt}
                  onClick={() => void handlePrintReceipt()}
                >
                  Печать чека
                </Button>
                <Button
                  color="blue"
                  leftSection={<Plus size={16} />}
                  onClick={onNewSale}
                  {...(!isMobile ? { 'data-autofocus': true } : {})}
                >
                  Новый чек
                </Button>
              </Group>
            </Stack>
          </Stack>
        )}
      </Modal>

      {receipt && (
        <div className="printable-receipt" aria-hidden="true">
          <div style={{ maxWidth: 320, margin: '0 auto' }}>
            <div style={{ fontWeight: 700, fontSize: 15, textAlign: 'center' }}>
              {receipt.storeName.toLowerCase().includes('icase') ? receipt.storeName : `iCase · ${receipt.storeName}`}
            </div>
            {receipt.storeAddress && (
              <div style={{ textAlign: 'center', fontSize: 11, marginBottom: 6 }}>
                {receipt.storeAddress}
              </div>
            )}
            <div>
              Чек №{receipt.saleNum} от {formattedDate}
            </div>
            <div>Кассир: {receipt.cashierName}</div>
            {receipt.customerPhone && (
              <div>
                Покупатель: {receipt.customerName || 'Клиент'} ({receipt.customerPhone})
              </div>
            )}
            <hr />
            {receipt.items.map((it, idx) => {
              const net = (toKopeks(it.price) * it.qty - toKopeks(it.discount)) / 100;
              return (
                <div key={idx} style={{ marginBottom: 4 }}>
                  <div>{it.name}</div>
                  {it.imei && <div>IMEI: {it.imei}</div>}
                  {it.comment && <div style={{ fontSize: 11 }}>{it.comment}</div>}
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>
                      {it.qty} × {formatMoney(it.price)}
                      {it.discount > 0 ? ` (−${formatMoney(it.discount)})` : ''}
                    </span>
                    <b>{formatMoney(net)}</b>
                  </div>
                </div>
              );
            })}
            <hr />
            {receipt.tradeIn && (
              <div>
                Trade-In ({receipt.tradeIn.device}): −{formatMoney(receipt.tradeIn.amount)}
              </div>
            )}
            <div style={{ fontWeight: 700, fontSize: 14, marginTop: 4 }}>
              ИТОГО: {formatMoney(receipt.total)}
            </div>
            {receipt.payments.map((p, idx) => (
              <div key={idx}>
                {PAY_METHOD_LABELS[p.method] ?? p.method}: {formatMoney(p.amount)}
              </div>
            ))}
            {receipt.changeAmount > 0 && <div>Сдача: {formatMoney(receipt.changeAmount)}</div>}
            <hr />
            <div style={{ textAlign: 'center', marginTop: 6 }}>{receiptFooter}</div>
          </div>
        </div>
      )}
    </>
  );
}
