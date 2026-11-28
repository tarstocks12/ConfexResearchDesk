import React, { useState, useRef, useEffect } from "react";

interface InfoTipProps {
  title?: string;
  text: string;
  align?: "left" | "right" | "center";
}

export const InfoTip: React.FC<InfoTipProps> = ({
  title,
  text,
  align = "left",
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [open]);

  const positionClass =
    align === "right"
      ? "right-0"
      : align === "center"
      ? "left-1/2 -translate-x-1/2"
      : "left-0";

  return (
    <div
      ref={containerRef}
      className="relative inline-flex items-center align-middle"
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        aria-label={title ? `Information about ${title}` : "More information"}
        aria-expanded={open}
        className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 hover:bg-slate-200/90 text-slate-700 hover:text-slate-950 transition-colors cursor-pointer shrink-0"
      >
        <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border-[1.5px] border-slate-700 text-[11px] font-bold leading-none font-sans">
          i
        </span>
      </button>

      {open && (
        <div
          role="tooltip"
          className={`absolute top-full mt-2 z-50 w-72 rounded-xl border border-slate-200 bg-white p-3.5 text-left shadow-lg ${positionClass}`}
        >
          {title && (
            <p className="text-[14px] font-semibold text-slate-900 mb-1">
              {title}
            </p>
          )}
          <p className="text-[14px] leading-relaxed text-slate-700">{text}</p>
        </div>
      )}
    </div>
  );
};
