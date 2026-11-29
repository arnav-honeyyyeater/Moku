import "server-only";

import { type AuthError } from "@supabase/supabase-js";
import { z } from "zod";
import { EMAIL_OTP_PATTERN } from "../email-otp";
import { authClient, recoveryAuthClient } from "./auth";
import { signupsEnabled } from "./auth-config";
import { body, enforceOrigin, fail, json, route } from "./http";
import { limit } from "./rate-limit";

const email = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254);
const password = z.string().min(8, "Use at least 8 characters for your password.")
  .max(72).refine((value) => Buffer.byteLength(value) <= 72, "Use a password up to 72 bytes long.");
const captchaToken = z.string().trim().min(1).max(4_096).optional();
const credentials = z.object({ email, password, captchaToken });
const emailAction = z.object({ email, captchaToken });
const tokenHash = z.string().trim().min(1).max(512);
const emailCode = z.string().regex(new RegExp(`^${EMAIL_OTP_PATTERN}$`), "Enter the full verification code from your email.");
const challengeEnabled = () => Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
const hosted = () => Boolean(process.env.VERCEL_ENV);

function tokenForAuth(token: string | undefined) {
  if (challengeEnabled() && !token) fail(400, "CAPTCHA_REQUIRED", "Complete the verification challenge.");
  return token;
}

function emailAuthGate() {
  if (!signupsEnabled()) fail(403, "SIGNUPS_DISABLED", "Moku sign-ups are currently closed.");
  if (hosted() && !challengeEnabled()) fail(503, "AUTH_UNAVAILABLE", "Email sign-up is temporarily unavailable.");
}

function loginGate(address: string) {
  if (challengeEnabled() || (!hosted() && signupsEnabled())) return;
  const judges = (process.env.JUDGE_LOGIN_EMAILS ?? "").toLowerCase().split(",").map((value) => value.trim());
  if (signupsEnabled() || !judges.includes(address)) {
    fail(403, "SIGN_IN_UNAVAILABLE", "Standard sign-in is temporarily unavailable.");
  }
}

function authError(error: AuthError, fallback: string) {
  if (error.code === "captcha_failed") fail(400, "CAPTCHA_FAILED", "The challenge expired. Try it again.");
  if (error.status === 429) fail(429, "RATE_LIMITED", "Too many requests. Try again shortly.");
  if (error.status && error.status >= 500) fail(503, "AUTH_UNAVAILABLE", fallback);
  if (error.code === "weak_password") fail(400, "WEAK_PASSWORD", "Choose a stronger password.");
  if (error.code === "email_not_confirmed") fail(403, "EMAIL_UNVERIFIED", "Confirm your email before signing in.");
  fail(400, "AUTH_FAILED", fallback);
}

function emailRedirect(request: Request, path: string) {
  return new URL(path, process.env.APP_ORIGIN ?? request.url).toString();
}

export function signup(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    emailAuthGate();
    const input = credentials.parse(await body(request));
    await limit(request, "auth", input.email);
    const client = await authClient();
    const { data, error } = await client.auth.signUp({
      email: input.email,
      password: input.password,
      options: { captchaToken: tokenForAuth(input.captchaToken), emailRedirectTo: emailRedirect(request, "/auth/confirm") },
    });
    if (error && error.code !== "user_already_exists" && error.code !== "email_exists") {
      authError(error, "We could not send your confirmation email. Try again in a moment.");
    }
    if (data.session) {
      await client.auth.signOut({ scope: "local" });
      fail(503, "AUTH_UNAVAILABLE", "Email confirmation is temporarily unavailable.");
    }
    return json({ confirmationRequired: true }, 202);
  });
}

export function login(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const input = credentials.extend({ password: z.string().min(1).max(72) }).parse(await body(request));
    await limit(request, "auth", input.email);
    loginGate(input.email);
    const client = await authClient();
    const { data, error } = await client.auth.signInWithPassword({
      email: input.email,
      password: input.password,
      options: { captchaToken: tokenForAuth(input.captchaToken) },
    });
    if (error?.code === "invalid_credentials") fail(401, "INVALID_CREDENTIALS", "The email or password was incorrect.");
    if (error) authError(error, "Sign-in could not be completed.");
    if (!data.user?.email_confirmed_at || data.user.is_anonymous) {
      await client.auth.signOut({ scope: "local" });
      fail(403, "EMAIL_UNVERIFIED", "Confirm your email before signing in.");
    }
    return json({ user: { id: data.user.id, email: data.user.email } });
  });
}

export function logout(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const client = await authClient();
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error && error.code !== "session_not_found") authError(error, "Sign-out could not be completed. Try again.");
    return json({ signedOut: true });
  });
}

export function confirm(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const input = z.union([z.object({ tokenHash }), z.object({ email, code: emailCode })]).parse(await body(request));
    await limit(request, "auth", "email" in input ? input.email : undefined);
    const client = await authClient();
    const { data, error } = await client.auth.verifyOtp(
      "tokenHash" in input
        ? { type: "email", token_hash: input.tokenHash }
        : { type: "email", token: input.code, email: input.email },
    );
    if (error?.status === 429) fail(429, "RATE_LIMITED", "Too many attempts. Try again shortly.");
    if (error?.status && error.status >= 500) fail(503, "AUTH_UNAVAILABLE", "Email verification is temporarily unavailable. Try again shortly.");
    if (error || !data.user?.email_confirmed_at || data.user.is_anonymous) {
      fail(400, "INVALID_CONFIRMATION", "This confirmation is incorrect, expired, or already used.");
    }
    return json({ user: { id: data.user.id, email: data.user.email } });
  });
}

export function forgot(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const input = emailAction.parse(await body(request));
    await limit(request, "auth", input.email);
    if (hosted() && !challengeEnabled()) fail(503, "AUTH_UNAVAILABLE", "Email recovery is temporarily unavailable.");
    const client = await authClient();
    const { error } = await client.auth.resetPasswordForEmail(input.email, {
      redirectTo: emailRedirect(request, "/auth/reset"),
      captchaToken: tokenForAuth(input.captchaToken),
    });
    if (error && error.code !== "user_not_found") authError(error, "We could not send the password reset email. Try again in a moment.");
    return json({ accepted: true }, 202);
  });
}

export function reset(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    const input = z.object({ tokenHash, password }).parse(await body(request));
    await limit(request, "auth", input.tokenHash);
    const client = recoveryAuthClient();
    const { data, error } = await client.auth.verifyOtp({ type: "recovery", token_hash: input.tokenHash });
    try {
      if (error && (error.status === 429 || (error.status ?? 0) >= 500)) {
        authError(error, "Password recovery is temporarily unavailable. Try again shortly.");
      }
      if (error || !data.user?.email_confirmed_at || data.user.is_anonymous || !data.session) {
        fail(400, "INVALID_RECOVERY", "This reset link is invalid, expired, or already used.");
      }
      const result = await client.auth.updateUser({ password: input.password });
      if (result.error) authError(result.error, "We could not update your password. Request a new reset link.");
    } finally {
      if (data.session) await client.auth.signOut({ scope: "local" });
    }
    return json({ reset: true });
  });
}

export function resend(request: Request) {
  return route(async () => {
    enforceOrigin(request);
    emailAuthGate();
    const input = emailAction.parse(await body(request));
    await limit(request, "auth", input.email);
    const client = await authClient();
    const { error } = await client.auth.resend({
      type: "signup",
      email: input.email,
      options: { captchaToken: tokenForAuth(input.captchaToken), emailRedirectTo: emailRedirect(request, "/auth/confirm") },
    });
    if (error && error.code !== "user_not_found") authError(error, "We could not resend the email. Try again in a moment.");
    return json({ accepted: true }, 202);
  });
}

export function realtimeToken(request: Request) {
  return route(async () => {
    if (request.headers.get("sec-fetch-site") === "cross-site") fail(403, "INVALID_ORIGIN", "Open Moku to connect.");
    const client = await authClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user?.email_confirmed_at || user.is_anonymous) fail(401, "SIGNED_OUT", "Sign in to connect.");
    await limit(request, "read", user.id);
    const { data: { session } } = await client.auth.getSession();
    if (!session?.access_token || !session.expires_at) fail(401, "SIGNED_OUT", "Sign in to connect.");
    return json({ accessToken: session.access_token, expiresAt: session.expires_at });
  });
}
