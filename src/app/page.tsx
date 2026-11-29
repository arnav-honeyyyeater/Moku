import Link from "next/link";
import Image from "next/image";
import { ArrowRight, BookOpen, Clock3, Radio } from "lucide-react";
import { Brand } from "@/components/moku/brand";
import { getUser } from "@/lib/moku/server/auth";
import { redirect } from "next/navigation";

export default async function HomePage() {
  if (await getUser()) redirect("/feed");
  const signupsOpen = process.env.SIGNUPS_ENABLED !== "false";

  return (
    <main className="moku-landing">
      <header className="moku-landing-nav">
        <Brand />
        <Link href="/auth/login" className="moku-button">
          Sign in
        </Link>
      </header>
      <section className="moku-hero" aria-labelledby="intro-title">
        <div className="moku-hero-copy">
          <div className="moku-hero-kicker">
            <span /> A study space for students
          </div>
          <h1 id="intro-title">
            Study{" "}
            <br />
            <em>in sync.</em>
          </h1>
          <p>
            Set a focus timer, find people studying right now, and share what
            you worked on.
          </p>
          <Link
            href={signupsOpen ? "/auth/signup" : "/auth/login"}
            className="moku-button moku-button--primary"
          >
            {signupsOpen ? "Create an account" : "Sign in to Moku"}{" "}
            <ArrowRight size={18} />
          </Link>
        </div>
        <div className="moku-hero-art" aria-hidden="true">
          <Image
            className="moku-hero-photo"
            src="/moku-study.webp"
            alt=""
            fill
            sizes="(max-width: 760px) 90vw, 50vw"
            priority
          />
          <div className="moku-hero-grid" />
          <div className="moku-hero-paper">
            <div className="moku-hero-paper-heading">
              <Clock3 size={18} /> Focus session<span>25 / 5</span>
            </div>
            <div className="moku-hero-clock">
              <span>25:00</span>
              <small>READY TO FOCUS</small>
            </div>
            <div className="moku-hero-paper-foot">
              <span />
              <span />
              <span />
            </div>
          </div>
          <div className="moku-hero-tag">
            <Radio size={17} /> Studying together
          </div>
        </div>
      </section>
      <footer className="moku-landing-footer">
        <span>
          <Clock3 size={17} /> Focus and break timers
        </span>
        <span>
          <Radio size={17} /> Live study sessions
        </span>
        <span>
          <BookOpen size={17} /> Notes from your day
        </span>
        <Link href="/privacy" className="moku-subtle-link moku-landing-privacy">
          Privacy
        </Link>
      </footer>
    </main>
  );
}
