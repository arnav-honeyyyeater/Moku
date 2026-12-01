"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, MailCheck } from "lucide-react";
import { EMAIL_OTP_MAX_LENGTH, EMAIL_OTP_PATTERN } from "@/lib/moku/email-otp";
import { AuthFrame } from "./auth-frame";
import { Captcha, captchaSiteKey } from "./captcha";
import { ApiError, errorText, json, request } from "./client";

export type AuthMode =
  "login" | "signup" | "confirm" | "forgot" | "reset" | "resend";

const content = {
  login: {
    title: "Welcome back.",
    description: "Sign in to your study space.",
    action: "Sign in",
  },
  signup: {
    title: "Create your account.",
    description: "We’ll email you a code to verify your address.",
    action: "Send verification code",
  },
  confirm: {
    title: "Verify your email.",
    description: "Enter the code from Moku’s email. Check your spam folder if it’s missing.",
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
    title: "Get a new code.",
    description: "Use the email address you signed up with.",
    action: "Send new code",
  },
};

const signedInDestination = {
  login: "/desk",
  confirm: "/onboarding",
  reset: "/auth/login?reset=success",
} as const;

export function AuthView({
  mode,
  tokenHash,
  signupsOpen,
  passwordChanged,
}: {
  mode: AuthMode;
  tokenHash?: string;
  signupsOpen: boolean;
  passwordChanged: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState(mode);
  const [confirmationHash, setConfirmationHash] = useState(mode === "confirm" ? tokenHash : undefined);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPasswordText, setShowPasswordText] = useState(false);
  const [code, setCode] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [recoveryRequested, setRecoveryRequested] = useState(false);
  const [notice, setNotice] = useState(passwordChanged ? "Password updated. Sign in with your new password." : "");
  const [failure, setFailure] = useState<{ message: string; code?: string }>();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const focusTitle = useRef(false);
  const needCaptcha = ["login", "signup", "forgot", "resend"].includes(step);
  const showCode = step === "confirm" && !confirmationHash;
  const showEmail = needCaptcha || showCode;
  const showPassword = step === "login" || step === "signup" || (step === "reset" && !!tokenHash);
  const passwordHint = step === "signup";
  const passwordInvalid = failure?.code === "INVALID_CREDENTIALS" || failure?.code === "WEAK_PASSWORD";
  const codeInvalid = showCode && failure?.code === "INVALID_CONFIRMATION";
  const { title, description, action } = content[step];
  const closed = !signupsOpen && (step === "signup" || step === "resend");

  useEffect(() => {
    if (!focusTitle.current) return;
    focusTitle.current = false;
    titleRef.current?.focus();
  }, [step, recoveryRequested]);

  useEffect(() => {
    if (!failure) return;
    const field = codeInvalid ? codeRef.current : passwordInvalid ? passwordRef.current : null;
    if (field) {
      field.focus();
      field.select();
    } else {
      errorRef.current?.focus();
    }
  }, [failure, codeInvalid, passwordInvalid]);

  function showStep(next: AuthMode, message = "") {
    focusTitle.current = true;
    setStep(next);
    setConfirmationHash(undefined);
    setPassword("");
    setShowPasswordText(false);
    setCode("");
    setCaptchaToken("");
    setFailure(undefined);
    setNotice(message);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (needCaptcha && captchaSiteKey && !captchaToken)) return;
    setPending(true);
    setFailure(undefined);
    setNotice("");
    let navigating = false;
    try {
      const trimmed = email.trim();
      const captcha = captchaToken ? { captchaToken } : {};
      const body = {
        login: { email: trimmed, password, ...captcha },
        signup: { email: trimmed, password, ...captcha },
        confirm: showCode ? { email: trimmed, code } : { tokenHash: confirmationHash },
        forgot: { email: trimmed, ...captcha },
        reset: { tokenHash, password },
        resend: { email: trimmed, ...captcha },
      }[step];
      await request(`/api/auth/${step}`, json("POST", body));
      if (step === "signup" || step === "resend") {
        setEmail(trimmed);
        showStep("confirm", step === "resend"
          ? "If this email is awaiting verification, a new code is on its way."
          : "If this address is new to Moku, your code is on its way.");
      } else if (step === "forgot") {
        focusTitle.current = true;
        setRecoveryRequested(true);
      } else {
        navigating = true;
        router.replace(signedInDestination[step]);
        router.refresh();
      }
    } catch (error) {
      setFailure({ message: errorText(error), code: error instanceof ApiError ? error.code : undefined });
      if (needCaptcha) {
        setCaptchaToken("");
        setAttempt((count) => count + 1);
      }
    } finally {
      if (!navigating) setPending(false);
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
        ) : recoveryRequested ? (
          <>
            <span className="moku-auth-symbol">
              <MailCheck size={27} aria-hidden="true" />
            </span>
            <h1 id="auth-title" ref={titleRef} tabIndex={-1}>Check your inbox.</h1>
            <p role="status">
              If an account matches that email, we’ll send a password reset link. Check Spam if it doesn’t arrive.
            </p>
            <Link className="moku-subtle-link" href="/auth/login">
              Back to sign in
            </Link>
          </>
        ) : (
          <>
            <h1 id="auth-title" ref={titleRef} tabIndex={-1}>{title}</h1>
            <p>{step === "confirm" && !showCode ? "Confirm this email to finish creating your account." : description}</p>
            {notice && <p className="moku-status" role="status">{notice}</p>}
            {step === "reset" && !tokenHash ? (
              <Link
                className="moku-button moku-button--primary"
                href="/auth/forgot"
              >
                Request a reset link <ArrowRight size={17} />
              </Link>
            ) : (
              <form onSubmit={submit} className="moku-form" aria-busy={pending}>
                {showEmail && (
                  <label>
                    Email address
                    <input
                      className="moku-input"
                      type="email"
                      name="email"
                      autoComplete="email"
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        if (passwordInvalid || codeInvalid) setFailure(undefined);
                      }}
                      readOnly={pending}
                      required
                    />
                  </label>
                )}
                {showPassword && (
                  <div className="moku-auth-field">
                    <label htmlFor="moku-auth-password">{step === "reset" ? "New password" : "Password"}</label>
                    <div className="moku-password-field">
                      <input
                        className="moku-input"
                        id="moku-auth-password"
                        type={showPasswordText ? "text" : "password"}
                        name="password"
                        autoComplete={step === "login" ? "current-password" : "new-password"}
                        minLength={step === "login" ? undefined : 8}
                        maxLength={72}
                        value={password}
                        ref={passwordRef}
                        onChange={(event) => {
                          setPassword(event.target.value);
                          if (passwordInvalid) setFailure(undefined);
                        }}
                        aria-invalid={passwordInvalid || undefined}
                        aria-describedby={[passwordHint && "auth-password-hint", passwordInvalid && "auth-error"].filter(Boolean).join(" ") || undefined}
                        readOnly={pending}
                        required
                      />
                      <button
                        className="moku-password-toggle"
                        type="button"
                        aria-controls="moku-auth-password"
                        onClick={() => setShowPasswordText((show) => !show)}
                      >
                        {showPasswordText ? "Hide" : "Show"}<span className="sr-only"> password</span>
                      </button>
                    </div>
                    {passwordHint && <p className="moku-field-hint" id="auth-password-hint">Use at least 8 characters.</p>}
                  </div>
                )}
                {showCode && (
                  <label>
                    Verification code
                    <input
                      className="moku-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      name="code"
                      pattern={EMAIL_OTP_PATTERN}
                      title="Enter the full verification code from your email."
                      value={code}
                      ref={codeRef}
                      onChange={(event) => {
                        setCode(event.target.value.replace(/[^0-9]/g, "").slice(0, EMAIL_OTP_MAX_LENGTH));
                        if (codeInvalid) setFailure(undefined);
                      }}
                      aria-invalid={codeInvalid || undefined}
                      aria-describedby={codeInvalid ? "auth-error" : undefined}
                      readOnly={pending}
                      required
                    />
                  </label>
                )}
                {step === "login" && (
                  <div className="moku-auth-help">
                    <Link className="moku-subtle-link" href="/auth/forgot">
                      Forgot your password?
                    </Link>
                    {(signupsOpen || failure?.code === "EMAIL_UNVERIFIED") && (
                      <button type="button" className="moku-subtle-link" disabled={pending} onClick={() => showStep("confirm")}>
                        Verify email
                      </button>
                    )}
                  </div>
                )}
                {failure && (
                  <p className="moku-error" role="alert" id="auth-error" ref={errorRef} tabIndex={-1}>
                    {failure.message}
                  </p>
                )}
                <div className="moku-auth-actions">
                  {needCaptcha && <Captcha key={`${step}-${attempt}`} onToken={setCaptchaToken} />}
                  <button
                    className="moku-button moku-button--primary"
                    disabled={pending || !!(needCaptcha && captchaSiteKey && !captchaToken)}
                    type="submit"
                  >
                    {pending ? "Please wait…" : action}
                    <ArrowRight size={17} aria-hidden="true" />
                  </button>
                </div>
              </form>
            )}
            {step === "login" ? (
              <div className="moku-auth-registration">
                {signupsOpen ? (
                  <>
                    <span>New to Moku?</span>
                    <Link className="moku-button" href="/auth/signup">Create account <ArrowRight size={15} aria-hidden="true" /></Link>
                  </>
                ) : <span>Registration is currently closed.</span>}
              </div>
            ) : (
              <div className="moku-auth-links">
                {mode === "login" ? (
                  <button type="button" className="moku-subtle-link" disabled={pending} onClick={() => showStep("login")}>
                    <ArrowLeft size={15} aria-hidden="true" /> Back to sign in
                  </button>
                ) : (
                  <Link className="moku-subtle-link" href="/auth/login">
                    <ArrowLeft size={15} aria-hidden="true" /> Back to sign in
                  </Link>
                )}
                {step === "confirm" && signupsOpen && (
                  <button type="button" className="moku-subtle-link" disabled={pending} onClick={() => showStep("resend")}>
                    Request a new code
                  </button>
                )}
                {(step === "signup" || step === "resend") && (
                  <button type="button" className="moku-subtle-link" disabled={pending} onClick={() => showStep("confirm")}>
                    I already have a code
                  </button>
                )}
                {step === "reset" && tokenHash && (
                  <Link className="moku-subtle-link" href="/auth/forgot">Request a new reset link</Link>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </AuthFrame>
  );
}
