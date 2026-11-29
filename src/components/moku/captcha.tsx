"use client";

import { useEffect, useRef, useState } from "react";

interface TurnstileApi {
  render(
    node: HTMLElement,
    options: {
      sitekey: string;
      size: "normal" | "compact";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
      "timeout-callback": () => void;
    },
  ): string;
  remove(id: string): void;
}

function turnstile() {
  return (window as Window & { turnstile?: TurnstileApi }).turnstile;
}

export const captchaSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
let loadingScript: Promise<TurnstileApi> | undefined;

function loadTurnstile() {
  const existing = turnstile();
  if (existing) return Promise.resolve(existing);
  loadingScript ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    const timeout = window.setTimeout(failed, 12_000);

    function failed() {
      window.clearTimeout(timeout);
      script.remove();
      reject(new Error("Turnstile failed to load."));
    }

    script.addEventListener("error", failed, { once: true });
    script.addEventListener("load", () => {
      const api = turnstile();
      if (!api) return failed();
      window.clearTimeout(timeout);
      resolve(api);
    }, { once: true });
    document.head.append(script);
  }).catch((error) => {
    loadingScript = undefined;
    throw error;
  });
  return loadingScript;
}

export function Captcha({ onToken }: { onToken: (result: string) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const node = container.current;
    if (!captchaSiteKey || !node) return;
    const sitekey = captchaSiteKey;
    let disposed = false;
    let removeWidget: (() => void) | undefined;

    function failed() {
      if (disposed) return;
      onToken("");
      setStatus("error");
    }

    void loadTurnstile().then((client) => {
      if (disposed) return;
      const id = client.render(node, {
        sitekey,
        size: node.clientWidth < 300 ? "compact" : "normal",
        callback: (token) => {
          if (disposed) return;
          setStatus("ready");
          onToken(token);
        },
        "expired-callback": () => {
          if (disposed) return;
          onToken("");
          setStatus("loading");
        },
        "error-callback": failed,
        "timeout-callback": failed,
      });
      removeWidget = () => client.remove(id);
    }).catch(failed);

    return () => {
      disposed = true;
      removeWidget?.();
    };
  }, [onToken, retry]);

  if (!captchaSiteKey) return null;
  return (
    <div className="moku-captcha">
      <div className="moku-captcha-widget" ref={container} />
      {status === "loading" && <p className="moku-muted moku-captcha-loading" role="status">Loading the security check…</p>}
      {status === "error" && (
        <div className="moku-captcha-retry">
          <p className="moku-error" role="alert">The security check didn’t finish.</p>
          <button
            className="moku-subtle-link"
            type="button"
            onClick={() => {
              setStatus("loading");
              setRetry((current) => current + 1);
            }}
          >
            Retry security check
          </button>
        </div>
      )}
    </div>
  );
}
