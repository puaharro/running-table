"use client";

import { useEffect } from "react";

export function ScoredAccountLinks() {
  useEffect(() => {
    function revealTarget(focus = false) {
      const id = window.location.hash.slice(1);
      const target = document.getElementById(id);
      if (!target) return;
      const archive = target.closest("[data-archived-accounts]");
      if (archive) {
        for (let ancestor: HTMLElement | null = target; ancestor; ancestor = ancestor.parentElement) {
          if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
          if (ancestor === archive) break;
        }
        const section =
          target.closest<HTMLElement>("#race-confirmed-experience, #runner-copy") ?? target;
        if (focus) section.focus({ preventScroll: true });
        section.scrollIntoView({ block: "start" });
        return;
      }
      const edition = target.closest<HTMLDetailsElement>("details[data-account-edition]");
      if (!edition?.closest("#scored-runner-accounts")) return;
      edition.open = true;
      const details = target instanceof HTMLDetailsElement ? target : edition;
      details.open = true;
      const summary = details.querySelector("summary");
      if (focus) summary?.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    }

    const onHashChange = () => revealTarget(true);
    const onClick = (event: MouseEvent) => {
      if (
        !(event.target instanceof Element) ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      const link = event.target.closest<HTMLAnchorElement>("#scored-runner-accounts a[href^='#']");
      if (link?.hash === window.location.hash) revealTarget(true);
    };
    revealTarget();
    window.addEventListener("hashchange", onHashChange);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      document.removeEventListener("click", onClick);
    };
  }, []);

  return null;
}
