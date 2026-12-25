import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { z } from "zod";
import {
  AuthField,
  AuthLayout,
  authErrorMessage,
  focusFirstError,
  serverFieldErrors,
  type FieldErrors,
} from "./auth-layout";
import { useAuth } from "./auth-provider";

// Mirrors loginSchema in apps/api/src/auth/auth.dto.ts.
const schema = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(320),
  password: z.string().min(1, "Enter your password.").max(128, "Password is too long."),
});

export function LoginPage() {
  const { login } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(form: HTMLFormElement) {
    setError(null);
    const parsed = schema.safeParse({ email, password });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        next[issue.path[0] as keyof FieldErrors] ??= issue.message;
      }
      setErrors(next);
      focusFirstError(form, next);
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await login({ email: parsed.data.email, password: parsed.data.password });
    } catch (failure) {
      setErrors(serverFieldErrors(failure));
      setError(authErrorMessage(failure));
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Sign in"
      subtitle="Sign in to your FlowForge workspace."
      error={error}
      submitting={submitting}
      submitLabel="Sign in"
      submittingLabel="Signing in…"
      onSubmit={(form) => void submit(form)}
      footer={
        <>
          New to FlowForge?{" "}
          <Link to="/register" state={location.state} className="font-medium text-[var(--accent)] hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <AuthField
        id="email"
        label="Email"
        type="email"
        autoComplete="email"
        autoFocus
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={errors.email}
      />
      <AuthField
        id="password"
        label="Password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={errors.password}
      />
    </AuthLayout>
  );
}
