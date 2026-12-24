"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "./controls";

interface FactsProps {
  items: ReadonlyArray<{ term: string; value: ReactNode }>;
  /** Short values next to each other. */
  tiles?: boolean;
}

export function Facts({ items, tiles }: FactsProps) {
  return (
    <dl className={tiles ? "facts tiles" : "facts"}>
      {items.map(({ term, value }) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

function CopyButton({ value, name }: { value: string; name: string }) {
  const [result, setResult] = useState("");
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(""), 1400);
    return () => clearTimeout(timer);
  }, [result]);
  return (
    <>
      <Button
        kind="minor"
        aria-label={`Copy ${name}`}
        onClick={() => void navigator.clipboard.writeText(value).then(() => setResult("Copied"), () => setResult("Not copied"))}
      >
        {result || "Copy"}
      </Button>
      <span className="visually-hidden" role="status">{result}</span>
    </>
  );
}

export function Copyable({ value, name }: { value: string; name: string }) {
  return <div className="copyable"><code>{value}</code><CopyButton value={value} name={name} /></div>;
}

export function Command({ children }: { children: string }) {
  return <div className="command"><code>{children}</code><CopyButton value={children} name="the command" /></div>;
}

export function Details({ heading, children }: { heading: string; children: ReactNode }) {
  return <details className="details"><summary>{heading}</summary><div>{children}</div></details>;
}
