import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useSignalRStatus } from '../../hooks/useSignalRStatus';
import { applyPendingUpdate, useUpdateAvailable } from '../../hooks/useVersionCheck';
import { refreshConnection } from '../../lib/signalr';

// A local reconnect takes a few ms; keep spinning long enough to acknowledge the tap.
const MIN_SPIN_MS = 600;

export function RefreshButton() {
  const status = useSignalRStatus();
  const updateAvailable = useUpdateAvailable();
  const [refreshing, setRefreshing] = useState(false);
  // Neutral color during the very first connect, so page loads don't flash red.
  const [settled, setSettled] = useState(status !== 'connecting');
  if (!settled && status !== 'connecting') setSettled(true);

  const handleClick = async () => {
    if (refreshing) return;
    setRefreshing(true);
    // Reloads the page, which also reconnects and refetches; keep spinning until then.
    if (applyPendingUpdate()) return;
    const [connected] = await Promise.all([
      refreshConnection(),
      new Promise(resolve => setTimeout(resolve, MIN_SPIN_MS)),
    ]);
    setRefreshing(false);
    if (!connected) toast.error('Could not connect to the server');
  };

  const color = status === 'connected'
    ? 'text-blue-600 dark:text-blue-400'
    : settled
      ? 'text-red-600 dark:text-red-400'
      : 'text-gray-500 dark:text-gray-400';
  const statusLabel = status === 'connected'
    ? 'Refresh (connected)'
    : settled
      ? 'Refresh (connection lost)'
      : 'Refresh (connecting)';

  const label = updateAvailable ? `Update and refresh${statusLabel.slice('Refresh'.length)}` : statusLabel;

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`relative flex items-center justify-center w-10 h-10 rounded-lg transition-colors hover:bg-gray-300 dark:hover:bg-gray-800 ${color}`}
      title={label}
      aria-label={label}
      aria-busy={refreshing}
    >
      <RefreshCw size={20} className={refreshing ? 'animate-spin' : ''} />
      {updateAvailable && (
        <span
          data-testid="update-badge"
          className="absolute top-1 right-1 w-2.5 h-2.5 rounded-full bg-amber-500 ring-2 ring-gray-200 dark:ring-gray-900"
        />
      )}
    </button>
  );
}
