import { notifications } from '@mantine/notifications';
import { operationErrorMessage } from '../core/api/operationError';

export function notifyOperationError(error: unknown, title: string, fallback: string) {
  notifications.show({ color: 'red', title, message: operationErrorMessage(error, fallback) });
}
