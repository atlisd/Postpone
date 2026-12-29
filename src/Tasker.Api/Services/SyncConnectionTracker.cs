namespace Tasker.Api.Services;

/// <summary>
/// Remembers which SyncHub connections belong to which user, so that open connections can be
/// moved in and out of project groups when access changes. In-memory: assumes one API instance.
/// </summary>
public class SyncConnectionTracker
{
    private readonly Lock _lock = new();
    private readonly Dictionary<Guid, HashSet<string>> _connections = [];

    public void Add(Guid userId, string connectionId)
    {
        lock (_lock)
        {
            if (!_connections.TryGetValue(userId, out var ids))
                _connections[userId] = ids = [];
            ids.Add(connectionId);
        }
    }

    public void Remove(Guid userId, string connectionId)
    {
        lock (_lock)
        {
            if (_connections.TryGetValue(userId, out var ids) && ids.Remove(connectionId) && ids.Count == 0)
                _connections.Remove(userId);
        }
    }

    public List<string> GetConnections(IEnumerable<Guid> userIds)
    {
        lock (_lock)
        {
            return userIds.Distinct()
                .SelectMany(id => _connections.TryGetValue(id, out var ids) ? ids : Enumerable.Empty<string>())
                .ToList();
        }
    }
}
