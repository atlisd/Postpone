using FluentValidation;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Tasker.Api.Filters;

/// <summary>
/// Runs the registered FluentValidation <see cref="IValidator{T}"/> for every bound action
/// argument and copies failures into ModelState.
///
/// Replaces the deprecated FluentValidation.AspNetCore auto-validation. Its order (-3000)
/// puts it ahead of [ApiController]'s ModelStateInvalidFilter (-2000), so invalid requests
/// still get the standard 400 ValidationProblemDetails response, unchanged from before.
/// </summary>
public sealed class FluentValidationActionFilter(IServiceProvider services) : IAsyncActionFilter
{
    public const int FilterOrder = -3000;

    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        foreach (var argument in context.ActionArguments.Values)
        {
            if (argument is null) continue;

            var validatorType = typeof(IValidator<>).MakeGenericType(argument.GetType());
            if (services.GetService(validatorType) is not IValidator validator) continue;

            var result = await validator.ValidateAsync(
                new ValidationContext<object>(argument),
                context.HttpContext.RequestAborted);

            foreach (var error in result.Errors)
                context.ModelState.AddModelError(error.PropertyName, error.ErrorMessage);
        }

        await next();
    }
}
