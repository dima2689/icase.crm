import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { Center, Loader } from '@mantine/core';
import type { StaffProfile, StorePoint } from '../../api/types';
import { evaluatePermissions, type EvaluatedPermissions } from '../rbac/permissions';
import { useRealtimeStatus, type RealtimeStatus } from '../../hooks/useSupabaseRealtimeSync';
import { bindOutbox, flushOutbox, useOfflineOutboxState } from '../../services/offlineOutbox';
import { useCrmNetworkStatus } from '../../utils/offlineCatalogSync';
import { DraftBook } from './drafts';
import { employeeScope, terminalId, workstationKey } from './identity';

interface Workspace {
  employeeId: string;
  role: StaffProfile['role'];
  storeId: string | null;
  warehouseId: string | null;
  shiftId: string | null;
  terminalId: string;
  permissions: EvaluatedPermissions;
  online: boolean;
  realtime: RealtimeStatus;
  sync: 'pending' | 'conflict' | 'paused' | 'ready';
  drafts: DraftBook;
}
const Context = createContext<Workspace | null>(null);
export const useWorkspace = () => useContext(Context);

export function WorkspaceProvider({ staff, store, shiftId, confirmed, children }: {
  staff: StaffProfile;
  store: StorePoint | null;
  shiftId: string | null;
  confirmed: boolean;
  children: ReactNode;
}) {
  const identity = workstationKey(employeeScope(staff), store);
  const pointId = store?.id ?? null;
  const [book, setBook] = useState<{ key: string; drafts: DraftBook } | null>(null);
  const { online } = useCrmNetworkStatus();
  const realtime = useRealtimeStatus();
  const queue = useOfflineOutboxState();
  const permissions = useMemo(() => evaluatePermissions(staff), [staff]);
  useEffect(() => {
    let current = true;
    const drafts = new DraftBook(identity);
    void drafts.load().then(() => { if (current) setBook({ key: identity, drafts }); });
    return () => { current = false; };
  }, [identity]);

  useLayoutEffect(() => {
    bindOutbox(pointId ? {
      key: identity, employeeId: staff.id, pointId, shiftId, confirmed,
    } : null);
    const onReconnect = () => { if (confirmed) void flushOutbox(); };
    window.addEventListener('online', onReconnect);
    return () => {
      window.removeEventListener('online', onReconnect);
      bindOutbox(null);
    };
  }, [identity, pointId, staff.id, shiftId, confirmed]);

  if (!book || book.key !== identity) return <Center py="xl"><Loader size="sm" /></Center>;
  return (
    <Context.Provider key={identity} value={{
      employeeId: staff.id, role: staff.role, storeId: pointId,
      warehouseId: store?.cashWh ?? null, shiftId, terminalId: terminalId(), permissions,
      online, realtime, drafts: book.drafts,
      sync: queue.isPausedAuth ? 'paused' : queue.conflictCount ? 'conflict'
        : queue.unsentTotalCount ? 'pending' : 'ready',
    }}>
      {children}
    </Context.Provider>
  );
}
