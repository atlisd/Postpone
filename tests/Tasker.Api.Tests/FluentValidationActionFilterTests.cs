using FluentValidation;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Tasker.Api.Filters;
using Tasker.Api.Models.Dtos.Projects;
using Tasker.Api.Validators;
using Xunit;

namespace Tasker.Api.Tests;

public class FluentValidationActionFilterTests
{
    [Fact]
    public async Task InvalidArgument_AddsErrorsToModelState_AndStillCallsNext()
    {
        var (filter, context) = Create(new CreateProjectRequest("", "red", null, null));
        var nextCalled = false;

        await filter.OnActionExecutionAsync(context, () => { nextCalled = true; return Task.FromResult<ActionExecutedContext>(null!); });

        Assert.True(nextCalled); // [ApiController]'s ModelStateInvalidFilter turns this into the 400
        Assert.False(context.ModelState.IsValid);
        Assert.Equal("Name is required", Assert.Single(context.ModelState["Name"]!.Errors).ErrorMessage);
        Assert.Equal("Color must be a valid hex color", Assert.Single(context.ModelState["Color"]!.Errors).ErrorMessage);
    }

    [Fact]
    public async Task ValidArgument_LeavesModelStateValid()
    {
        var (filter, context) = Create(new CreateProjectRequest("Groceries", "#22c55e", null, null));

        await filter.OnActionExecutionAsync(context, () => Task.FromResult<ActionExecutedContext>(null!));

        Assert.True(context.ModelState.IsValid);
    }

    [Fact]
    public async Task ArgumentsWithoutValidator_AreIgnored()
    {
        var (filter, context) = Create(Guid.NewGuid(), null);

        await filter.OnActionExecutionAsync(context, () => Task.FromResult<ActionExecutedContext>(null!));

        Assert.True(context.ModelState.IsValid);
    }

    [Fact]
    public void Filter_RunsBeforeApiControllerModelStateCheck()
    {
        // ModelStateInvalidFilter.FilterOrder is -2000; ours must be lower to populate ModelState first.
        Assert.True(FluentValidationActionFilter.FilterOrder < -2000);
    }

    private static (FluentValidationActionFilter, ActionExecutingContext) Create(params object?[] arguments)
    {
        var services = new ServiceCollection()
            .AddValidatorsFromAssemblyContaining<LoginRequestValidator>()
            .BuildServiceProvider();

        var actionContext = new ActionContext(
            new DefaultHttpContext { RequestServices = services },
            new RouteData(),
            new ActionDescriptor());

        var args = arguments.Select((a, i) => (Key: $"arg{i}", Value: a)).ToDictionary(x => x.Key, x => x.Value);
        var context = new ActionExecutingContext(actionContext, [], args, controller: new object());

        return (new FluentValidationActionFilter(services), context);
    }
}
