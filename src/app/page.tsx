import Link from "next/link";
import Image from "next/image";
import { ArrowDown, ArrowRight, BookOpen } from "lucide-react";
import { Brand } from "@/components/moku/brand";
import { LandingDemo } from "@/components/moku/landing-demo";
import { LandingMotion } from "@/components/moku/landing-motion";
import { getUser } from "@/lib/moku/server/auth";
import { signupsEnabled } from "@/lib/moku/server/auth-config";
import { redirect } from "next/navigation";
import styles from "./landing.module.css";

export default async function HomePage() {
  if (await getUser()) redirect("/feed");
  const signupsOpen = signupsEnabled();
  const entry = signupsOpen ? "/auth/signup" : "/auth/login";
  const entryLabel = signupsOpen ? "Create account" : "Sign in to Moku";

  return (
    <div className={styles.landing}>
      <a href="#intro-title" className="moku-skip">Skip to content</a>
      <header className={styles.nav + " moku-landing-nav"}>
        <Brand />
        <nav aria-label="Main navigation">
          <a className={styles.navStory} href="#try-focus">How it works</a>
          <Link href="/auth/login" className="moku-button">
            Sign in <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </nav>
      </header>

      <main id="landing-story">
        <section className={styles.hero + " moku-hero"} aria-labelledby="intro-title">
          <div className={styles.heroCopy}>
            <p className={styles.kicker}>A shared study space</p>
            <h1 id="intro-title">
              Study{" "}<br />
              <em>in sync.</em>
            </h1>
            <p className={styles.intro}>
              Take a seat in a quieter corner of the internet. Focus on what matters, study alongside others, and keep a record of the work you finish.
            </p>
            <div className={styles.heroActions}>
              <Link href={entry} className="moku-button moku-button--primary">
                {entryLabel} <ArrowRight size={17} aria-hidden="true" />
              </Link>
              <a href="#try-focus" className="moku-subtle-link">
                Try the timer <ArrowDown size={16} aria-hidden="true" />
              </a>
            </div>
          </div>
          <figure className={styles.heroFigure}>
            <div className={styles.heroFrame}>
              <Image
                className={styles.heroImage + " moku-hero-photo"}
                src="/quiet-library/daylight.webp"
                alt="An open notebook on a wooden desk overlooking a misty mountain valley."
                priority
                fill
                sizes="(max-width: 760px) 94vw, (max-width: 1400px) 54vw, 755px"
              />
            </div>
            <figcaption>
              <BookOpen size={15} aria-hidden="true" /> The Quiet Library
            </figcaption>
          </figure>
        </section>

        <section className={styles.studyProblem} aria-labelledby="study-problem-title">
          <h2 id="study-problem-title">Finding time is only the start.</h2>
          <p>Between lectures, deadlines, and distracting feeds, it can be hard to study regularly or find peers working on the same subjects. Moku brings a focus timer, a shared room, and a study journal into one place.</p>
        </section>

        <LandingDemo />

        <section className={styles.sdg} aria-labelledby="sdg-title">
          <div>
            <p className={styles.sdgLabel}>UN Sustainable Development Goal 4</p>
            <h2 id="sdg-title">Quality education</h2>
          </div>
          <div>
            <p>Moku supports university students as they build study routines and find academic peers. It contributes indirectly to Target 4.3 by making the digital study experience more accessible and collaborative for students participating in tertiary education.</p>
            <a className="moku-subtle-link" href="https://sdgs.un.org/goals/goal4">Read about Goal 4 <ArrowRight size={16} aria-hidden="true" /></a>
          </div>
        </section>

        <section className={styles.invitation} aria-labelledby="invitation-title" data-library-reveal>
          <div className={styles.inviteCopy}>
            <h2 id="invitation-title">Take a seat.</h2>
            <p>Bring whatever you’re working on today.</p>
          </div>
          <Link href={entry} className="moku-button moku-button--primary">
            {entryLabel} <ArrowRight size={17} aria-hidden="true" />
          </Link>
        </section>
      </main>
      <footer className={styles.footer + " moku-landing-footer"}>
        <Brand />
        <Link href="/privacy" className="moku-subtle-link">Privacy</Link>
      </footer>
      <LandingMotion />
    </div>
  );
}
