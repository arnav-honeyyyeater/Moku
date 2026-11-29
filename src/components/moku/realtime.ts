"use client";

import { useEffect, useRef } from "react";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { request } from "./client";

export function useMokuRealtime(
  topic: string | undefined,
  refresh: (payload?: unknown) => void,
  event = "study:changed",
  refreshOnConnect = true,
  trackPresence = false,
) {
  const latest = useRef(refresh);
  useEffect(() => {
    latest.current = refresh;
  }, [refresh]);

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key =
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!topic || !url || !key) return;
    const config = { url, key };
    let currentAccessToken: string | null = null;
    const controller = new AbortController();
    let client: SupabaseClient | undefined;
    let channel: RealtimeChannel | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;

    async function connect() {
      try {
        if (!client) {
          const { createClient } = await import("@supabase/supabase-js");
          if (controller.signal.aborted) return;
          client = createClient(config.url, config.key, { accessToken: async () => currentAccessToken });
        }
        const { accessToken, expiresAt } = await request<{
          accessToken: string;
          expiresAt: number;
        }>("/api/auth/realtime-token", { signal: controller.signal });
        if (controller.signal.aborted) return;
        currentAccessToken = accessToken;
        await client.realtime.setAuth(accessToken);
        if (controller.signal.aborted) return;
        if (!channel && topic) {
          channel = client.channel(topic, { config: { private: true } });
          if (trackPresence) {
            channel.on("presence", { event: "sync" }, () => {
              if (channel && !controller.signal.aborted) latest.current(Object.keys(channel.presenceState()).length);
            });
          } else {
            channel.on("broadcast", { event }, ({ payload }) => latest.current(payload));
          }
          channel.subscribe((status) => {
            if (controller.signal.aborted || status !== "SUBSCRIBED") return;
            if (trackPresence) void channel?.track({ connected: true });
            else if (refreshOnConnect) latest.current();
          });
        }
        retry = setTimeout(
          () => void connect(),
          Math.max(15_000, expiresAt * 1000 - Date.now() - 60_000),
        );
      } catch {
        if (!controller.signal.aborted)
          retry = setTimeout(() => void connect(), 30_000);
      }
    }

    void connect();
    return () => {
      controller.abort();
      clearTimeout(retry);
      if (client && channel) void client.removeChannel(channel);
    };
  }, [topic, event, refreshOnConnect, trackPresence]);
}
