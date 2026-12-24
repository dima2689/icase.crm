import { Group, Paper, SimpleGrid, Skeleton, Stack, Text } from '@mantine/core';

export interface RouteLoadingSkeletonProps {
  title?: string;
}

export function RouteLoadingSkeleton({ title }: RouteLoadingSkeletonProps) {
  return (
    <Stack gap="md" data-testid="route-loading-skeleton" style={{ minWidth: 0, maxWidth: '100%' }}>
      <Paper
        p="md"
        radius="md"
        withBorder
        style={{ backgroundColor: '#FFFFFF', borderColor: '#E2E8F0' }}
      >
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Stack gap={6} style={{ flex: '1 1 220px', minWidth: 0 }}>
            {title ? (
              <Text size="sm" fw={700} c="dimmed">
                Загружаем раздел «{title}»…
              </Text>
            ) : (
              <Skeleton height={20} width={210} radius="sm" />
            )}
            <Skeleton height={12} width="55%" maw={320} radius="sm" />
          </Stack>
          <Group gap="xs" wrap="nowrap">
            <Skeleton height={36} width={120} radius="md" />
            <Skeleton height={36} width={36} radius="md" />
          </Group>
        </Group>
      </Paper>

      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        {Array.from({ length: 4 }).map((_, idx) => (
          <Paper
            key={idx}
            p="sm"
            radius="md"
            withBorder
            style={{ backgroundColor: '#FFFFFF', borderColor: '#E2E8F0' }}
          >
            <Stack gap={8}>
              <Skeleton height={11} width="58%" radius="sm" />
              <Skeleton height={24} width="72%" radius="sm" />
              <Skeleton height={10} width="45%" radius="sm" />
            </Stack>
          </Paper>
        ))}
      </SimpleGrid>

      <Paper
        p="md"
        radius="md"
        withBorder
        style={{ backgroundColor: '#FFFFFF', borderColor: '#E2E8F0' }}
      >
        <Stack gap="sm">
          <Group gap="xs" wrap="wrap">
            <Skeleton height={36} style={{ flex: '1 1 220px' }} radius="md" />
            <Skeleton height={36} width={160} radius="md" />
            <Skeleton height={36} width={140} radius="md" />
          </Group>
          <Skeleton height={44} radius="md" />
          <Skeleton height={44} radius="md" />
          <Skeleton height={44} radius="md" />
          <Skeleton height={44} radius="md" />
        </Stack>
      </Paper>
    </Stack>
  );
}
