using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Tasker.Api.Data;
using Tasker.Api.Extensions;
using Tasker.Api.Models.Dtos.Tasks;
using Tasker.Api.Models.Entities;
using Tasker.Api.Services;

namespace Tasker.Api.Controllers;

[ApiController]
[Authorize]
public class TasksController(TaskerDbContext db, IProjectAccessService access, IRecurrenceService recurrenceService, ISyncService sync) : ControllerBase
{
    [HttpGet("api/projects/{projectId:guid}/tasks")]
    public async Task<IActionResult> ListByProject(Guid projectId, [FromQuery] bool includeCompleted = false)
    {
        var userId = User.GetUserId();
        if (!await access.CanAccessProjectAsync(userId, projectId))
            return NotFound();

        // Non-recurring tasks
        var regularQuery = db.Tasks
            .Where(t => t.ProjectId == projectId && !t.IsDeleted && t.Rrule == null);

        if (!includeCompleted)
            regularQuery = regularQuery.Where(t => t.CompletedAt == null);

        var regularTasks = await regularQuery
            .OrderBy(t => t.SortOrder)
            .ThenBy(t => t.DueDate.HasValue ? 0 : 1)
            .ThenBy(t => t.DueDate)
            .ThenByDescending(t => t.Priority)
            .ThenBy(t => t.CreatedAt)
            .Select(TaskResponse.Projection)
            .ToListAsync();

        // Recurring tasks: expand to virtual instances
        var today = await GetUserTodayAsync(userId);
        var recurringQuery = db.Tasks
            .Where(t => t.ProjectId == projectId && !t.IsDeleted && t.Rrule != null);
        var allOccurrences = await recurrenceService.ExpandOccurrencesAsync(
            recurringQuery, today.AddYears(-1), today.AddDays(90), includeNextBeyondRange: true);

        // Pick one incomplete occurrence per series: prefer earliest overdue, then earliest future.
        var nextOccurrences = allOccurrences
            .Where(o => o.CompletedAt == null)
            .GroupBy(o => o.Id)
            .Select(g => g.Where(o => o.IsOverdue(today)).OrderBy(o => o.DueDate).FirstOrDefault()
                         ?? g.Where(o => !o.IsOverdue(today)).OrderBy(o => o.DueDate).FirstOrDefault()
                         ?? g.OrderByDescending(o => o.DueDate).First())
            .ToList();

        List<TaskResponse> completedOccurrences = [];
        if (includeCompleted)
        {
            completedOccurrences = allOccurrences
                .Where(o => o.CompletedAt != null)
                .ToList();
        }

        var tasks = regularTasks
            .Concat(nextOccurrences)
            .Concat(completedOccurrences)
            .OrderBy(t => t.SortOrder)
            .ThenBy(t => t.DueDate.HasValue ? 0 : 1)
            .ThenBy(t => t.DueDate)
            .ThenByDescending(t => t.Priority)
            .ThenBy(t => t.CreatedAt)
            .ToList();

        return Ok(tasks);
    }

    [HttpPost("api/projects/{projectId:guid}/tasks")]
    public async Task<IActionResult> Create(Guid projectId, [FromBody] CreateTaskRequest request)
    {
        var userId = User.GetUserId();
        if (!await access.CanEditProjectAsync(userId, projectId))
            return Forbid();

        var task = new TodoTask
        {
            ProjectId = projectId,
            CreatedById = userId,
            Title = request.Title,
            Description = request.Description ?? "",
            Priority = request.Priority ?? 0,
            DueDate = request.DueDate,
            EndDate = request.EndDate,
            DueDateTime = request.DueDateTime,
            AssignedToId = request.AssignedToId,
        };

        db.Tasks.Add(task);

        if (request.TagIds is { Count: > 0 })
        {
            // Only the caller's own tags can be attached (same rule as AddTagToTask).
            var tagIds = await db.Tags
                .Where(t => request.TagIds.Contains(t.Id) && t.UserId == userId)
                .Select(t => t.Id)
                .ToListAsync();
            foreach (var tagId in tagIds)
                db.TaskTags.Add(new TaskTag { Task = task, TagId = tagId });
        }

        await db.SaveChangesAsync();

        var result = await GetTaskResponse(task.Id);
        await sync.TaskCreated(projectId, result);
        return Created($"/api/tasks/{task.Id}", result);
    }

    /// <summary>
    /// Finds tasks where every word of <paramref name="q"/> appears in the title, description, a subtask or a tag.
    /// A recurring series yields one row: its next matching open occurrence.
    /// <paramref name="keepTaskId"/> and <paramref name="keepOccurrence"/> name the task being edited, which is
    /// returned even when an edit means it no longer matches, so it doesn't vanish mid-edit.
    /// </summary>
    [HttpGet("api/tasks/search")]
    public async Task<IActionResult> Search(
        [FromQuery, StringLength(200)] string? q,
        [FromQuery] bool includeCompleted = false,
        [FromQuery] Guid? keepTaskId = null,
        [FromQuery] DateOnly? keepOccurrence = null)
    {
        var words = (q ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Distinct().ToArray();
        if (words.Length == 0) return Ok(Array.Empty<TaskResponse>());

        var userId = User.GetUserId();
        var today = await GetUserTodayAsync(userId);

        var matching = access.GetAccessibleTasks(userId);
        foreach (var word in words)
        {
            var pattern = $"%{word.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_")}%";
            matching = matching.Where(t => t.Id == keepTaskId
                || EF.Functions.ILike(t.Title, pattern, "\\")
                || EF.Functions.ILike(t.Description, pattern, "\\")
                || t.Subtasks.Any(s => EF.Functions.ILike(s.Title, pattern, "\\"))
                || t.TaskTags.Any(tt => EF.Functions.ILike(tt.Tag.Name, pattern, "\\"))
                // Single occurrences can carry their own title and description
                || t.RecurrenceExceptions.Any(e =>
                    EF.Functions.ILike(e.Title!, pattern, "\\") || EF.Functions.ILike(e.Description!, pattern, "\\")));
        }

        var regularTasks = await matching
            .Where(t => t.Rrule == null && (includeCompleted || t.CompletedAt == null))
            .Select(TaskResponse.Projection)
            .ToListAsync();

        // The query above matches whole series; check each occurrence's own text here
        bool Matches(TaskResponse t) => words.All(w =>
            Contains(t.Title, w) || Contains(t.Description, w)
            || t.Subtasks.Any(s => Contains(s.Title, w)) || t.Tags.Any(tag => Contains(tag.Name, w)));
        // Earliest overdue first, then earliest upcoming
        static TaskResponse? Next(IEnumerable<TaskResponse> occurrences) => occurrences.MinBy(o => o.DueDate);

        var occurrences = await recurrenceService.ExpandOccurrencesAsync(
            matching.Where(t => t.Rrule != null), today.AddYears(-1), today.AddDays(90), includeNextBeyondRange: true);
        var recurringTasks = occurrences
            .GroupBy(o => o.Id)
            .Select(series =>
            {
                var open = series.Where(o => o.CompletedAt == null).ToList();
                var isKept = series.Key == keepTaskId;
                return (isKept ? open.FirstOrDefault(o => o.OccurrenceDate == keepOccurrence) : null)
                    ?? Next(open.Where(Matches))
                    ?? (isKept ? Next(open) : null)
                    ?? (includeCompleted
                        ? series.Where(o => o.CompletedAt != null && Matches(o)).MaxBy(o => o.DueDate)
                        : null);
            })
            .OfType<TaskResponse>();

        // Open tasks first, and title matches ahead of matches in the details
        var tasks = regularTasks.Concat(recurringTasks)
            .OrderBy(t => t.CompletedAt.HasValue ? 1 : 0)
            .ThenBy(t => words.All(w => Contains(t.Title, w)) ? 0 : 1)
            .ThenBy(t => t.DueDate.HasValue ? 0 : 1)
            .ThenBy(t => t.DueDate)
            .ThenByDescending(t => t.Priority)
            .ThenBy(t => t.CreatedAt)
            .ToList();

        return Ok(tasks);

        static bool Contains(string text, string word) => text.Contains(word, StringComparison.OrdinalIgnoreCase);
    }

    [HttpGet("api/tasks/{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted);
        if (task is null) return NotFound();
        if (!await access.CanAccessProjectAsync(userId, task.ProjectId))
            return NotFound();

        var result = await GetTaskResponse(id);
        return Ok(result);
    }

    [HttpPut("api/tasks/{id:guid}")]
    public async Task<IActionResult> Update(Guid id, [FromBody] UpdateTaskRequest request)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        if (request.Title is not null) task.Title = request.Title;
        if (request.Description is not null) task.Description = request.Description;
        if (request.Priority.HasValue) task.Priority = request.Priority.Value;
        if (request.ClearDueDate) task.DueDate = null;
        else if (request.DueDate.HasValue) task.DueDate = request.DueDate.Value;
        if (request.ClearEndDate) task.EndDate = null;
        else if (request.EndDate.HasValue) task.EndDate = request.EndDate.Value;
        if (request.ClearDueDateTime) task.DueDateTime = null;
        else if (request.DueDateTime.HasValue) task.DueDateTime = request.DueDateTime.Value;
        if (request.ClearAssignedTo) task.AssignedToId = null;
        else if (request.AssignedToId.HasValue) task.AssignedToId = request.AssignedToId.Value;
        if (request.HideFromCalendar.HasValue) task.HideFromCalendar = request.HideFromCalendar.Value;
        if (request.SkipNotification.HasValue) task.SkipNotification = request.SkipNotification.Value;

        await db.SaveChangesAsync();
        if (task.Rrule is not null) await recurrenceService.RefreshSeriesCompletionAsync(id);

        var result = await GetTaskResponse(id);
        await sync.TaskUpdated(task.ProjectId, result);
        return Ok(result);
    }

    [HttpDelete("api/tasks/{id:guid}")]
    public async Task<IActionResult> Delete(Guid id)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        task.IsDeleted = true;
        await db.SaveChangesAsync();
        await sync.TaskDeleted(task.ProjectId, id);
        return NoContent();
    }

    [HttpPost("api/tasks/{id:guid}/complete")]
    public async Task<IActionResult> Complete(Guid id)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        task.CompletedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();

        var result = await GetTaskResponse(id);
        await sync.TaskUpdated(task.ProjectId, result);
        return Ok(result);
    }

    [HttpPost("api/tasks/{id:guid}/uncomplete")]
    public async Task<IActionResult> Uncomplete(Guid id)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        task.CompletedAt = null;
        await db.SaveChangesAsync();

        var result = await GetTaskResponse(id);
        await sync.TaskUpdated(task.ProjectId, result);
        return Ok(result);
    }

    [HttpPut("api/tasks/{id:guid}/move")]
    public async Task<IActionResult> Move(Guid id, [FromBody] MoveTaskRequest request)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();
        if (!await access.CanEditProjectAsync(userId, request.ProjectId))
            return Forbid();

        var oldProjectId = task.ProjectId;
        task.ProjectId = request.ProjectId;
        await db.SaveChangesAsync();

        var result = await GetTaskResponse(id);
        await sync.TaskDeleted(oldProjectId, id);
        await sync.TaskCreated(request.ProjectId, result);
        return Ok(result);
    }

    [HttpPost("api/projects/{projectId:guid}/tasks/reorder")]
    public async Task<IActionResult> ReorderTasks(Guid projectId, [FromBody] ReorderTasksRequest request)
    {
        var userId = User.GetUserId();
        if (!await access.CanEditProjectAsync(userId, projectId))
            return Forbid();

        var tasks = await db.Tasks
            .Where(t => request.OrderedIds.Contains(t.Id) && t.ProjectId == projectId && !t.IsDeleted)
            .ToListAsync();

        foreach (var task in tasks)
            task.SortOrder = request.OrderedIds.IndexOf(task.Id);

        await db.SaveChangesAsync();
        return NoContent();
    }

    [HttpPut("api/tasks/{id:guid}/due-date")]
    public async Task<IActionResult> UpdateDueDate(Guid id, [FromBody] UpdateDueDateRequest request)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        task.DueDate = request.DueDate;
        await db.SaveChangesAsync();
        if (task.Rrule is not null) await recurrenceService.RefreshSeriesCompletionAsync(id);

        var result = await GetTaskResponse(id);
        await sync.TaskUpdated(task.ProjectId, result);
        return Ok(result);
    }

    [HttpPut("api/tasks/{id:guid}/recurrence")]
    public async Task<IActionResult> SetRecurrence(Guid id, [FromBody] SetRecurrenceRequest request)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        try
        {
            await recurrenceService.SetRecurrenceAsync(id, request.Rrule);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }

        var result = await GetTaskResponse(id);
        return Ok(result);
    }

    [HttpPut("api/tasks/{id:guid}/series-time")]
    public async Task<IActionResult> UpdateSeriesTime(Guid id, [FromBody] UpdateSeriesTimeRequest request)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        if (request.DueDateTime.HasValue)
        {
            var time = request.DueDateTime.Value.TimeOfDay;
            var baseDate = task.DueDate ?? DateOnly.FromDateTime(DateTime.UtcNow);
            task.DueDateTime = new DateTime(baseDate.Year, baseDate.Month, baseDate.Day,
                time.Hours, time.Minutes, time.Seconds, DateTimeKind.Utc);

            // Propagate new time to all existing non-skipped exceptions
            var exceptions = await db.RecurrenceExceptions
                .Where(e => e.TaskId == id && !e.IsSkipped)
                .ToListAsync();
            foreach (var ex in exceptions)
            {
                var exDate = ex.OverriddenDueDate ?? ex.OriginalDate;
                ex.OverriddenDueDateTime = new DateTime(exDate.Year, exDate.Month, exDate.Day,
                    time.Hours, time.Minutes, time.Seconds, DateTimeKind.Utc);
            }
        }
        else
        {
            task.DueDateTime = null;

            var exceptions = await db.RecurrenceExceptions
                .Where(e => e.TaskId == id)
                .ToListAsync();
            foreach (var ex in exceptions)
                ex.OverriddenDueDateTime = null;
        }

        await db.SaveChangesAsync();

        var result = await GetTaskResponse(id);
        await sync.TaskUpdated(task.ProjectId, result);
        return Ok(result);
    }

    [HttpDelete("api/tasks/{id:guid}/recurrence")]
    public async Task<IActionResult> RemoveRecurrence(Guid id)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        await recurrenceService.RemoveRecurrenceAsync(id);

        var result = await GetTaskResponse(id);
        return Ok(result);
    }

    // --- Occurrence-specific endpoints ---

    [HttpPost("api/tasks/{id:guid}/occurrences/{date}/complete")]
    public async Task<IActionResult> CompleteOccurrence(Guid id, DateOnly date)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted && t.Rrule != null);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        await recurrenceService.CompleteOccurrenceAsync(id, date);
        await sync.TaskUpdated(task.ProjectId, new { taskId = id, occurrenceDate = date });
        return NoContent();
    }

    [HttpPost("api/tasks/{id:guid}/occurrences/{date}/uncomplete")]
    public async Task<IActionResult> UncompleteOccurrence(Guid id, DateOnly date)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted && t.Rrule != null);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        await recurrenceService.UncompleteOccurrenceAsync(id, date);
        await sync.TaskUpdated(task.ProjectId, new { taskId = id, occurrenceDate = date });
        return NoContent();
    }

    [HttpDelete("api/tasks/{id:guid}/occurrences/{date}")]
    public async Task<IActionResult> SkipOccurrence(Guid id, DateOnly date)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted && t.Rrule != null);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        await recurrenceService.SkipOccurrenceAsync(id, date);
        await sync.TaskUpdated(task.ProjectId, new { taskId = id, occurrenceDate = date });
        return NoContent();
    }

    [HttpPut("api/tasks/{id:guid}/occurrences/{date}")]
    public async Task<IActionResult> EditOccurrence(Guid id, DateOnly date, [FromBody] EditOccurrenceRequest request)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted && t.Rrule != null);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        await recurrenceService.EditOccurrenceAsync(id, date, request);
        await sync.TaskUpdated(task.ProjectId, new { taskId = id, occurrenceDate = date });
        return NoContent();
    }

    [HttpPut("api/tasks/{id:guid}/occurrences/{date}/due-date")]
    public async Task<IActionResult> RescheduleOccurrence(Guid id, DateOnly date, [FromBody] RescheduleOccurrenceRequest request)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted && t.Rrule != null);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        await recurrenceService.RescheduleOccurrenceAsync(id, date, request.NewDate);
        await sync.TaskUpdated(task.ProjectId, new { taskId = id, occurrenceDate = date });
        return NoContent();
    }

    [HttpPut("api/tasks/{id:guid}/occurrences/{date}/subtasks/{subtaskId:guid}")]
    public async Task<IActionResult> ToggleOccurrenceSubtask(
        Guid id, DateOnly date, Guid subtaskId, [FromBody] ToggleOccurrenceSubtaskRequest request)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted && t.Rrule != null);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        if (!await db.Subtasks.AnyAsync(s => s.Id == subtaskId && s.TaskId == id))
            return NotFound();

        await recurrenceService.ToggleOccurrenceSubtaskAsync(id, date, subtaskId, request.IsCompleted);
        await sync.TaskUpdated(task.ProjectId, new { taskId = id, occurrenceDate = date });
        return NoContent();
    }

    [HttpPost("api/tasks/{id:guid}/occurrences/{date}/split-from")]
    public async Task<IActionResult> SplitSeriesFrom(Guid id, DateOnly date, [FromBody] SplitFromOccurrenceRequest request)
    {
        var userId = User.GetUserId();
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == id && !t.IsDeleted && t.Rrule != null);
        if (task is null) return NotFound();
        if (!await access.CanEditProjectAsync(userId, task.ProjectId))
            return Forbid();

        var (original, newTask) = await recurrenceService.SplitSeriesFromAsync(id, date, request.NewDate);

        var updatedTaskResponse = await GetTaskResponse(original.Id);
        var newTaskResponse = await GetTaskResponse(newTask.Id);

        await sync.TaskUpdated(task.ProjectId, updatedTaskResponse);
        if (newTask.Id != original.Id)
            await sync.TaskCreated(task.ProjectId, newTaskResponse);

        return Ok(new SplitSeriesResponse(updatedTaskResponse, newTaskResponse));
    }

    private async Task<TaskResponse> GetTaskResponse(Guid taskId)
    {
        return await db.Tasks
            .Where(t => t.Id == taskId)
            .Select(TaskResponse.Projection)
            .FirstAsync();
    }

    private async Task<DateOnly> GetUserTodayAsync(Guid userId)
    {
        var user = await db.Users.FindAsync(userId);
        TimeZoneInfo tz = TimeZoneInfo.Utc;
        if (user?.Timezone is not null)
            try { tz = TimeZoneInfo.FindSystemTimeZoneById(user.Timezone); } catch { }
        return DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz));
    }
}
