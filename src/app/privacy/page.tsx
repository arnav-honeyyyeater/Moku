import type { Metadata } from "next";
import Link from "next/link";
import { Brand } from "@/components/moku/brand";

export const metadata: Metadata = { title: "Privacy" };

export default function PrivacyPage() {
  return (
    <main className="moku-utility">
      <header><Brand /><Link href="/" className="moku-subtle-link">Back to Moku</Link></header>
      <h1>Privacy</h1>
      <article aria-label="How Moku uses your data">
        <p>Your profile, posts, Notes, and running focus countdown are visible to signed-in Moku members. Your email address is used for account access.</p>
        <p>Moku uses a session cookie to keep you signed in. When the Inbox is available, messages are encrypted on your device and Moku stores ciphertext and delivery information.</p>
        <p>
          Moku uses Cloudflare Turnstile to detect automated sign-in activity. Cloudflare processes signals such as your IP address and browser information for verification.
          {" "}
          <a className="underline" href="https://www.cloudflare.com/en-gb/turnstile-privacy-policy/">Read the Cloudflare Turnstile Privacy Addendum</a>.
        </p>
      </article>
    </main>
  );
}
