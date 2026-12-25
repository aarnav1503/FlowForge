import { useEffect, type InputHTMLAttributes, type ReactNode } from "react";
import { FlowForgeLogoMark } from "@/components/navigation/sidebar";
import { Button, Input } from "@/components/ui";
import { ApiError } from "@/lib/api-client";

export type FieldErrors = Partial<Record<"email" | "password" | "displayName", string>>;

export function authErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "INVALID_CREDENTIALS") return "Invalid email or password.";
    if (error.status === 429) return "Too many attempts. Wait a few minutes and try again.";
    if (error.status >= 500) return "Something went wrong on our side. Please try again.";
    return error.message;
  }
  return "Could not reach FlowForge. Check your connection and try again.";
}

/** Maps the API's VALIDATION_ERROR details onto form fields. */
export function serverFieldErrors(error: unknown): FieldErrors {
  const result: FieldErrors = {};
  if (!(error instanceof ApiError) || !Array.isArray(error.details)) return result;
  for (const detail of error.details as { path?: unknown; message?: unknown }[]) {
    const path = Array.isArray(detail.path) ? detail.path.join(".") : detail.path;
    if (
      (path === "email" || path === "password" || path === "displayName") &&
      typeof detail.message === "string"
    ) {
      result[path] = detail.message;
    }
  }
  return result;
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
  hint?: string;
  error?: string;
}

export function AuthField({ id, label, hint, error, ...props }: FieldProps) {
  const messageId = `${id}-message`;
  const message = error ?? hint;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] leading-[20px] font-medium text-[var(--text)]">
        {label}
      </label>
      <Input
        id={id}
        name={id}
        required
        invalid={Boolean(error)}
        aria-describedby={message ? messageId : undefined}
        className="h-9"
        {...props}
      />
      {message ? (
        <p
          id={messageId}
          className={`text-[12px] leading-[16px] ${error ? "text-[var(--error)]" : "text-[var(--text-secondary)]"}`}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  error: string | null;
  submitting: boolean;
  submitLabel: string;
  submittingLabel: string;
  onSubmit: (form: HTMLFormElement) => void;
  footer: ReactNode;
  children: ReactNode;
}

export function AuthLayout(props: AuthLayoutProps) {
  const { title, subtitle, error, submitting, submitLabel, submittingLabel, footer } = props;

  useEffect(() => {
    document.title = `FlowForge — ${title}`;
  }, [title]);

  return (
    <main className="flex min-h-dvh items-center justify-center overflow-y-auto bg-[var(--bg)] p-4 sm:p-6">
      <div className="flex w-full max-w-[380px] flex-col gap-5">
        <div className="flex items-center justify-center gap-2.5">
          <FlowForgeLogoMark />
          <span className="text-[16px] leading-[24px] font-semibold text-[var(--text)]">
            FlowForge
          </span>
        </div>
        <section className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-control)] sm:p-6">
          <h1 className="text-[20px] leading-[28px] font-semibold text-[var(--text)]">{title}</h1>
          <p className="mt-1 text-[13px] leading-[20px] text-[var(--text-secondary)]">{subtitle}</p>
          <form
            noValidate
            aria-busy={submitting}
            className="mt-5 flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!submitting) props.onSubmit(event.currentTarget);
            }}
          >
            {error ? (
              <p
                role="alert"
                className="rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-3 py-2 text-[13px] leading-[20px] text-[var(--error)]"
              >
                {error}
              </p>
            ) : null}
            {props.children}
            <Button type="submit" size="lg" disabled={submitting} className="mt-1 w-full">
              {submitting ? submittingLabel : submitLabel}
            </Button>
          </form>
        </section>
        <p className="text-center text-[13px] leading-[20px] text-[var(--text-secondary)]">
          {footer}
        </p>
      </div>
    </main>
  );
}

export function focusFirstError(form: HTMLFormElement, errors: FieldErrors): void {
  const first = ["displayName", "email", "password"].find(
    (name) => errors[name as keyof FieldErrors],
  );
  if (first) form.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
}
