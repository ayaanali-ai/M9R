"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/browser";

type AuthMode = "login" | "signup";
type Notice = { tone: "error" | "success"; text: string };

const passwordChecks = [
  { label: "8 or more characters", test: (value: string) => value.length >= 8 },
  { label: "One uppercase letter", test: (value: string) => /[A-Z]/.test(value) },
  { label: "One number", test: (value: string) => /\d/.test(value) },
] as const;

function getFriendlyError(message: string) {
  const normalized = message.toLowerCase();

  if (normalized.includes("invalid login credentials")) {
    return "The email or password is incorrect. Check your details and try again.";
  }
  if (normalized.includes("email not confirmed")) {
    return "Confirm your email before signing in. Check your inbox for the verification link.";
  }
  if (normalized.includes("user already registered")) {
    return "An account already exists for this email. Sign in instead.";
  }
  if (normalized.includes("password")) {
    return "Your password does not meet the security requirements.";
  }
  if (normalized.includes("rate") || normalized.includes("too many")) {
    return "Too many attempts. Wait a moment before trying again.";
  }

  return "We couldn’t complete that request. Please try again.";
}

export default function AuthForm({ configured }: { configured: boolean }) {
  const router = useRouter();
  const emailId = useId();
  const passwordId = useId();
  const passwordHelpId = useId();
  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const passwordIsValid = passwordChecks.every(({ test }) => test(password));

  function changeMode(nextMode: AuthMode) {
    setMode(nextMode);
    setPassword("");
    setNotice(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    if (mode === "signup" && !passwordIsValid) {
      setNotice({ tone: "error", text: "Complete all password requirements to continue." });
      return;
    }

    const supabase = createClient();
    if (!configured || !supabase) {
      setNotice({
        tone: "error",
        text: "Sign-in is temporarily unavailable. Please try again shortly.",
      });
      return;
    }

    setBusy(true);
    setNotice(null);

    try {
      const result =
        mode === "login"
          ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
          : await supabase.auth.signUp({
              email: email.trim(),
              password,
              options: { emailRedirectTo: `${window.location.origin}/auth/confirm` },
            });

      if (result.error) {
        setNotice({ tone: "error", text: getFriendlyError(result.error.message) });
        return;
      }

      if (mode === "signup" && !result.data.session) {
        setNotice({
          tone: "success",
          text: `Confirmation sent to ${email.trim()}. Open the link in that email to activate your account.`,
        });
        return;
      }

      setNotice({ tone: "success", text: "Signed in. Opening your workspace…" });
      router.replace("/dashboard");
      router.refresh();
    } catch {
      setNotice({
        tone: "error",
        text: "We couldn’t reach the sign-in service. Check your connection and try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-card">
      <div className="auth-mode-switch" role="tablist" aria-label="Authentication method">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "login"}
          className={mode === "login" ? "auth-mode-active" : ""}
          onClick={() => changeMode("login")}
          disabled={busy}
        >
          Sign in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "signup"}
          className={mode === "signup" ? "auth-mode-active" : ""}
          onClick={() => changeMode("signup")}
          disabled={busy}
        >
          Create account
        </button>
      </div>

      <header className="auth-heading">
        <p className="auth-eyebrow">{mode === "login" ? "Welcome back" : "Private by default"}</p>
        <h1>{mode === "login" ? "Sign in to OathLock" : "Create your workspace"}</h1>
        <p>
          {mode === "login"
            ? "Access your traces, reports, and prevention rules."
            : "Start a secure workspace for your AI execution evidence."}
        </p>
      </header>

      <form onSubmit={submit} className="auth-form">
        <div className="auth-field">
          <label htmlFor={emailId}>Work email</label>
          <input
            id={emailId}
            type="email"
            inputMode="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="product-input auth-input"
            placeholder="you@company.com"
            disabled={busy}
          />
        </div>

        <div className="auth-field">
          <label htmlFor={passwordId}>Password</label>
          <input
            id={passwordId}
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            required
            minLength={8}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-describedby={mode === "signup" ? passwordHelpId : undefined}
            className="product-input auth-input"
            placeholder={mode === "login" ? "Enter your password" : "Create a strong password"}
            disabled={busy}
          />
        </div>

        {mode === "signup" && (
          <div id={passwordHelpId} className="auth-requirements" aria-label="Password requirements">
            {passwordChecks.map(({ label, test }) => {
              const met = test(password);
              return (
                <span key={label} className={met ? "auth-requirement-met" : ""}>
                  <span aria-hidden="true">{met ? "✓" : "·"}</span>
                  {label}
                </span>
              );
            })}
          </div>
        )}

        {notice && (
          <div
            className={`auth-notice auth-notice-${notice.tone}`}
            role={notice.tone === "error" ? "alert" : "status"}
            aria-live={notice.tone === "error" ? "assertive" : "polite"}
          >
            <span className="auth-notice-mark" aria-hidden="true">
              {notice.tone === "success" ? "✓" : "!"}
            </span>
            <span>{notice.text}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={busy || !email || !password}
          className="auth-submit"
        >
          {busy && <span className="auth-spinner" aria-hidden="true" />}
          <span>
            {busy
              ? mode === "login"
                ? "Signing in…"
                : "Creating account…"
              : mode === "login"
                ? "Sign in securely"
                : "Create account"}
          </span>
        </button>
      </form>

      <p className="auth-switch-copy">
        {mode === "login" ? "New to OathLock?" : "Already have an account?"}{" "}
        <button
          type="button"
          onClick={() => changeMode(mode === "login" ? "signup" : "login")}
          disabled={busy}
        >
          {mode === "login" ? "Create an account" : "Sign in"}
        </button>
      </p>

      <div className="auth-trust-note">
        <span aria-hidden="true">◇</span>
        Your evidence remains isolated to your workspace.
      </div>
    </div>
  );
}
