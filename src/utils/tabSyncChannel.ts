import { useEffect, useState } from 'react';

export const TAB_SYNC_CHANNEL_NAME = 'crm_tab_sync_v1';

const TAB_ID = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
const POS_HEARTBEAT_INTERVAL_MS = 4_000;
const POS_PEER_STALE_MS = 12_000;

export type TabSyncMessage =
  | {
      type: 'logout';
      senderTabId: string;
      timestamp: number;
    }
  | {
      type: 'location_changed';
      senderTabId: string;
      locationId: string;
      timestamp: number;
    }
  | {
      type: 'shift_changed';
      senderTabId: string;
      locationId: string | null;
      action: 'opened' | 'closed' | 'updated';
      timestamp: number;
    }
  | {
      type: 'pos_ping';
      senderTabId: string;
      timestamp: number;
    }
  | {
      type: 'pos_pong';
      senderTabId: string;
      timestamp: number;
    }
  | {
      type: 'pos_leave';
      senderTabId: string;
      timestamp: number;
    };

type TabSyncListener = (message: TabSyncMessage) => void;

let sharedChannel: BroadcastChannel | null = null;
const listeners = new Set<TabSyncListener>();

function ensureTabSyncChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (sharedChannel) return sharedChannel;

  try {
    const channel = new BroadcastChannel(TAB_SYNC_CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      const msg = data as TabSyncMessage;
      if (!msg.senderTabId || msg.senderTabId === TAB_ID) return;
      for (const listener of listeners) {
        listener(msg);
      }
    };
    sharedChannel = channel;
    return channel;
  } catch {
    return null;
  }
}

export function getCurrentTabInstanceId(): string {
  return TAB_ID;
}

export function postTabSyncMessage(
  payload:
    | { type: 'logout' }
    | { type: 'location_changed'; locationId: string }
    | {
        type: 'shift_changed';
        locationId: string | null;
        action: 'opened' | 'closed' | 'updated';
      }
    | { type: 'pos_ping' }
    | { type: 'pos_pong' }
    | { type: 'pos_leave' },
): void {
  const channel = ensureTabSyncChannel();
  if (!channel) return;
  try {
    const message: TabSyncMessage = {
      ...payload,
      senderTabId: TAB_ID,
      timestamp: Date.now(),
    } as TabSyncMessage;
    channel.postMessage(message);
  } catch {
    // ignore closed channel errors
  }
}

export function broadcastTabLogout(): void {
  postTabSyncMessage({ type: 'logout' });
}

export function broadcastTabLocationChanged(locationId: string): void {
  if (!locationId) return;
  postTabSyncMessage({ type: 'location_changed', locationId });
}

export function broadcastTabShiftChanged(
  locationId: string | null,
  action: 'opened' | 'closed' | 'updated' = 'updated',
): void {
  postTabSyncMessage({ type: 'shift_changed', locationId, action });
}

export function subscribeTabSyncMessages(listener: TabSyncListener): () => void {
  ensureTabSyncChannel();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Отслеживает одновременное открытие экрана `/pos` во второй вкладке того же браузера,
 * чтобы предупредить кассира о риске двойного пробития чека или перезаписи корзины.
 */
export function useDuplicatePosTabGuard(isPosActive: boolean): {
  hasDuplicatePosTab: boolean;
  otherPosTabsCount: number;
} {
  const [otherPosTabsCount, setOtherPosTabsCount] = useState(0);

  useEffect(() => {
    if (!isPosActive || typeof window === 'undefined') {
      setOtherPosTabsCount(0);
      return undefined;
    }

    const activePeers = new Map<string, number>();

    const recomputePeers = () => {
      const now = Date.now();
      for (const [peerId, seenAt] of activePeers.entries()) {
        if (now - seenAt > POS_PEER_STALE_MS) {
          activePeers.delete(peerId);
        }
      }
      setOtherPosTabsCount(activePeers.size);
    };

    const unsub = subscribeTabSyncMessages((msg) => {
      if (msg.type === 'pos_ping') {
        activePeers.set(msg.senderTabId, Date.now());
        recomputePeers();
        postTabSyncMessage({ type: 'pos_pong' });
        return;
      }
      if (msg.type === 'pos_pong') {
        activePeers.set(msg.senderTabId, Date.now());
        recomputePeers();
        return;
      }
      if (msg.type === 'pos_leave' || msg.type === 'logout') {
        activePeers.delete(msg.senderTabId);
        recomputePeers();
      }
    });

    // Немедленно опрашиваем соседние вкладки при входе в /pos
    postTabSyncMessage({ type: 'pos_ping' });

    const intervalId = window.setInterval(() => {
      postTabSyncMessage({ type: 'pos_ping' });
      recomputePeers();
    }, POS_HEARTBEAT_INTERVAL_MS);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        postTabSyncMessage({ type: 'pos_ping' });
      }
    };

    const handlePageUnload = () => {
      postTabSyncMessage({ type: 'pos_leave' });
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('pagehide', handlePageUnload);
    window.addEventListener('beforeunload', handlePageUnload);

    return () => {
      unsub();
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('pagehide', handlePageUnload);
      window.removeEventListener('beforeunload', handlePageUnload);
      postTabSyncMessage({ type: 'pos_leave' });
    };
  }, [isPosActive]);

  return {
    hasDuplicatePosTab: otherPosTabsCount > 0,
    otherPosTabsCount,
  };
}
