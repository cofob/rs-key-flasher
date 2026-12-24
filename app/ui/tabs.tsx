"use client";

import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";

interface TabsProps {
  label: string;
  value: string;
  items: ReadonlyArray<{ id: string; label: string }>;
  onValueChange(id: string): void;
  /** Between the tabs and the panel. */
  notices?: ReactNode;
  /** The panel of the selected tab. */
  children: ReactNode;
}

export function Tabs({ label, value, items, onValueChange, notices, children }: TabsProps) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);

  function onKeyDown(event: KeyboardEvent): void {
    const current = items.findIndex((item) => item.id === value);
    const last = items.length - 1;
    const next = {
      ArrowRight: current === last ? 0 : current + 1,
      ArrowLeft: current === 0 ? last : current - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    list.current?.querySelectorAll("button")[next].focus();
    onValueChange(items[next].id);
  }

  return (
    <>
      <div className="tabs" role="tablist" aria-label={label} ref={list}>
        {items.map((item) => {
          const selected = item.id === value;
          return (
            <button
              key={item.id}
              id={`${id}-${item.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={selected ? `${id}-panel` : undefined}
              tabIndex={selected ? 0 : -1}
              onClick={() => { if (!selected) onValueChange(item.id); }}
              onKeyDown={onKeyDown}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {notices}
      <div className="panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${value}`}>{children}</div>
    </>
  );
}
