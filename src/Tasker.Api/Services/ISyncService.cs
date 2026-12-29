namespace Tasker.Api.Services;

public interface ISyncService
{
    Task TaskCreated(Guid projectId, object task);
    Task TaskUpdated(Guid projectId, object task);
    Task TaskDeleted(Guid projectId, Guid taskId);
    Task SubtaskUpdated(Guid projectId, Guid taskId);
    Task ProjectUpdated(Guid projectId);
    Task ProjectAccessGranted(IEnumerable<Guid> userIds, IEnumerable<Guid> projectIds);
    Task ProjectAccessRevoked(IEnumerable<Guid> userIds, IEnumerable<Guid> projectIds);
    Task NotifyUsers(IEnumerable<Guid> userIds, string eventName);
    Task FolderCreated(Guid userId);
    Task FolderUpdated(Guid userId);
    Task FolderDeleted(Guid userId);
    Task TagsChanged(Guid userId, IEnumerable<Guid> projectIds);
}
