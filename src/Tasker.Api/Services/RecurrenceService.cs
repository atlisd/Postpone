using Ical.Net;
using Ical.Net.CalendarComponents;
using Ical.Net.DataTypes;
using Microsoft.EntityFrameworkCore;
using Tasker.Api.Data;
using Tasker.Api.Models.Dtos.Tasks;
using Tasker.Api.Models.Entities;

namespace Tasker.Api.Services;

public class RecurrenceService(TaskerDbContext db, ILogger<RecurrenceService> logger) : IRecurrenceService
{
    public async Task<List<TaskResponse>> ExpandOccurrencesAsync(
        IQueryable<TodoTask> seriesTasks, DateOnly rangeStart, DateOnly rangeEnd, bool includeNextBeyondRange = false)
    {
        var masters = await seriesTasks
            .Where(t => t.Rrule != null && !t.IsDeleted)
            .Include(t => t.RecurrenceExceptions)
                .ThenInclude(e => e.SubtaskCompletions)
            .Include(t => t.Subtasks.OrderBy(s => s.SortOrder))
            .Include(t => t.TaskTags).ThenInclude(tt => tt.Tag)
            .Include(t => t.Reminders)
            .Include(t => t.Project)
            .Include(t => t.CreatedBy)
            .Include(t => t.AssignedTo)
            .AsSplitQuery()
            .ToListAsync();

        var result = new List<TaskResponse>();

        foreach (var master in masters)
        {
            try
            {
                // Multi-day occurrences that began before the range can still reach into it
                var durationDays = Math.Max(0, master is { DueDate: { } first, EndDate: { } last } ? last.DayNumber - first.DayNumber : 0);
                var searchStart = rangeStart.AddDays(-durationDays);
                bool InRange(TaskResponse r) =>
                    (r.OccurrenceDate >= rangeStart && r.OccurrenceDate <= rangeEnd) || r.Overlaps(rangeStart, rangeEnd);

                var occurrences = GetOccurrences(master.Rrule!, master.DueDate ?? DateOnly.FromDateTime(DateTime.UtcNow), searchStart, rangeEnd);
                var remaining = BuildRemainingCounter(master);

                // Build lookup of exceptions by original date
                var exceptionsByDate = master.RecurrenceExceptions
                    .GroupBy(e => e.OriginalDate)
                    .ToDictionary(g => g.Key, g => g.First());

                // Also find exceptions that reschedule INTO this range but whose original date is outside
                var rescheduledIntoRange = master.RecurrenceExceptions
                    .Where(e => e.OverriddenDueDate.HasValue
                        && e.OverriddenDueDate.Value >= searchStart
                        && e.OverriddenDueDate.Value <= rangeEnd
                        && (e.OriginalDate < searchStart || e.OriginalDate > rangeEnd))
                    .ToList();

                foreach (var occurrenceDate in occurrences)
                {
                    exceptionsByDate.TryGetValue(occurrenceDate, out var exception);

                    if (exception is { IsSkipped: true }) continue;

                    var response = BuildOccurrenceResponse(master, occurrenceDate, exception, remaining?.Invoke(occurrenceDate));
                    if (InRange(response)) result.Add(response);
                }

                // Add occurrences rescheduled into this range
                foreach (var ex in rescheduledIntoRange)
                {
                    if (ex.IsSkipped) continue;
                    var response = BuildOccurrenceResponse(master, ex.OriginalDate, ex, remaining?.Invoke(ex.OriginalDate));
                    if (InRange(response)) result.Add(response);
                }

                // The series' next open occurrence may lie beyond rangeEnd: long intervals (quarterly,
                // yearly, …) or a series that hasn't started yet. Surface it so the series doesn't vanish.
                if (includeNextBeyondRange
                    && !result.Any(r => r.Id == master.Id && r.CompletedAt == null))
                {
                    // An occurrence from before the range that was postponed past it comes first
                    var next = master.RecurrenceExceptions
                        .Where(e => e.OriginalDate < rangeStart && e.OverriddenDueDate > rangeEnd
                            && !e.IsSkipped && e.CompletedAt is null)
                        .OrderBy(e => e.OverriddenDueDate)
                        .Select(e => (DateOnly?)e.OriginalDate)
                        .FirstOrDefault()
                        ?? FindNextOpenOccurrence(master, rangeEnd, exceptionsByDate);
                    if (next is { } nextDate)
                    {
                        exceptionsByDate.TryGetValue(nextDate, out var nextException);
                        result.Add(BuildOccurrenceResponse(master, nextDate, nextException, remaining?.Invoke(nextDate)));
                    }
                }
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Failed to expand occurrences for series {TaskId}", master.Id);
            }
        }

        return result;
    }

    public async Task SetRecurrenceAsync(Guid taskId, string rrule)
    {
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == taskId && !t.IsDeleted);
        if (task is null) return;

        // Validate RRULE
        RecurrencePattern recur;
        try { recur = new RecurrencePattern(rrule); }
        catch (Exception ex) { throw new ArgumentException($"Invalid RRULE: {rrule}", ex); }

        if (recur.Frequency < FrequencyType.Daily)
            throw new ArgumentException($"RRULE frequency must be DAILY or longer, got {recur.Frequency}.");

        task.Rrule = rrule;
        task.DueDate ??= DateOnly.FromDateTime(DateTime.UtcNow);

        await db.SaveChangesAsync();
        await RefreshSeriesCompletionAsync(taskId);
    }

    public async Task RemoveRecurrenceAsync(Guid taskId)
    {
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == taskId && !t.IsDeleted);
        if (task is null) return;

        task.Rrule = null;
        // The series' completion history is deleted below, so the plain task starts out open
        task.CompletedAt = null;

        // Delete all exceptions for this series
        var exceptions = await db.RecurrenceExceptions
            .Where(e => e.TaskId == taskId)
            .ToListAsync();
        db.RecurrenceExceptions.RemoveRange(exceptions);

        await db.SaveChangesAsync();
    }

    public async Task<RecurrenceException> CompleteOccurrenceAsync(Guid seriesId, DateOnly occurrenceDate)
    {
        var exception = await GetOrCreateExceptionAsync(seriesId, occurrenceDate);
        exception.CompletedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await RefreshSeriesCompletionAsync(seriesId);
        return exception;
    }

    public async Task UncompleteOccurrenceAsync(Guid seriesId, DateOnly occurrenceDate)
    {
        var exception = await db.RecurrenceExceptions
            .FirstOrDefaultAsync(e => e.TaskId == seriesId && e.OriginalDate == occurrenceDate);

        if (exception is null) return;

        exception.CompletedAt = null;

        // If exception has no other overrides, delete it
        if (IsEmptyException(exception))
            db.RecurrenceExceptions.Remove(exception);

        await db.SaveChangesAsync();
        await RefreshSeriesCompletionAsync(seriesId);
    }

    public async Task SkipOccurrenceAsync(Guid seriesId, DateOnly occurrenceDate)
    {
        var exception = await GetOrCreateExceptionAsync(seriesId, occurrenceDate);
        exception.IsSkipped = true;
        await db.SaveChangesAsync();
        await RefreshSeriesCompletionAsync(seriesId);
    }

    public async Task<RecurrenceException> EditOccurrenceAsync(
        Guid seriesId, DateOnly occurrenceDate, EditOccurrenceRequest request)
    {
        var exception = await GetOrCreateExceptionAsync(seriesId, occurrenceDate);

        if (request.Title is not null) exception.Title = request.Title;
        if (request.Description is not null) exception.Description = request.Description;
        if (request.Priority.HasValue) exception.Priority = request.Priority.Value;
        if (request.ClearAssignedTo) { exception.AssignedToId = null; exception.ClearAssignedTo = true; }
        else if (request.AssignedToId.HasValue) { exception.AssignedToId = request.AssignedToId.Value; exception.ClearAssignedTo = false; }

        await db.SaveChangesAsync();
        return exception;
    }

    public async Task<RecurrenceException> RescheduleOccurrenceAsync(
        Guid seriesId, DateOnly occurrenceDate, DateOnly newDate)
    {
        var exception = await GetOrCreateExceptionAsync(seriesId, occurrenceDate);
        exception.OverriddenDueDate = newDate;
        // A per-occurrence time override carries its own date, which must follow the move
        if (exception.OverriddenDueDateTime is { } time)
            exception.OverriddenDueDateTime = WithDate(time, newDate);
        await db.SaveChangesAsync();
        return exception;
    }

    public async Task<(TodoTask original, TodoTask newTask)> SplitSeriesFromAsync(
        Guid taskId, DateOnly fromDate, DateOnly newDate)
    {
        var original = await db.Tasks
            .Include(t => t.Subtasks)
            .Include(t => t.TaskTags)
            .Include(t => t.Reminders)
            .Include(t => t.RecurrenceExceptions)
            .AsSplitQuery()
            .FirstOrDefaultAsync(t => t.Id == taskId && !t.IsDeleted && t.Rrule != null)
            ?? throw new InvalidOperationException($"Recurring task {taskId} not found.");

        var dayShift = newDate.DayNumber - fromDate.DayNumber;
        var seriesStart = original.DueDate ?? fromDate;
        var usedCount = fromDate > seriesStart
            ? GetOccurrences(original.Rrule!, seriesStart, seriesStart, fromDate.AddDays(-1)).Count
            : 0;

        var originalParts = original.Rrule!.Split(';');
        var baseParts = originalParts
            .Where(p => !p.StartsWith("UNTIL=", StringComparison.OrdinalIgnoreCase)
                     && !p.StartsWith("COUNT=", StringComparison.OrdinalIgnoreCase))
            .ToList();
        var cleanRrule = string.Join(';', baseParts);

        // Carry the series' end condition over to the new series so a bounded series stays bounded:
        // UNTIL shifts by the same number of days as the split, COUNT becomes the occurrences remaining.
        var newRrule = cleanRrule;
        var untilPart = originalParts.FirstOrDefault(p => p.StartsWith("UNTIL=", StringComparison.OrdinalIgnoreCase));
        var countPart = originalParts.FirstOrDefault(p => p.StartsWith("COUNT=", StringComparison.OrdinalIgnoreCase));
        if (untilPart is not null
            && DateOnly.TryParseExact(untilPart[6..Math.Min(untilPart.Length, 14)], "yyyyMMdd", out var oldUntil))
        {
            var shiftedUntil = oldUntil.AddDays(dayShift);
            newRrule = $"{cleanRrule};UNTIL={shiftedUntil:yyyyMMdd}";
        }
        else if (countPart is not null && int.TryParse(countPart[6..], out var totalCount))
        {
            newRrule = $"{cleanRrule};COUNT={Math.Max(1, totalCount - usedCount)}";
        }

        // Keep time component and duration, shift the dates to newDate
        DateTime? newDueDateTime = original.DueDateTime is { } dt ? WithDate(dt, newDate) : null;
        DateOnly? newEndDate = original is { EndDate: { } end, DueDate: { } start }
            ? newDate.AddDays(end.DayNumber - start.DayNumber)
            : null;

        // Per-occurrence state from here on is keyed to dates the series no longer falls on
        db.RecurrenceExceptions.RemoveRange(
            original.RecurrenceExceptions.Where(e => e.OriginalDate >= fromDate).ToList());

        // Nothing precedes the moved occurrence: move the series itself instead of leaving an
        // empty original behind
        if (usedCount == 0)
        {
            original.DueDate = newDate;
            original.DueDateTime = newDueDateTime;
            original.EndDate = newEndDate;
            original.Rrule = newRrule;
            await db.SaveChangesAsync();
            await RefreshSeriesCompletionAsync(original.Id);
            return (original, original);
        }

        // End the original series the day before fromDate
        original.Rrule = $"{cleanRrule};UNTIL={fromDate.AddDays(-1):yyyyMMdd}";

        var newTask = new TodoTask
        {
            ProjectId = original.ProjectId,
            CreatedById = original.CreatedById,
            AssignedToId = original.AssignedToId,
            Title = original.Title,
            Description = original.Description,
            Priority = original.Priority,
            DueDate = newDate,
            DueDateTime = newDueDateTime,
            EndDate = newEndDate,
            HideFromCalendar = original.HideFromCalendar,
            SkipNotification = original.SkipNotification,
            Rrule = newRrule,
            SortOrder = original.SortOrder,
        };

        foreach (var tag in original.TaskTags)
            newTask.TaskTags.Add(new TaskTag { TagId = tag.TagId });
        foreach (var reminder in original.Reminders)
            newTask.Reminders.Add(new TaskReminder { OffsetMinutes = reminder.OffsetMinutes });

        // Copy subtasks
        foreach (var sub in original.Subtasks.OrderBy(s => s.SortOrder))
        {
            newTask.Subtasks.Add(new Subtask
            {
                Title = sub.Title,
                IsCompleted = false,
                SortOrder = sub.SortOrder,
            });
        }

        db.Tasks.Add(newTask);
        await db.SaveChangesAsync();
        // The original now ends the day before fromDate, so it may have no open occurrences left
        await RefreshSeriesCompletionAsync(original.Id);

        return (original, newTask);
    }

    public async Task ToggleOccurrenceSubtaskAsync(
        Guid seriesId, DateOnly occurrenceDate, Guid subtaskId, bool isCompleted)
    {
        var exception = await GetOrCreateExceptionAsync(seriesId, occurrenceDate);
        await db.SaveChangesAsync(); // Ensure exception is persisted

        var completion = await db.ExceptionSubtaskCompletions
            .FirstOrDefaultAsync(c => c.RecurrenceExceptionId == exception.Id && c.SubtaskId == subtaskId);

        if (completion is not null)
        {
            completion.IsCompleted = isCompleted;
        }
        else
        {
            db.ExceptionSubtaskCompletions.Add(new ExceptionSubtaskCompletion
            {
                RecurrenceExceptionId = exception.Id,
                SubtaskId = subtaskId,
                IsCompleted = isCompleted,
            });
        }

        await db.SaveChangesAsync();
    }

    /// <summary>
    /// "N left" badges only matter for the near future, so remaining-occurrence counts stop here;
    /// anything beyond is reported as "more than <see cref="RemainingOccurrencesCap"/>".
    /// </summary>
    public const int RemainingOccurrencesCap = 99;

    /// <summary>
    /// For a bounded series (UNTIL or COUNT), returns a function giving the number of non-skipped
    /// occurrences from a given original occurrence date to the end of the series, inclusive,
    /// counted only up to <see cref="RemainingOccurrencesCap"/> + 1 (meaning "more than the cap").
    /// Returns null for open-ended series.
    /// </summary>
    private static Func<DateOnly, int>? BuildRemainingCounter(TodoTask master)
    {
        if (!IsBounded(master.Rrule!)) return null;

        var seriesStart = master.DueDate ?? DateOnly.FromDateTime(DateTime.UtcNow);
        var calEvent = new CalendarEvent
        {
            DtStart = new CalDateTime(seriesStart.Year, seriesStart.Month, seriesStart.Day),
        };
        calEvent.RecurrenceRules.Add(new RecurrencePattern(master.Rrule!));
        var calendar = new Ical.Net.Calendar();
        calendar.Events.Add(calEvent);

        var skipped = master.RecurrenceExceptions
            .Where(e => e.IsSkipped)
            .Select(e => e.OriginalDate)
            .ToHashSet();

        return from => calendar.GetOccurrences(new CalDateTime(from.Year, from.Month, from.Day))
            .Select(o => DateOnly.FromDateTime(o.Period.StartTime.Value))
            .Where(d => d >= from && !skipped.Contains(d))
            .Distinct()
            .Take(RemainingOccurrencesCap + 1)
            .Count();
    }

    private TaskResponse BuildOccurrenceResponse(TodoTask master, DateOnly occurrenceDate, RecurrenceException? exception, int? remainingOccurrences = null)
    {
        var effectiveDueDate = exception?.OverriddenDueDate ?? occurrenceDate;
        DateTime? effectiveDueDateTime;
        if (exception?.OverriddenDueDateTime is { } overriddenDt)
            effectiveDueDateTime = overriddenDt;
        else if (master.DueDateTime is { } masterDt)
            effectiveDueDateTime = new DateTime(effectiveDueDate.Year, effectiveDueDate.Month, effectiveDueDate.Day,
                masterDt.Hour, masterDt.Minute, masterDt.Second, masterDt.Kind);
        else
            effectiveDueDateTime = null;
        var effectiveTitle = exception?.Title ?? master.Title;
        var effectiveDescription = exception?.Description ?? master.Description;
        var effectivePriority = exception?.Priority ?? master.Priority;

        Guid? effectiveAssignedToId;
        string? effectiveAssignedToName;
        if (exception is { ClearAssignedTo: true })
        {
            effectiveAssignedToId = null;
            effectiveAssignedToName = null;
        }
        else if (exception?.AssignedToId is not null)
        {
            effectiveAssignedToId = exception.AssignedToId;
            effectiveAssignedToName = exception.AssignedTo?.DisplayName;
        }
        else
        {
            effectiveAssignedToId = master.AssignedToId;
            effectiveAssignedToName = master.AssignedTo?.DisplayName;
        }

        // Build subtask responses with per-occurrence completion state
        var subtaskCompletions = exception?.SubtaskCompletions
            ?.ToDictionary(c => c.SubtaskId, c => c.IsCompleted)
            ?? new Dictionary<Guid, bool>();

        var subtasks = master.Subtasks
            .OrderBy(s => s.SortOrder)
            .Select(s => new SubtaskResponse(
                s.Id,
                s.Title,
                subtaskCompletions.TryGetValue(s.Id, out var completed) ? completed : false,
                s.SortOrder))
            .ToList();

        var tags = master.TaskTags
            .Select(tt => new TagResponse(tt.Tag.Id, tt.Tag.Name, tt.Tag.Color))
            .ToList();

        var reminders = master.Reminders
            .Select(r => new ReminderResponse(r.Id, r.OffsetMinutes))
            .ToList();

        // Propagate duration: apply the same day offset from the master's DueDate→EndDate to each occurrence
        DateOnly? occurrenceEndDate = null;
        if (master.EndDate.HasValue && master.DueDate.HasValue)
        {
            var durationDays = master.EndDate.Value.DayNumber - master.DueDate.Value.DayNumber;
            occurrenceEndDate = effectiveDueDate.AddDays(durationDays);
        }

        return new TaskResponse(
            master.Id,
            master.ProjectId,
            master.Project.Name,
            master.Project.Color,
            master.CreatedById,
            master.CreatedBy.DisplayName,
            effectiveAssignedToId,
            effectiveAssignedToName,
            effectiveTitle,
            effectiveDescription,
            effectivePriority,
            effectiveDueDate,
            occurrenceEndDate,
            effectiveDueDateTime,
            exception?.CompletedAt,
            master.Rrule,
            occurrenceDate,
            exception is not null,
            master.HideFromCalendar,
            master.SkipNotification,
            subtasks,
            tags,
            reminders,
            master.SortOrder,
            master.CreatedAt,
            master.UpdatedAt,
            remainingOccurrences is { } r ? Math.Min(r, RemainingOccurrencesCap) : null,
            remainingOccurrences > RemainingOccurrencesCap);
    }

    private async Task<RecurrenceException> GetOrCreateExceptionAsync(Guid seriesId, DateOnly occurrenceDate)
    {
        var exception = await db.RecurrenceExceptions
            .FirstOrDefaultAsync(e => e.TaskId == seriesId && e.OriginalDate == occurrenceDate);

        if (exception is not null) return exception;

        exception = new RecurrenceException
        {
            TaskId = seriesId,
            OriginalDate = occurrenceDate,
        };
        db.RecurrenceExceptions.Add(exception);
        return exception;
    }

    public async Task RefreshSeriesCompletionAsync(Guid seriesId)
    {
        var master = await db.Tasks
            .Include(t => t.RecurrenceExceptions)
            .FirstOrDefaultAsync(t => t.Id == seriesId && !t.IsDeleted);
        if (master?.Rrule is null) return;

        bool finished;
        try { finished = IsSeriesFinished(master); }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not evaluate completion of series {TaskId} with RRULE {Rrule}", master.Id, master.Rrule);
            return;
        }

        if (finished == master.CompletedAt is not null) return;
        master.CompletedAt = finished ? DateTime.UtcNow : null;
        await db.SaveChangesAsync();
    }

    private static bool IsBounded(string rrule) =>
        rrule.Split(';').Any(p => p.StartsWith("UNTIL=", StringComparison.OrdinalIgnoreCase)
                               || p.StartsWith("COUNT=", StringComparison.OrdinalIgnoreCase));

    /// <summary>
    /// A bounded series (UNTIL or COUNT) is finished when every occurrence is completed or skipped.
    /// Open-ended series never finish.
    /// </summary>
    private static bool IsSeriesFinished(TodoTask master)
    {
        if (!IsBounded(master.Rrule!)) return false;

        var exceptionsByDate = master.RecurrenceExceptions
            .GroupBy(e => e.OriginalDate)
            .ToDictionary(g => g.Key, g => g.First());
        var seriesStart = master.DueDate ?? DateOnly.FromDateTime(DateTime.UtcNow);
        return FindNextOpenOccurrence(master, seriesStart.AddDays(-1), exceptionsByDate) is null;
    }

    private static DateTime WithDate(DateTime time, DateOnly date) =>
        DateTime.SpecifyKind(date.ToDateTime(TimeOnly.FromDateTime(time)), time.Kind);

    private static bool IsEmptyException(RecurrenceException e)
    {
        return !e.IsSkipped
            && e.CompletedAt is null
            && e.Title is null
            && e.Description is null
            && e.Priority is null
            && e.OverriddenDueDate is null
            && e.OverriddenDueDateTime is null
            && e.AssignedToId is null
            && !e.ClearAssignedTo;
    }

    /// <summary>
    /// First occurrence strictly after <paramref name="after"/> that is neither completed nor skipped,
    /// or null if the series has ended. Bounded scan so a fully-completed infinite series can't loop forever.
    /// </summary>
    private static DateOnly? FindNextOpenOccurrence(
        TodoTask master, DateOnly after, Dictionary<DateOnly, RecurrenceException> exceptionsByDate)
    {
        var startDate = master.DueDate ?? DateOnly.FromDateTime(DateTime.UtcNow);
        var calEvent = new CalendarEvent
        {
            DtStart = new CalDateTime(startDate.Year, startDate.Month, startDate.Day),
        };
        calEvent.RecurrenceRules.Add(new RecurrencePattern(master.Rrule!));

        var calendar = new Ical.Net.Calendar();
        calendar.Events.Add(calEvent);

        var searchFrom = after.AddDays(1);
        var searchStart = new CalDateTime(searchFrom.Year, searchFrom.Month, searchFrom.Day);

        const int maxScan = 1000;
        foreach (var o in calendar.GetOccurrences(searchStart).Take(maxScan))
        {
            var date = DateOnly.FromDateTime(o.Period.StartTime.Value);
            if (date <= after) continue;
            if (exceptionsByDate.TryGetValue(date, out var ex) && (ex.IsSkipped || ex.CompletedAt is not null))
                continue;
            return date;
        }

        return null;
    }

    internal List<DateOnly> GetOccurrences(string rrule, DateOnly startDate, DateOnly rangeStart, DateOnly rangeEnd)
    {
        var recur = new RecurrencePattern(rrule);

        var calEvent = new CalendarEvent
        {
            DtStart = new CalDateTime(startDate.Year, startDate.Month, startDate.Day),
        };
        calEvent.RecurrenceRules.Add(recur);

        var calendar = new Ical.Net.Calendar();
        calendar.Events.Add(calEvent);

        var searchStart = new CalDateTime(rangeStart.Year, rangeStart.Month, rangeStart.Day);
        var rangeEndDt = rangeEnd.ToDateTime(TimeOnly.MaxValue);

        const int maxOccurrences = 1000;

        var occurrences = calendar.GetOccurrences(searchStart)
            .TakeWhile(o => o.Period.StartTime.Value <= rangeEndDt)
            .Take(maxOccurrences + 1)
            .ToList();

        if (occurrences.Count > maxOccurrences)
        {
            logger.LogWarning("RRULE {Rrule} starting {StartDate} produced >{Max} occurrences in range [{RangeStart},{RangeEnd}]; truncating.",
                rrule, startDate, maxOccurrences, rangeStart, rangeEnd);
            occurrences = occurrences.Take(maxOccurrences).ToList();
        }

        return occurrences
            .Select(o => DateOnly.FromDateTime(o.Period.StartTime.Value))
            .Where(d => d >= rangeStart && d <= rangeEnd)
            .Distinct()
            .OrderBy(d => d)
            .ToList();
    }
}
