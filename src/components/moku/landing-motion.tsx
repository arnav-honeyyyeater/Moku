"use client";

import { useEffect } from "react";

export function LandingMotion() {
  useEffect(() => {
    const story = document.getElementById("landing-story");
    if (!story || typeof IntersectionObserver !== "function" || typeof window.matchMedia !== "function") return;
    let disposed = false;
    let cleanUp: (() => void) | undefined;

    const trigger = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      trigger.disconnect();
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      void Promise.all([import("gsap"), import("gsap/ScrollTrigger")]).then(
        ([{ gsap }, { ScrollTrigger }]) => {
          if (disposed) return;
          gsap.registerPlugin(ScrollTrigger);
          const media = gsap.matchMedia();
          media.add("(prefers-reduced-motion: no-preference)", () => {
            const scene = story.querySelector("[data-library-scene]");
            const windowAtNight = scene?.querySelector("[data-library-night]");
            if (scene && windowAtNight) {
              gsap.fromTo(windowAtNight, { opacity: 0.18 }, {
                opacity: 1,
                ease: "none",
                scrollTrigger: { trigger: scene, start: "top 86%", end: "top 49%", scrub: true },
              });
            }
            for (const section of story.querySelectorAll<HTMLElement>("[data-library-reveal]")) {
              if (section.getBoundingClientRect().top < window.innerHeight * 0.84) continue;
              const parts = [...section.children];
              gsap.timeline({
                defaults: { duration: 0.55, ease: "power2.out" },
                scrollTrigger: { trigger: section, start: "top 87%", once: true },
              }).fromTo(parts, { y: 12, opacity: 0.72 }, { y: 0, opacity: 1, stagger: 0.06 });
            }
          }, story);
          cleanUp = () => media.revert();
        },
      ).catch(() => {
        // The page stays visible and usable if the enhancement fails to load.
      });
    }, { rootMargin: "0px 0px 160px 0px" });

    const firstSection = story.querySelector("[data-library-reveal]");
    if (firstSection) trigger.observe(firstSection);

    return () => {
      disposed = true;
      trigger.disconnect();
      cleanUp?.();
    };
  }, []);

  return null;
}
