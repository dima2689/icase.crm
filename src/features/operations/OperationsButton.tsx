import { lazy, Suspense, useState } from 'react';
import { Button, Loader } from '@mantine/core';
import { ListChecks } from 'lucide-react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { StaffProfile, StorePoint, PreorderRecord, RepairRecord, StockListResponse } from '../../api/types';
import { employeeScope, workstationKey } from '../../core/workspace/identity';
import { centerAccess } from '../../services/operations/queues';

const Center = lazy(() => import('./OperationsCenter'));
type Source<T> = Pick<UseQueryResult<T>, 'data' | 'refetch' | 'isPlaceholderData' | 'isFetching' | 'isError'>;

export interface CenterProps {
  staff: StaffProfile;
  store: StorePoint;
  stores: StorePoint[];
  archivedIds: string[];
  orders?: Source<PreorderRecord[]>;
  repairs?: Source<RepairRecord[]>;
  stock?: Source<StockListResponse>;
  onRepair: (id: string) => void;
  onIssue: (order: PreorderRecord) => void;
  onReceive?: () => void;
}

export function OperationsButton(props: CenterProps) {
  const { staff, store } = props;
  if (!centerAccess(staff, store).open) return null;
  return <Launcher key={workstationKey(employeeScope(staff), store)} {...props} />;
}

function Launcher(props: CenterProps) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Button variant="light" leftSection={<ListChecks size={16} />} onClick={() => setOpened(true)}>
        Центр управления
      </Button>
      {opened && (
        <Suspense fallback={<Loader size="sm" />}>
          <Center {...props} close={() => setOpened(false)} />
        </Suspense>
      )}
    </>
  );
}
