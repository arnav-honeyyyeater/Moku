import "server-only";

import { createServerClient } from "@supabase/ssr";
import { createClient, type User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { fail } from "./http";

const sessionCookie = { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" } as const;

function authConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  return url && key ? { url, key } : null;
}

function requireAuthConfig() {
  const config = authConfig();
  if (!config) fail(503, "AUTH_UNAVAILABLE", "Moku sign-in is still being configured.");
  return config;
}

export async function authClient() {
  const config = requireAuthConfig();
  const jar = await cookies();
  return createServerClient(config.url, config.key, {
    cookieOptions: sessionCookie,
    cookies: {
      getAll: () => jar.getAll(),
      setAll(values) {
        for (const { name, value, options } of values) {
          try {
            jar.set(name, value, { ...options, ...sessionCookie });
          } catch {
            // The middleware refreshes credentials before server components render.
          }
        }
      },
    },
  });
}

export function recoveryAuthClient() {
  const config = requireAuthConfig();
  return createClient(config.url, config.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function verified(user: User | null | undefined): user is User {
  return Boolean(user?.email_confirmed_at && !user.is_anonymous);
}

export async function getUser() {
  if (!authConfig()) return null;
  const client = await authClient();
  const { data } = await client.auth.getUser();
  return verified(data.user) ? data.user : null;
}

export async function requireUser() {
  const user = await getUser();
  if (!user) fail(401, "SIGNED_OUT", "Sign in with a verified email to continue.");
  return user;
}

export async function refreshAuth(request: NextRequest) {
  let response = NextResponse.next({ request });
  const config = authConfig();
  if (!config || !request.cookies.getAll().some(({ name }) => name.startsWith("sb-") && name.includes("-auth-token"))) {
    return response;
  }
  const client = createServerClient(config.url, config.key, {
    cookieOptions: sessionCookie,
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values, headers) {
        for (const { name, value } of values) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of values) {
          response.cookies.set(name, value, { ...options, ...sessionCookie });
        }
        for (const [name, value] of Object.entries(headers ?? {})) response.headers.set(name, value);
        response.headers.set("Cache-Control", "private, no-store");
      },
    },
  });
  await client.auth.getUser();
  return response;
}
