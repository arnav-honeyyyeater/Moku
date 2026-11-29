import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { AuthFrame } from "@/components/moku/auth-frame";

export default function NotFound() {
  return (
    <AuthFrame>
      <section className="moku-auth-panel" aria-labelledby="not-found-title">
        <h1 id="not-found-title">Page unavailable.</h1>
        <p>Head back to Moku to find your feed and focus room.</p>
        <Link href="/" className="moku-button moku-button--primary">
          Return to Moku <ArrowRight size={17} aria-hidden="true" />
        </Link>
      </section>
    </AuthFrame>
  );
}
