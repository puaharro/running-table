"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import Link from "next/link";
import { englishDate, language } from "@/lib/english-races";
import { Icon } from "./ui";
import { HomePhoto, runnerAccountPhotos } from "./home-photo";
import { useClock } from "@/lib/use-clock";
import { displayDate, hongKongToday } from "@/lib/races";

export type FocusSlide = {
  id: string;
  title: string;
  description: string;
  href: string;
  action: string;
  graphic: string;
  location: string;
  tone: "green" | "blue" | "sand";
  validUntil?: string;
  date?: string;
} & ({ kind: "editorial"; category: string } | { kind: "sponsored"; sponsorName: string });

function slideStep(track: HTMLDivElement) {
  const [first, second] = track.children;
  return second
    ? second.getBoundingClientRect().left - first.getBoundingClientRect().left
    : track.clientWidth;
}

export function HomeFocusBanner({
  slides,
  initialNow,
  english = false,
}: {
  slides: FocusSlide[];
  initialNow: string;
  english?: boolean;
}) {
  const t = language(english);
  const now = useClock(initialNow);
  const today = hongKongToday(new Date(now));
  const available = slides.filter((slide) => !slide.validUntil || slide.validUntil >= today);
  const [activeId, setActiveId] = useState(slides[0]?.id);
  const [settledId, setSettledId] = useState<string | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const measuredStep = useRef(0);
  const currentSlide = useRef(0);
  const targetSlide = useRef<number | null>(null);
  const mouseDrag = useRef<{ id: number; x: number; left: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const active = Math.max(
    0,
    available.findIndex((slide) => slide.id === activeId),
  );
  const availabilityKey = available.map((slide) => slide.id).join(":");
  const firstId = available[0]?.id;
  const settle = useCallback((node: HTMLDivElement, index: number) => {
    if (mouseDrag.current?.moved) return;
    const id = node.children[index]?.getAttribute("data-slide-id");
    if (!id) return;
    targetSlide.current = null;
    if (index === currentSlide.current) return;
    if (node.children[currentSlide.current]?.contains(document.activeElement)) {
      node.focus({ preventScroll: true });
    }
    currentSlide.current = index;
    setActiveId(id);
    setSettledId(id);
  }, []);

  useEffect(() => {
    setActiveId(firstId);
    setSettledId(null);
    currentSlide.current = 0;
    targetSlide.current = null;
    if (!track.current) return;
    const node = track.current;
    measuredStep.current = slideStep(node);
    node.scrollTo({ left: 0, behavior: "instant" });

    function handleSnapChange(event: Event) {
      const { snapTargetInline } = event as Event & { snapTargetInline: Element | null };
      if (!snapTargetInline) return;
      const index = Array.from(node.children).indexOf(snapTargetInline);
      if (Math.abs(node.scrollLeft - index * measuredStep.current) < 1) settle(node, index);
    }

    function handleScrollEnd() {
      const step = measuredStep.current;
      if (!step) return;
      const index = Math.round(node.scrollLeft / step);
      if (Math.abs(node.scrollLeft - index * step) < 1) settle(node, index);
    }

    let timer: number | undefined;
    function handleScroll() {
      window.clearTimeout(timer);
      timer = window.setTimeout(handleScrollEnd, 140);
    }

    const supportsSnapEvents = "onscrollsnapchange" in node;
    const supportsScrollEnd = Reflect.has(node, "onscrollend");
    if (supportsSnapEvents) {
      node.addEventListener("scrollsnapchange", handleSnapChange);
    }
    if (supportsScrollEnd) {
      node.addEventListener("scrollend", handleScrollEnd);
    } else if (!supportsSnapEvents) {
      node.addEventListener("scroll", handleScroll, { passive: true });
    }

    const observer = new ResizeObserver(() => {
      const step = slideStep(node);
      if (!step || Math.abs(step - measuredStep.current) < 0.5) return;
      measuredStep.current = step;
      const index = targetSlide.current ?? currentSlide.current;
      node.scrollTo({ left: index * step, behavior: "instant" });
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      node.removeEventListener("scrollsnapchange", handleSnapChange);
      node.removeEventListener("scrollend", handleScrollEnd);
      node.removeEventListener("scroll", handleScroll);
      window.clearTimeout(timer);
      mouseDrag.current = null;
      delete node.dataset.dragging;
    };
  }, [availabilityKey, firstId, settle]);
  if (!available.length) return null;

  function show(index: number) {
    const node = track.current;
    if (!node || !available[index]) return;
    const left = index * measuredStep.current;
    const alreadyAligned = Math.abs(node.scrollLeft - left) < 1;
    if (alreadyAligned) {
      settle(node, index);
      return;
    }
    targetSlide.current = index;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.scrollTo({
      left,
      behavior: reducedMotion ? "instant" : "smooth",
    });
    if (reducedMotion && Math.abs(node.scrollLeft - left) < 1) settle(node, index);
  }

  function moveBanner(event: PointerEvent<HTMLDivElement>) {
    const drag = mouseDrag.current;
    if (drag?.id !== event.pointerId) return;
    const offset = event.clientX - drag.x;
    if (!drag.moved && Math.abs(offset) < 6) return;

    const node = event.currentTarget;
    if (!drag.moved) {
      drag.moved = true;
      suppressClick.current = true;
      node.setPointerCapture(event.pointerId);
      node.dataset.dragging = "true";
    }
    node.scrollTo({ left: drag.left - offset, behavior: "instant" });
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = mouseDrag.current;
    if (drag?.id !== event.pointerId) return;
    mouseDrag.current = null;
    if (!drag.moved) return;

    const node = event.currentTarget;
    const step = measuredStep.current;
    const offset = drag.x - event.clientX;
    const start = Math.round(drag.left / step);
    const advance =
      event.type === "pointerup" && Math.abs(offset) >= Math.min(60, step * 0.2)
        ? Math.sign(offset)
        : 0;
    delete node.dataset.dragging;
    show(Math.max(0, Math.min(available.length - 1, start + advance)));
  }

  return (
    <section
      className="shell home-focus-banner"
      aria-label={t("焦點賽事及資訊", "Featured races and guides")}
      aria-roledescription={t("輪播", "carousel")}
      data-multiple={available.length > 1}
    >
      <div
        className="focus-banner-track"
        id="home-focus-track"
        ref={track}
        tabIndex={0}
        role="group"
        aria-label={t("投影片", "slide")}
        onPointerDown={(event) => {
          targetSlide.current = null;
          suppressClick.current = false;
          if (available.length < 2 || event.pointerType !== "mouse" || event.button !== 0) return;
          mouseDrag.current = {
            id: event.pointerId,
            x: event.clientX,
            left: event.currentTarget.scrollLeft,
            moved: false,
          };
        }}
        onPointerMove={moveBanner}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
        onPointerLeave={() => {
          if (!mouseDrag.current?.moved) mouseDrag.current = null;
        }}
        onDragStart={(event) => {
          if (available.length > 1) event.preventDefault();
        }}
        onClickCapture={(event) => {
          if (!suppressClick.current || event.detail === 0) return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onWheel={() => {
          targetSlide.current = null;
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          const destinations: Record<string, number> = {
            ArrowLeft: Math.max(0, (targetSlide.current ?? active) - 1),
            ArrowRight: Math.min(available.length - 1, (targetSlide.current ?? active) + 1),
            Home: 0,
            End: available.length - 1,
          };
          if (event.key in destinations) {
            event.preventDefault();
            show(destinations[event.key]);
          }
        }}
      >
        {available.map((slide, index) => {
          const photo = runnerAccountPhotos[slide.id];
          return (
            <article
              key={slide.id}
              className={`focus-banner-slide focus-banner-slide--${slide.tone}`}
              role="group"
              aria-roledescription={t("投影片", "slide")}
              aria-label={`${index + 1}／${available.length}：${slide.title}`}
              data-slide-id={slide.id}
              data-settled={settledId === slide.id}
              data-photo={photo ? "" : undefined}
              inert={index !== active}
            >
              {photo && (
                <figure className="focus-banner-photo">
                  <HomePhoto
                    file={photo.file}
                    alt=""
                    width={960}
                    height={photo.height}
                    intermediateWidth={photo.intermediateWidth}
                    mobileAvif={photo.ratingsMobileAvif}
                    fetchPriority={index === 0 ? "high" : "low"}
                    sizes="(max-width: 767px) calc(100vw - 32px), (max-width: 1280px) 52vw, 645px"
                  />
                  <figcaption>{english ? photo.englishAlt : photo.alt}</figcaption>
                </figure>
              )}
              <div className="focus-banner-copy">
                <span className="focus-banner-category">
                  {slide.kind === "sponsored" ? `贊助 · ${slide.sponsorName}` : slide.category}
                </span>
                <h2>{slide.title}</h2>
                {slide.date && (
                  <time className="focus-banner-date" dateTime={slide.date}>
                    <Icon name="calendar" size={16} />
                    {english
                      ? englishDate(slide.date)
                      : displayDate(slide.date, { year: "numeric" })}
                  </time>
                )}
                <p>{slide.description}</p>
                <Link
                  href={slide.href}
                  className="focus-banner-cta"
                  draggable={false}
                  prefetch={index === active ? undefined : false}
                >
                  {slide.action}
                  <Icon name="arrow" size={20} />
                </Link>
              </div>
              {!photo && (
                <div className="focus-banner-art" aria-hidden="true">
                  <span>{slide.location}</span>
                  <strong>{slide.graphic}</strong>
                </div>
              )}
            </article>
          );
        })}
      </div>
      <div className="focus-banner-controls">
        <span className="focus-banner-counter" aria-live="polite" aria-atomic="true">
          {t("焦點", "Featured")} {active + 1}／{available.length}
        </span>
        <div
          className="focus-banner-dots"
          role="group"
          aria-label={t("選擇焦點內容", "Choose a featured item")}
          style={{ "--focus-banner-active-index": active } as CSSProperties}
        >
          {available.map((slide, index) => (
            <button
              key={slide.id}
              aria-label={t(
                `顯示第 ${index + 1} 張：${slide.title}`,
                `Show slide ${index + 1}: ${slide.title}`,
              )}
              aria-pressed={active === index}
              onClick={() => show(index)}
            >
              <span />
            </button>
          ))}
          <span className="focus-banner-active-marker" aria-hidden="true" />
        </div>
      </div>
    </section>
  );
}
