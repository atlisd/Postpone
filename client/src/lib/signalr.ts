import { HubConnectionBuilder, HubConnection, HubConnectionState, LogLevel } from '@microsoft/signalr';
import { getAccessToken, refreshAccessToken, isAccessTokenExpired } from '../api/client';

type SyncCallback = () => void;
export type ConnectionStatus = 'connected' | 'connecting' | 'disconnected';

const SYNC_EVENTS = [
  'TaskCreated', 'TaskUpdated', 'TaskDeleted',
  'SubtaskUpdated',
  'ProjectUpdated', 'ProjectCreated', 'ProjectDeleted',
  'FolderCreated', 'FolderUpdated', 'FolderDeleted',
  'TagsChanged',
];

let connection: HubConnection | null = null;
const subscribers = new Set<SyncCallback>();
let retryTimeout: ReturnType<typeof setTimeout> | null = null;

const statusSubscribers = new Set<(s: ConnectionStatus) => void>();
let currentStatus: ConnectionStatus = 'connecting';
let refreshInProgress: Promise<boolean> | null = null;

function setStatus(next: ConnectionStatus) {
  // A manual refresh drops the connection on purpose; only report its outcome,
  // otherwise every tap would flash the "Connection lost" banner.
  if (refreshInProgress && next !== 'connected') return;
  if (next === currentStatus) return;
  currentStatus = next;
  for (const cb of statusSubscribers) cb(next);
}

export function subscribeToStatus(cb: (s: ConnectionStatus) => void): () => void {
  statusSubscribers.add(cb);
  cb(currentStatus);
  return () => statusSubscribers.delete(cb);
}

export function getCurrentStatus(): ConnectionStatus {
  return currentStatus;
}

function notifyAllSubscribers() {
  for (const cb of subscribers) cb();
}

function getConnection(): HubConnection {
  if (!connection) {
    connection = new HubConnectionBuilder()
      .withUrl('/hubs/sync', {
        accessTokenFactory: async () => {
          const token = getAccessToken();
          if (!token || isAccessTokenExpired(token)) {
            try { await refreshAccessToken(); } catch {}
          }
          return getAccessToken() ?? '';
        },
      })
      .withAutomaticReconnect([0, 1000, 2000, 5000, 10000, 30000])
      .configureLogging(LogLevel.Warning)
      .build();

    // Detect dead WebSockets (killed by iOS) faster than the 30s default.
    connection.keepAliveIntervalInMilliseconds = 5000;
    connection.serverTimeoutInMilliseconds = 30000;

    for (const event of SYNC_EVENTS) {
      connection.on(event, notifyAllSubscribers);
    }

    connection.onreconnecting(() => setStatus('connecting'));
    connection.onreconnected(() => {
      setStatus('connected');
      notifyAllSubscribers();
    });
    connection.onclose(() => {
      setStatus('disconnected');
      if (subscribers.size > 0 && !refreshInProgress) {
        scheduleRetry();
      }
    });
  }
  return connection;
}

function scheduleRetry(delayMs = 2000) {
  if (retryTimeout) return;
  retryTimeout = setTimeout(() => {
    retryTimeout = null;
    startConnection();
  }, delayMs);
}

/** Resolves to whether this call established the connection. */
function startConnection(): Promise<boolean> {
  const conn = getConnection();
  if (conn.state !== HubConnectionState.Disconnected) return Promise.resolve(false);

  setStatus('connecting');
  return conn.start()
    .then(() => {
      setStatus('connected');
      notifyAllSubscribers();
      return true;
    })
    .catch(() => {
      setStatus('disconnected');
      if (subscribers.size > 0 && !refreshInProgress) {
        scheduleRetry(3000);
      }
      return false;
    });
}

/**
 * User-initiated refresh: re-establishes the hub connection and refetches all data.
 * Always reconnects, even when the connection looks healthy: the socket may be dead
 * without us knowing yet, and the hub only joins project groups on connect.
 * Resolves to whether the connection is up afterwards.
 */
export function refreshConnection(): Promise<boolean> {
  if (refreshInProgress) return refreshInProgress;

  const run = async () => {
    if (retryTimeout) { clearTimeout(retryTimeout); retryTimeout = null; }
    try { await getConnection().stop(); } catch { /* restart regardless */ }
    if (subscribers.size === 0) return false;
    return startConnection(); // refetches on success
  };

  refreshInProgress = run().then(connected => {
    refreshInProgress = null;
    if (!connected) {
      setStatus('disconnected');
      if (subscribers.size > 0) {
        notifyAllSubscribers(); // plain HTTP may still work without the hub
        scheduleRetry(3000);
      }
    }
    return connected;
  });
  return refreshInProgress;
}

function stopConnection() {
  if (retryTimeout) {
    clearTimeout(retryTimeout);
    retryTimeout = null;
  }
  if (connection && connection.state !== HubConnectionState.Disconnected) {
    connection.stop();
  }
}

let visibilityListenerRegistered = false;

export function subscribe(callback: SyncCallback): () => void {
  subscribers.add(callback);

  if (!visibilityListenerRegistered) {
    visibilityListenerRegistered = true;

    const onResume = () => {
      if (subscribers.size === 0 || refreshInProgress) return;
      const conn = getConnection();
      if (conn.state === HubConnectionState.Connected) {
        notifyAllSubscribers();
      } else if (conn.state === HubConnectionState.Disconnected) {
        if (retryTimeout) { clearTimeout(retryTimeout); retryTimeout = null; }
        startConnection();
      } else {
        // Reconnecting/Connecting: iOS may have frozen the backoff timers.
        // Force stop → restart so we reconnect immediately instead of waiting.
        if (retryTimeout) { clearTimeout(retryTimeout); retryTimeout = null; }
        conn.stop().then(() => startConnection());
      }
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') onResume();
    });

    // pageshow fires on iOS PWA when page is restored from bfcache.
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) onResume();
    });
  }

  // Start connection on first subscriber
  if (subscribers.size === 1 && getAccessToken()) {
    startConnection();
  }

  return () => {
    subscribers.delete(callback);
    if (subscribers.size === 0) {
      stopConnection();
    }
  };
}
