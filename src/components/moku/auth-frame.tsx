import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { Brand } from "./brand";
import { AppearanceControl } from "./appearance-control";

export function AuthFrame({ children, footerAction, wide }: { children: ReactNode; footerAction?: ReactNode; wide?: boolean }) {
  return (
    <main className={wide ? "moku-auth-frame moku-auth-frame--wide" : "moku-auth-frame"}>
      <div className="moku-auth-main">
        <Brand />
        {children}
        <footer className="moku-auth-footer">
          <Link href="/privacy" className="moku-subtle-link">Privacy</Link>
          {footerAction}
          <AppearanceControl compact />
        </footer>
      </div>
      {!wide && <div className="moku-auth-art" aria-hidden="true">
        <Image
          src="/quiet-library/daylight.webp"
          alt=""
          fill
          sizes="(max-width: 760px) 100vw, 49vw"
          priority
        />
      </div>}
    </main>
  );
}
