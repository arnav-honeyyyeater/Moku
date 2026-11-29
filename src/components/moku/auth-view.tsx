"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, MailCheck } from "lucide-react";
import { AuthFrame } from "./auth-frame";
import { Captcha, captchaSiteKey } from "./captcha";
import { errorText, json, request } from "./client";

export type AuthMode =
  "login" | "signup" | "confirm" | "forgot" | "reset" | "resend";

const content = {
  login: {
    title: "Welcome back.",
    description: "Sign in to your study space.",
    action: "Sign in",
  },
  signup: {
    title: "Find your focus.",
    description: "Create an account to study with Moku.",
    action: "Create account",
  },
  confirm: {
    title: "Verify your email.",
    description: "Confirm your address to open your Moku account.",
    action: "Verify email",
  },
  forgot: {
    title: "Reset your password.",
    description: "Enter the email address you use for Moku.",
    action: "Send reset link",
  },
  reset: {
    title: "Choose a new password.",
    description: "Use a password with at least eight characters.",
    action: "Save password",
  },
  resend: {
    title: "Get a new link.",
    description: "Enter the email address you signed up with.",
    action: "Resend verification",
  },
};

export function AuthView({
  mode,
  tokenHash,
  signupsOpen,
}: {
  mode: AuthMode;
  tokenHash?: string;
  signupsOpen: boolean;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState("");
  const needCaptcha = ["login", "signup", "forgot", "resend"].includes(mode);
  const showEmail = needCaptcha || (mode === "confirm" && !tokenHash);
  const showPassword =
    mode === "login" || mode === "signup" || (mode === "reset" && !!tokenHash);
  const { title, description, action } = content[mode];
  const closed = !signupsOpen && (mode === "signup" || mode === "resend");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (needCaptcha && captchaSiteKey && !captchaToken)) return;
    setPending(true);
    setError("");
    try {
      const trimmed = email.trim();
      const captcha = captchaToken ? { captchaToken } : {};
      const body = {
        login: { email: trimmed, password, ...captcha },
        signup: { email: trimmed, password, ...captcha },
        confirm: tokenHash
          ? { tokenHash }
          : { email: trimmed, code: code.trim() },
        forgot: { email: trimmed, ...captcha },
        reset: { tokenHash, password },
        resend: { email: trimmed, ...captcha },
      }[mode];
      await request(`/api/auth/${mode}`, json("POST", body));
      if (mode === "signup" || mode === "forgot" || mode === "resend") {
        setComplete(true);
      } else {
        router.replace("/feed");
        router.refresh();
      }
    } catch (error) {
      setError(errorText(error));
      if (needCaptcha) {
        setCaptchaToken("");
        setAttempt((count) => count + 1);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthFrame>
      <section className="moku-auth-panel" aria-labelledby="auth-title">
        {closed ? (
          <>
            <h1 id="auth-title">Sign-ups are closed.</h1>
            <p>Sign in if you already have a Moku account.</p>
            <Link
              className="moku-button moku-button--primary"
              href="/auth/login"
            >
              Sign in <ArrowRight size={17} />
            </Link>
          </>
        ) : complete ? (
          <>
            <span className="moku-auth-symbol">
              <MailCheck size={27} />
            </span>
            <h1 id="auth-title">Check your inbox.</h1>
            <p role="status">
              {mode === "forgot"
                ? "If an account matches that email, we’ll send a password reset link."
                : "Open your verification email to finish creating your account."}
            </p>
            {mode !== "forgot" && (
              <Link
                className="moku-button moku-button--primary"
                href="/auth/confirm"
              >
                Enter a verification code <ArrowRight size={17} />
              </Link>
            )}
            <Link className="moku-subtle-link" href="/auth/login">
              Back to sign in
            </Link>
          </>
        ) : (
          <>
            <h1 id="auth-title">{title}</h1>
            <p>{description}</p>
            {mode === "reset" && !tokenHash ? (
              <Link
                className="moku-button moku-button--primary"
                href="/auth/forgot"
              >
                Request a reset link <ArrowRight size={17} />
              </Link>
            ) : (
              <form onSubmit={submit} className="moku-form">
                {showEmail && (
                  <label>
                    Email address
                    <input
                      className="moku-input"
                      type="email"
                      name="email"
                      autoComplete="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      required
                    />
                  </label>
                )}
                {showPassword && (
                  <label>
                    {mode === "reset" ? "New password" : "Password"}
                    <input
                      className="moku-input"
                      type="password"
                      name="password"
                      autoComplete={
                        mode === "login" ? "current-password" : "new-password"
                      }
                      minLength={mode === "login" ? undefined : 8}
                      maxLength={72}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      required
                    />
                  </label>
                )}
                {mode === "confirm" && !tokenHash && (
                  <label>
                    Verification code
                    <input
                      className="moku-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      name="code"
                      maxLength={6}
                      pattern="[0-9]{6}"
                      value={code}
                      onChange={(event) => setCode(event.target.value)}
                      required
                    />
                  </label>
                )}
                {mode === "login" && (
                  <Link className="moku-subtle-link" href="/auth/forgot">
                    Forgot your password?
                  </Link>
                )}
                {needCaptcha && (
                  <Captcha attempt={attempt} onToken={setCaptchaToken} />
                )}
                {error && (
                  <p className="moku-error" role="alert">
                    {error}
                  </p>
                )}
                <button
                  className="moku-button moku-button--primary"
                  disabled={
                    pending ||
                    !!(needCaptcha && captchaSiteKey && !captchaToken)
                  }
                  type="submit"
                >
                  {pending ? "Please wait…" : action}
                  <ArrowRight size={17} />
                </button>
              </form>
            )}
            {mode === "login" ? (
              signupsOpen && (
                <div className="moku-auth-links">
                  <Link href="/auth/signup">Create an account</Link>
                  <Link href="/auth/confirm">Verify your email</Link>
                </div>
              )
            ) : (
              <div className="moku-auth-links">
                <Link className="moku-subtle-link" href="/auth/login">
                  <ArrowLeft size={15} /> Back to sign in
                </Link>
                {mode === "confirm" && signupsOpen && (
                  <Link className="moku-subtle-link" href="/auth/resend">
                    Resend verification
                  </Link>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </AuthFrame>
  );
}
