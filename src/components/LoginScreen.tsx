import { useState, type FormEvent } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Center,
  Group,
  Paper,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { AlertCircle, Lock, ShieldCheck, Store } from 'lucide-react';
import { signInStaff } from '../api/auth';
import { supabaseConfig } from '../api/client';

interface LoginScreenProps {
  authError?: string | null;
  onSuccess?: () => void;
}

export function LoginScreen({ authError, onSuccess }: LoginScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!email.trim() || !password) {
      setLocalError('Введите корпоративный email и пароль сотрудника');
      return;
    }
    setLocalError(null);
    setSubmitting(true);
    try {
      await signInStaff(email, password);
      onSuccess?.();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Не удалось выполнить вход');
    } finally {
      setSubmitting(false);
    }
  };

  const displayError = localError || authError;

  return (
    <Center mih="100vh" p="md" style={{ backgroundColor: '#F8FAFC' }}>
      <Paper p="xl" w="100%" maw={420}>
        <form onSubmit={handleSubmit}>
          <Stack gap="md">
            <Group justify="space-between" align="center">
              <Group gap="xs">
                <ThemeIcon size={38} radius="md" color="blue" variant="light">
                  <Store size={20} />
                </ThemeIcon>
                <Box>
                  <Title order={4} fw={700} lh={1.2}>
                    iCase CRM
                  </Title>
                  <Text size="xs" c="dimmed">
                    Касса и серийный склад
                  </Text>
                </Box>
              </Group>
              <Badge variant="light" color="blue" radius="sm">
                POS & IMEI
              </Badge>
            </Group>

            {!supabaseConfig.isConfigured && (
              <Alert
                color="orange"
                variant="light"
                icon={<AlertCircle size={18} />}
                title="Не заданы переменные подключения"
              >
                Заполните <b>VITE_SUPABASE_URL</b> и <b>VITE_SUPABASE_ANON_KEY</b> в файле{' '}
                <code>.env</code> для подключения к серверу CRM.
              </Alert>
            )}

            {displayError && (
              <Alert color="red" variant="light" icon={<AlertCircle size={18} />} title="Ошибка входа">
                {displayError}
              </Alert>
            )}

            <TextInput
              label="Email сотрудника"
              placeholder="cashier@icase-dzr.ru"
              type="email"
              required
              autoComplete="email"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
            />

            <PasswordInput
              label="Пароль"
              placeholder="Введите пароль"
              required
              autoComplete="current-password"
              leftSection={<Lock size={16} />}
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
            />

            <Button type="submit" fullWidth size="md" color="blue" loading={submitting} mt="xs">
              Войти в систему
            </Button>

            <Group gap={6} justify="center">
              <ShieldCheck size={14} color="#64748B" />
              <Text size="xs" c="dimmed" ta="center">
                Авторизация через защищённый контур Supabase Auth
              </Text>
            </Group>
          </Stack>
        </form>
      </Paper>
    </Center>
  );
}
