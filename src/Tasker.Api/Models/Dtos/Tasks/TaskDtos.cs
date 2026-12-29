using System.Linq.Expressions;
using Tasker.Api.Models.Entities;

namespace Tasker.Api.Models.Dtos.Tasks;

public record CreateTaskRequest(
    string Title,
    string? Description,
    short? Priority,
    DateOnly? DueDate,
    DateOnly? EndDate,
    DateTime? DueDateTime,
    Guid? AssignedToId,
    List<Guid>? TagIds = null);

public record UpdateTaskRequest(
    string? Title,
    string? Description,
    short? Priority,
    DateOnly? DueDate,
    bool ClearDueDate,
    DateOnly? EndDate,
    bool ClearEndDate,
    DateTime? DueDateTime,
    bool ClearDueDateTime,
    Guid? AssignedToId,
    bool ClearAssignedTo,
    bool? HideFromCalendar,
    bool? SkipNotification);

public record UpdateDueDateRequest(DateOnly? DueDate);

public record MoveTaskRequest(Guid ProjectId);

public record TaskResponse(
    Guid Id,
    Guid ProjectId,
    string ProjectName,
    string ProjectColor,
    Guid CreatedById,
    string CreatedByName,
    Guid? AssignedToId,
    string? AssignedToName,
    string Title,
    string Description,
    short Priority,
    DateOnly? DueDate,
    DateOnly? EndDate,
    DateTime? DueDateTime,
    DateTime? CompletedAt,
    string? Rrule,
    DateOnly? OccurrenceDate,
    bool IsRecurrenceException,
    bool HideFromCalendar,
    bool SkipNotification,
    List<SubtaskResponse> Subtasks,
    List<TagResponse> Tags,
    List<ReminderResponse> Reminders,
    int SortOrder,
    DateTime CreatedAt,
    DateTime UpdatedAt,
    int? RemainingOccurrences = null, // bounded series only: occurrences left including this one, capped
    bool RemainingOccurrencesCapped = false) // true when more remain than RemainingOccurrences shows
{
    /// <summary>A multi-day task only becomes overdue once its last day has passed.</summary>
    public bool IsOverdue(DateOnly today) => DueDate < today && !(EndDate >= today);

    /// <summary>Whether any of the task's days falls within the range.</summary>
    public bool Overlaps(DateOnly start, DateOnly end) => DueDate <= end && (DueDate >= start || EndDate >= start);

    public static readonly Expression<Func<TodoTask, TaskResponse>> Projection = t => new TaskResponse(
        t.Id,
        t.ProjectId,
        t.Project.Name,
        t.Project.Color,
        t.CreatedById,
        t.CreatedBy.DisplayName,
        t.AssignedToId,
        t.AssignedTo != null ? t.AssignedTo.DisplayName : null,
        t.Title,
        t.Description,
        t.Priority,
        t.DueDate,
        t.EndDate,
        t.DueDateTime,
        t.CompletedAt,
        t.Rrule,
        null, // OccurrenceDate — set for virtual instances, null for real tasks
        false, // IsRecurrenceException
        t.HideFromCalendar,
        t.SkipNotification,
        t.Subtasks.OrderBy(s => s.SortOrder).Select(s => new SubtaskResponse(s.Id, s.Title, s.IsCompleted, s.SortOrder)).ToList(),
        t.TaskTags.Select(tt => new TagResponse(tt.Tag.Id, tt.Tag.Name, tt.Tag.Color)).ToList(),
        t.Reminders.Select(r => new ReminderResponse(r.Id, r.OffsetMinutes)).ToList(),
        t.SortOrder,
        t.CreatedAt,
        t.UpdatedAt,
        null, // RemainingOccurrences — computed only for expanded occurrences
        false);
}

public record ReorderTasksRequest(List<Guid> OrderedIds);

public record SubtaskResponse(Guid Id, string Title, bool IsCompleted, double SortOrder);

public record CreateSubtaskRequest(string Title);

public record UpdateSubtaskRequest(string? Title, bool? IsCompleted);

public record ReorderSubtasksRequest(List<SubtaskOrderItem> Items);
public record SubtaskOrderItem(Guid Id, double SortOrder);

public record TagResponse(Guid Id, string Name, string Color);

public record ReminderResponse(Guid Id, int OffsetMinutes);

public record AddReminderRequest(int OffsetMinutes);

public record SetRecurrenceRequest(string Rrule);

public record UpdateSeriesTimeRequest(DateTime? DueDateTime);

public record EditOccurrenceRequest(
    string? Title,
    string? Description,
    short? Priority,
    Guid? AssignedToId,
    bool ClearAssignedTo);

public record RescheduleOccurrenceRequest(DateOnly NewDate);

public record SplitFromOccurrenceRequest(DateOnly NewDate);

public record SplitSeriesResponse(TaskResponse UpdatedTask, TaskResponse NewTask);

public record ToggleOccurrenceSubtaskRequest(bool IsCompleted);
