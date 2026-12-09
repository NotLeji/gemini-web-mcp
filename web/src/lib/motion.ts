import { useEffect, type RefObject } from "react";
import { gsap } from "gsap";

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return true;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function usePageEntrance(containerRef: RefObject<HTMLElement | null>, depKey: string): void {
  useEffect(() => {
    const root = containerRef.current;
    if (!root || prefersReducedMotion()) return;

    const ctx = gsap.context(() => {
      const targets = root.querySelectorAll<HTMLElement>("[data-stagger]");
      if (targets.length === 0) return;
      gsap.fromTo(
        targets,
        { y: 10, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.28,
          stagger: 0.04,
          ease: "expo.out",
          clearProps: "transform,opacity",
        },
      );
    }, root);

    return () => {
      ctx.revert();
    };
  }, [containerRef, depKey]);
}
