using FluentValidation;
using Tasker.Api.Models.Dtos.Auth;

namespace Tasker.Api.Validators;

public class LoginRequestValidator : AbstractValidator<LoginRequest>
{
    public LoginRequestValidator()
    {
        RuleFor(x => x.Email)
            .NotEmpty().WithMessage("Email is required")
            .EmailAddress().WithMessage("Invalid email format")
            .MaximumLength(256);

        RuleFor(x => x.Password)
            .NotEmpty().WithMessage("Password is required")
            .MaximumLength(128);

        RuleFor(x => x.DeviceName).MaximumLength(100);
    }
}

public class ChangePasswordRequestValidator : AbstractValidator<ChangePasswordRequest>
{
    public ChangePasswordRequestValidator()
    {
        RuleFor(x => x.CurrentPassword).NotEmpty();
        RuleFor(x => x.NewPassword)
            .NotEmpty()
            .MinimumLength(6).WithMessage("Password must be at least 6 characters")
            .MaximumLength(128);
    }
}

public class AcceptInvitationRequestValidator : AbstractValidator<AcceptInvitationRequest>
{
    public AcceptInvitationRequestValidator()
    {
        RuleFor(x => x.Token).NotEmpty().MaximumLength(64);
        RuleFor(x => x.NewPassword)
            .NotEmpty()
            .MinimumLength(6).WithMessage("Password must be at least 6 characters")
            .MaximumLength(128);
    }
}

public class ResetPasswordRequestValidator : AbstractValidator<ResetPasswordRequest>
{
    public ResetPasswordRequestValidator()
    {
        RuleFor(x => x.Token).NotEmpty().MaximumLength(64);
        RuleFor(x => x.NewPassword)
            .NotEmpty()
            .MinimumLength(6).WithMessage("Password must be at least 6 characters")
            .MaximumLength(128);
    }
}

public class UpdateProfileRequestValidator : AbstractValidator<UpdateProfileRequest>
{
    public UpdateProfileRequestValidator()
    {
        RuleFor(x => x.DisplayName)
            .MaximumLength(100)
            .When(x => x.DisplayName is not null);

        RuleFor(x => x.CountdownPrecision)
            .InclusiveBetween(0, 3)
            .When(x => x.CountdownPrecision is not null);

        RuleFor(x => x.AllTasksGroupBy)
            .Must(v => v is "project" or "date" or "priority" or "none")
            .WithMessage("Group by must be project, date, priority or none")
            .When(x => x.AllTasksGroupBy is not null);

        // Keep in sync with COLOR_THEMES in client/src/lib/colorThemes.ts
        RuleFor(x => x.ColorTheme)
            .Must(v => v is "default" or "amber" or "ocean" or "forest" or "violet" or "graphite"
                or "sepia" or "contrast" or "red-green" or "blue-yellow")
            .WithMessage("Unknown color theme")
            .When(x => x.ColorTheme is not null);
    }
}
