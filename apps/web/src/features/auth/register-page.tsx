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

// Mirrors registerSchema in apps/api/src/auth/auth.dto.ts.
const schema = z.object({
  displayName: z.string().trim().min(1, "Enter your name.").max(120, "Use 120 characters or fewer."),
  email: z.string().trim().email("Enter a valid email address.").max(320),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(128, "Password must not exceed 128 characters."),
});

export function RegisterPage() {
  const { register } = useAuth();
  const location = useLocation();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(form: HTMLFormElement) {
    setError(null);
    const parsed = schema.safeParse({ displayName, email, password });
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
      await register({
        displayName: parsed.data.displayName,
        email: parsed.data.email,
        password: parsed.data.password,
      });
    } catch (failure) {
      setErrors(serverFieldErrors(failure));
      setError(authErrorMessage(failure));
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Create account"
      subtitle="You get a personal workspace for your workflows."
      error={error}
      submitting={submitting}
      submitLabel="Create account"
      submittingLabel="Creating account…"
      onSubmit={(form) => void submit(form)}
      footer={
        <>
          Already have an account?{" "}
          <Link to="/login" state={location.state} className="font-medium text-[var(--accent)] hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <AuthField
        id="displayName"
        label="Name"
        autoComplete="name"
        autoFocus
        value={displayName}
        onChange={(event) => setDisplayName(event.target.value)}
        error={errors.displayName}
      />
      <AuthField
        id="email"
        label="Email"
        type="email"
        autoComplete="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={errors.email}
      />
      <AuthField
        id="password"
        label="Password"
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={errors.password}
        hint="8 to 128 characters."
      />
    </AuthLayout>
  );
}
