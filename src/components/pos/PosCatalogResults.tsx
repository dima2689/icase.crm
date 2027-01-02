import { catalogAvailability, preorderFromCatalog, type CartIndex } from '../../core/pos/cartAvailability';
import type { QuickFilterValue } from './usePosCatalogView';
import { useCallback, useEffect, useMemo, useState, type UIEvent } from 'react';
import { Alert, Badge, Box, Button, Group, Paper, SimpleGrid, Skeleton, Stack, Text, Tooltip } from '@mantine/core';
import { AlertCircle, BatteryCharging, CalendarCheck, PackageOpen, PackagePlus, Plus } from 'lucide-react';
import type { CatalogItem } from '../../api/types';
import { formatMoney } from '../../utils/format';
import { type PosQuickReceiveSeed } from './PosQuickReceiveModal';
import { type QuickPreorderInitialModel } from '../../features/preorders/QuickPreorderModal';
import { findReservationForCatalogOrUnit, formatReserveUntilBadge, type StockReservationsMap } from '../../services/stock/stockReservations';

const POS_CATALOG_PAGE_STEP = 60;

interface CatalogResultsProps {
  stockQuery: { isLoading: boolean; isError: boolean; error: unknown };
  visibleCatalog: CatalogItem[];
  searchQuery: string;
  quickFilter: QuickFilterValue;
  selectedCategory: string;
  effectiveCatalogSearchQuery: string;
  storeId: string | undefined;
  cartIndex: CartIndex;
  reservationsMap: StockReservationsMap;
  canReceiveStock: boolean;
  showPreorderBtn: boolean;
  showArbitraryItemBtn: boolean;
  handleCatalogItemClick: (item: CatalogItem) => void;
  openPosQuickReceive: (seed?: PosQuickReceiveSeed) => void;
  openQuickPreorderModal: (opts?: {
    model?: QuickPreorderInitialModel | null; query?: string; price?: number;
  }) => void;
  onClear: () => void;
  onCustomItem: () => void;
}

export function PosCatalogResults({
  stockQuery, visibleCatalog, searchQuery, quickFilter, selectedCategory, effectiveCatalogSearchQuery,
  storeId, cartIndex, reservationsMap, canReceiveStock, showPreorderBtn, showArbitraryItemBtn,
  handleCatalogItemClick, openPosQuickReceive, openQuickPreorderModal, onClear, onCustomItem,
}: CatalogResultsProps) {
  const [renderedCatalogLimit, setRenderedCatalogLimit] = useState<number>(POS_CATALOG_PAGE_STEP);
  useEffect(() => {
    setRenderedCatalogLimit(POS_CATALOG_PAGE_STEP);
  }, [effectiveCatalogSearchQuery, quickFilter, selectedCategory, storeId]);

  const renderedCatalog = useMemo(
    () =>
      visibleCatalog.length <= renderedCatalogLimit
        ? visibleCatalog
        : visibleCatalog.slice(0, renderedCatalogLimit),
    [visibleCatalog, renderedCatalogLimit],
  );

  const handleCatalogScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      if (renderedCatalogLimit >= visibleCatalog.length) return;
      const target = event.currentTarget;
      if (target.scrollTop + target.clientHeight >= target.scrollHeight - 360) {
        setRenderedCatalogLimit((prev) =>
          prev >= visibleCatalog.length
            ? prev
            : Math.min(visibleCatalog.length, prev + POS_CATALOG_PAGE_STEP),
        );
      }
    },
    [renderedCatalogLimit, visibleCatalog.length],
  );

  return (
    <div className="pos-catalog-scroll" onScroll={handleCatalogScroll}>
      {stockQuery.isError && (
        <Alert
          mb="sm"
          color="red"
          variant="light"
          icon={<AlertCircle size={18} />}
          title="Ошибка загрузки каталога"
        >
          {stockQuery.error instanceof Error
            ? stockQuery.error.message
            : 'Не удалось получить остатки точки'}
        </Alert>
      )}

      {stockQuery.isLoading ? (
        <SimpleGrid cols={{ base: 1, sm: 2, xl: 3 }} spacing="sm">
          {Array.from({ length: 9 }).map((_, idx) => (
            <Paper key={idx} p="md">
              <Skeleton height={18} width="78%" mb="sm" />
              <Skeleton height={14} width="45%" mb="md" />
              <Group justify="space-between">
                <Skeleton height={20} width={75} />
                <Skeleton height={22} width={90} />
              </Group>
            </Paper>
          ))}
        </SimpleGrid>
      ) : visibleCatalog.length === 0 ? (
        <Paper p="xl">
          <Stack align="center" gap="xs" py="md">
            <PackageOpen size={36} color="#94A3B8" />
            <Text fw={600} size="sm" ta="center">
              {searchQuery
                ? `По запросу «${searchQuery}» ничего не найдено`
                : 'В выбранной категории нет товаров в наличии на текущей точке'}
            </Text>
            <Group gap="xs" wrap="wrap" justify="center">
              {(searchQuery || quickFilter !== 'all') && (
                <Button
                  size="xs"
                  variant="light"
                  onClick={onClear}
                >
                  Сбросить фильтры
                </Button>
              )}
              {canReceiveStock && (
                <Button
                  size="xs"
                  variant="filled"
                  color="teal"
                  data-testid="pos-empty-quick-receive-btn"
                  leftSection={<PackagePlus size={14} />}
                  onClick={() =>
                    openPosQuickReceive({
                      searchQuery: searchQuery.trim() || undefined,
                    })
                  }
                >
                  {searchQuery.trim()
                    ? `Принять и продать «${searchQuery.trim()}»`
                    : 'Принять товар на склад и продать'}
                </Button>
              )}
              {showPreorderBtn &&
                (searchQuery.trim() ? (
                  <Button
                    size="xs"
                    variant="light"
                    color="blue"
                    leftSection={<CalendarCheck size={14} />}
                    onClick={() =>
                      openQuickPreorderModal({
                        query: searchQuery.trim(),
                      })
                    }
                  >
                    Оформить предзаказ на «{searchQuery.trim()}»
                  </Button>
                ) : (
                  <Button
                    size="xs"
                    variant="filled"
                    color="blue"
                    leftSection={<CalendarCheck size={14} />}
                    onClick={() => openQuickPreorderModal()}
                  >
                    Оформить предзаказ
                  </Button>
                ))}
              {showArbitraryItemBtn && (
                <Button
                  size="xs"
                  variant="light"
                  color="grape"
                  leftSection={<Plus size={14} />}
                  onClick={onCustomItem}
                >
                  Добавить произвольную позицию
                </Button>
              )}
            </Group>
          </Stack>
        </Paper>
      ) : (
        <>
        <SimpleGrid cols={{ base: 1, sm: 2, xl: 3 }} spacing="xs">
          {renderedCatalog.map((item) => {
            const { inCartQty, remaining: remainingDisplay } = catalogAvailability(item, cartIndex);

            return (
              <Paper
                key={item.key}
                p="sm"
                className="pos-catalog-card"
                data-in-cart={inCartQty > 0 ? 'true' : 'false'}
                data-zero-stock={remainingDisplay <= 0 && item.kind === 'product' ? 'true' : 'false'}
                onClick={() => handleCatalogItemClick(item)}
              >
                <Stack gap={6} justify="space-between" h="100%">
                  <Box>
                    <Group
                      justify="space-between"
                      align="flex-start"
                      gap={6}
                      mb={3}
                      wrap="nowrap"
                    >
                      <Group gap={5} wrap="wrap" style={{ minWidth: 0 }}>
                        <Badge
                          size="xs"
                          radius="sm"
                          variant="light"
                          color={
                            item.conditionLabel === 'Б/У'
                              ? 'orange'
                              : item.conditionLabel === 'Услуга'
                                ? 'grape'
                                : 'blue'
                          }
                        >
                          {item.conditionLabel}
                        </Badge>
                        {item.batteryHealth != null && (
                          <Badge
                            size="xs"
                            radius="sm"
                            color={item.batteryHealth >= 85 ? 'teal' : 'yellow'}
                            variant="light"
                            leftSection={<BatteryCharging size={10} />}
                            className="tabular-nums"
                          >
                            {item.batteryHealth}% АКБ
                          </Badge>
                        )}
                        {inCartQty > 0 && (
                          <Badge
                            size="xs"
                            radius="sm"
                            variant="filled"
                            color="blue"
                            className="tabular-nums"
                          >
                            В чеке: {inCartQty}
                          </Badge>
                        )}
                        {(() => {
                          const cardRes = findReservationForCatalogOrUnit({
                            productId: item.productId,
                            unitIds: item.units.map((u) => u.id),
                            map: reservationsMap,
                          });
                          const hasDbReserved = item.units.some((u) => u.status === 'reserved');
                          if (!cardRes && !hasDbReserved) return null;
                          const tip = cardRes
                            ? `Резерв: ${cardRes.customerName}${cardRes.customerPhone ? ` (${cardRes.customerPhone})` : ''}`
                            : 'Товар зарезервирован';
                          const lbl = cardRes
                            ? formatReserveUntilBadge(cardRes.expiresAt)
                            : 'В резерве';
                          return (
                            <Tooltip label={tip} withArrow>
                              <Badge size="xs" radius="sm" variant="filled" color="yellow" c="dark">
                                {lbl}
                              </Badge>
                            </Tooltip>
                          );
                        })()}
                      </Group>

                      {item.kind === 'product' && (
                        <Text
                          size="11px"
                          c="dimmed"
                          fw={600}
                          className="tabular-nums"
                          style={{ flexShrink: 0 }}
                        >
                          {remainingDisplay} шт.
                        </Text>
                      )}
                    </Group>

                    <Text fw={600} size="sm" lineClamp={2} lh={1.3}>
                      {item.name}
                    </Text>

                    {item.units.length === 1 && item.units[0].imei && (
                      <Text
                        size="11px"
                        c="dimmed"
                        className="mono-imei"
                        mt={2}
                        visibleFrom="sm"
                      >
                        IMEI: {item.units[0].imei}
                      </Text>
                    )}
                    {item.units.length > 1 && (
                      <Text size="11px" c="blue" fw={500} mt={2}>
                        Выбрать из {item.units.length} IMEI →
                      </Text>
                    )}
                  </Box>

                  <Group justify="space-between" align="center" pt={2} wrap="nowrap" gap={6}>
                    {item.kind === 'product' && remainingDisplay <= 0 ? (
                      <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
                        {canReceiveStock && (
                          <Button
                            type="button"
                            size="compact-xs"
                            variant="light"
                            color="teal"
                            data-testid="pos-card-quick-receive-btn"
                            leftSection={<PackagePlus size={12} />}
                            onClick={(e) => {
                              e.stopPropagation();
                              openPosQuickReceive({ catalogItem: item });
                            }}
                          >
                            Принять
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="compact-xs"
                          variant={canReceiveStock ? 'subtle' : 'light'}
                          color="indigo"
                          leftSection={!canReceiveStock ? <CalendarCheck size={12} /> : undefined}
                          onClick={(e) => {
                            e.stopPropagation();
                            openQuickPreorderModal(preorderFromCatalog(item));
                          }}
                        >
                          {canReceiveStock ? 'ПЗ' : 'Предзаказ'}
                        </Button>
                      </Group>
                    ) : (
                      <Text size="11px" c="dimmed" lineClamp={1} maw="55%">
                        {item.categoryName}
                      </Text>
                    )}
                    <Text
                      fw={700}
                      size="md"
                      c={item.kind === 'product' && remainingDisplay <= 0 ? 'dimmed' : 'blue.7'}
                      className="tabular-nums"
                      style={{ flexShrink: 0 }}
                    >
                      {item.price > 0 ? formatMoney(item.price) : 'Под заказ'}
                    </Text>
                  </Group>
                </Stack>
              </Paper>
            );
          })}
        </SimpleGrid>
        {visibleCatalog.length > renderedCatalog.length && (
          <Group justify="center" mt="sm" mb="xs">
            <Button
              type="button"
              size="xs"
              variant="light"
              color="blue"
              onClick={() =>
                setRenderedCatalogLimit((prev) =>
                  Math.min(visibleCatalog.length, prev + POS_CATALOG_PAGE_STEP),
                )
              }
            >
              Показать ещё ({renderedCatalog.length} из {visibleCatalog.length})
            </Button>
          </Group>
        )}
        </>
      )}
    </div>
  );
}
