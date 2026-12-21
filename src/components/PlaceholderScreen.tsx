import type { ReactNode } from 'react';
import { Badge, Button, Group, Paper, SimpleGrid, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { ArrowLeft } from 'lucide-react';
import type { StorePoint } from '../api/types';

interface PlaceholderScreenProps {
  title: string;
  subtitle: string;
  icon: ReactNode;
  features: string[];
  currentStore: StorePoint | null;
  onNavigatePrimary: () => void;
  primaryActionLabel?: string;
}

export function PlaceholderScreen({
  title,
  subtitle,
  icon,
  features,
  currentStore,
  onNavigatePrimary,
  primaryActionLabel = 'Перейти в POS-кассу',
}: PlaceholderScreenProps) {
  return (
    <Stack gap="md" maw={940}>
      <Paper p="xl">
        <Stack gap="md">
          <Group justify="space-between" align="flex-start" wrap="wrap">
            <Group gap="md">
              <ThemeIcon size={46} radius="md" color="blue" variant="light">
                {icon}
              </ThemeIcon>
              <div>
                <Group gap="xs">
                  <Title order={3}>{title}</Title>
                  <Badge color="blue" variant="light">
                    Модуль в очереди миграции
                  </Badge>
                </Group>
                <Text size="sm" c="dimmed" mt={4}>
                  {subtitle}
                </Text>
              </div>
            </Group>

            {currentStore && (
              <Badge variant="outline" color="gray" size="lg">
                Точка: {currentStore.name}
              </Badge>
            )}
          </Group>

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" mt="xs">
            {features.map((feat) => (
              <Paper key={feat} p="sm" style={{ backgroundColor: '#F8FAFC' }}>
                <Text size="sm" fw={500}>
                  {feat}
                </Text>
              </Paper>
            ))}
          </SimpleGrid>

          <Group justify="flex-start" mt="xs">
            <Button
              variant="light"
              color="blue"
              leftSection={<ArrowLeft size={16} />}
              onClick={onNavigatePrimary}
            >
              {primaryActionLabel}
            </Button>
          </Group>
        </Stack>
      </Paper>
    </Stack>
  );
}
