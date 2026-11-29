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
        <p>Signed-in members can see your profile, posts, and shared Notes subject to your safety settings. Moku uses your email address for account access.</p>
        <p>Your tasks, Bookshelf items, personal progress, and reflections are private. You choose who can see your living status and whether to share your study subject or remaining time. Joined study table members can see the participant list and the shared clock.</p>
        <p>Moku uses a session cookie to keep you signed in. Direct and group messages, including attachments, are encrypted on your device. Moku stores encrypted content, conversation membership, and delivery information.</p>
        <p>
          Moku uses Cloudflare Turnstile to detect automated sign-in activity. Cloudflare processes signals such as your IP address and browser information for verification.
          {" "}
          <a className="underline" href="https://www.cloudflare.com/en-gb/turnstile-privacy-policy/">Read the Cloudflare Turnstile Privacy Addendum</a>.
        </p>
      </article>
    </main>
  );
}
