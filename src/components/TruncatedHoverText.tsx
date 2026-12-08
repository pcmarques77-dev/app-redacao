"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

type Coords = {
  top: number;
  left: number;
  width: number;
  placeAbove: boolean;
};

function isTruncated(el: HTMLElement): boolean {
  return (
    el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1
  );
}

export function TruncatedHoverText({
  text,
  className,
  children,
}: {
  text: string;
  className?: string;
  children?: ReactNode;
}) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<Coords | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setCoords(null);
  }, []);

  const openIfTruncated = useCallback(() => {
    const el = triggerRef.current;
    if (!el || !text.trim()) return;
    if (!isTruncated(el)) return;

    const r = el.getBoundingClientRect();
    const width = Math.min(
      360,
      Math.max(r.width, Math.min(280, window.innerWidth - 16))
    );
    const left = Math.min(
      Math.max(8, r.left),
      Math.max(8, window.innerWidth - width - 8)
    );
    const spaceBelow = window.innerHeight - r.bottom;
    const placeAbove = spaceBelow < 88 && r.top > spaceBelow;

    setCoords({
      top: placeAbove ? r.top - 8 : r.bottom + 6,
      left,
      width,
      placeAbove,
    });
    setOpen(true);
  }, [text]);

  useEffect(() => {
    if (!open) return;
    const onViewportChange = () => close();
    window.addEventListener("scroll", onViewportChange, true);
    window.addEventListener("resize", onViewportChange);
    return () => {
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("resize", onViewportChange);
    };
  }, [open, close]);

  return (
    <>
      <span
        ref={triggerRef}
        className={className}
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={openIfTruncated}
        onMouseLeave={close}
      >
        {children ?? text}
      </span>
      {open && coords
        ? createPortal(
            <span
              id={tooltipId}
              role="tooltip"
              className={`pointer-events-none fixed z-[80] whitespace-pre-wrap break-words rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-left text-[11px] font-medium leading-snug text-white shadow-lg ${
                coords.placeAbove ? "-translate-y-full" : ""
              }`}
              style={{
                top: coords.top,
                left: coords.left,
                width: coords.width,
              }}
            >
              {text}
            </span>,
            document.body
          )
        : null}
    </>
  );
}
