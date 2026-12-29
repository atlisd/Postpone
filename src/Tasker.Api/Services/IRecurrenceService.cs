using Tasker.Api.Models.Dtos.Tasks;
using Tasker.Api.Models.Entities;

namespace Tasker.Api.Services;

public interface IRecurrenceService
{
    /// <summary>
    /// Expand virtual occurrences for recurring series tasks within a date range.
    /// Merges with RecurrenceExceptions for per-occurrence modifications.
    /// Multi-day occurrences that began earlier but reach into the range are included.
    /// When <paramref name="includeNextBeyondRange"/> is true, a series with no open occurrence in range
    /// also yields its next open occurrence after <paramref name="rangeEnd"/> (for "next occurrence" lists).
    /// </summary>
    Task<List<TaskResponse>> ExpandOccurrencesAsync(
        IQueryable<TodoTask> seriesTasks, DateOnly rangeStart, DateOnly rangeEnd, bool includeNextBeyondRange = false);

    /// <summary>
    /// Set or update recurrence on a task.
    /// </summary>
    Task SetRecurrenceAsync(Guid taskId, string rrule);

    /// <summary>
    /// Remove recurrence from a task (converts back to normal task).
    /// </summary>
    Task RemoveRecurrenceAsync(Guid taskId);

    /// <summary>
    /// Keep a recurring task's own CompletedAt in step with its series: set when a bounded series
    /// (UNTIL or COUNT) has no open occurrence left, cleared otherwise. The occurrence mutations
    /// call this themselves; call it after changing a series' start date or rule elsewhere.
    /// </summary>
    Task RefreshSeriesCompletionAsync(Guid seriesId);

    /// <summary>
    /// Complete a single occurrence of a recurring task.
    /// </summary>
    Task<RecurrenceException> CompleteOccurrenceAsync(Guid seriesId, DateOnly occurrenceDate);

    /// <summary>
    /// Uncomplete a single occurrence of a recurring task.
    /// </summary>
    Task UncompleteOccurrenceAsync(Guid seriesId, DateOnly occurrenceDate);

    /// <summary>
    /// Skip (delete) a single occurrence of a recurring task.
    /// </summary>
    Task SkipOccurrenceAsync(Guid seriesId, DateOnly occurrenceDate);

    /// <summary>
    /// Edit field overrides for a single occurrence.
    /// </summary>
    Task<RecurrenceException> EditOccurrenceAsync(
        Guid seriesId, DateOnly occurrenceDate, EditOccurrenceRequest request);

    /// <summary>
    /// Reschedule a single occurrence to a different date.
    /// </summary>
    Task<RecurrenceException> RescheduleOccurrenceAsync(
        Guid seriesId, DateOnly occurrenceDate, DateOnly newDate);

    /// <summary>
    /// Toggle subtask completion for a specific occurrence.
    /// </summary>
    Task ToggleOccurrenceSubtaskAsync(
        Guid seriesId, DateOnly occurrenceDate, Guid subtaskId, bool isCompleted);

    /// <summary>
    /// Split the recurring series at the given occurrence: the original series ends just before
    /// <paramref name="fromDate"/> (UNTIL added to RRULE), and a new series is created starting
    /// at <paramref name="newDate"/> with the same recurrence pattern. A bounded series stays bounded:
    /// UNTIL is shifted by the split offset and COUNT becomes the number of occurrences remaining.
    /// When no occurrence precedes <paramref name="fromDate"/>, the series is moved in place instead.
    /// </summary>
    /// <returns>The updated original task and the newly created task (the same task if moved in place).</returns>
    Task<(TodoTask original, TodoTask newTask)> SplitSeriesFromAsync(
        Guid taskId, DateOnly fromDate, DateOnly newDate);
}
