using Microsoft.AspNetCore.SignalR;
using Tasker.Api.Hubs;

namespace Tasker.Api.Services;

public class SyncService(IHubContext<SyncHub> hub, SyncConnectionTracker tracker) : ISyncService
{
    public async Task TaskCreated(Guid projectId, object task)
    {
        await hub.Clients.Group($"project:{projectId}").SendAsync("TaskCreated", task);
    }

    public async Task TaskUpdated(Guid projectId, object task)
    {
        await hub.Clients.Group($"project:{projectId}").SendAsync("TaskUpdated", task);
    }

    public async Task TaskDeleted(Guid projectId, Guid taskId)
    {
        await hub.Clients.Group($"project:{projectId}").SendAsync("TaskDeleted", new { taskId, projectId });
    }

    public async Task SubtaskUpdated(Guid projectId, Guid taskId)
    {
        await hub.Clients.Group($"project:{projectId}").SendAsync("SubtaskUpdated", new { taskId, projectId });
    }

    public async Task ProjectUpdated(Guid projectId)
    {
        await hub.Clients.Group($"project:{projectId}").SendAsync("ProjectUpdated", new { projectId });
    }

    /// <summary>
    /// Users gained access to projects (created, shared, joined a household). The hub only joins
    /// project groups on connect, so already-open connections must be added here or they miss
    /// every later task event in those projects.
    /// </summary>
    public async Task ProjectAccessGranted(IEnumerable<Guid> userIds, IEnumerable<Guid> projectIds)
    {
        var users = userIds.ToList();
        var projects = projectIds.ToList();
        if (projects.Count == 0) return;

        foreach (var connectionId in tracker.GetConnections(users))
            foreach (var projectId in projects)
                await hub.Groups.AddToGroupAsync(connectionId, $"project:{projectId}");

        await NotifyUsers(users, "ProjectCreated");
    }

    /// <summary>Counterpart of <see cref="ProjectAccessGranted"/>: stop sending task events to these users.</summary>
    public async Task ProjectAccessRevoked(IEnumerable<Guid> userIds, IEnumerable<Guid> projectIds)
    {
        var users = userIds.ToList();
        var projects = projectIds.ToList();
        if (projects.Count == 0) return;

        foreach (var connectionId in tracker.GetConnections(users))
            foreach (var projectId in projects)
                await hub.Groups.RemoveFromGroupAsync(connectionId, $"project:{projectId}");

        await NotifyUsers(users, "ProjectDeleted");
    }

    public async Task NotifyUsers(IEnumerable<Guid> userIds, string eventName)
    {
        var groups = userIds.Select(id => $"user:{id}").ToList();
        if (groups.Count > 0)
        {
            await hub.Clients.Groups(groups).SendAsync(eventName);
        }
    }

    public async Task FolderCreated(Guid userId)
        => await hub.Clients.Group($"user:{userId}").SendAsync("FolderCreated");

    public async Task FolderUpdated(Guid userId)
        => await hub.Clients.Group($"user:{userId}").SendAsync("FolderUpdated");

    public async Task FolderDeleted(Guid userId)
        => await hub.Clients.Group($"user:{userId}").SendAsync("FolderDeleted");

    /// <summary>
    /// A tag was renamed, recolored or deleted. Task responses embed tag name/color, so every
    /// project with a task carrying the tag must refetch, plus the owner (sidebar tag list).
    /// </summary>
    public async Task TagsChanged(Guid userId, IEnumerable<Guid> projectIds)
    {
        var groups = projectIds.Distinct().Select(id => $"project:{id}").Append($"user:{userId}").ToList();
        await hub.Clients.Groups(groups).SendAsync("TagsChanged");
    }
}
