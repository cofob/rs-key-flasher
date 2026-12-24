import type { ReactNode } from "react";

interface StepProps {
  /** Omit it when the section is not a step of its own. */
  number?: number;
  title: string;
  illustration?: ReactNode;
  children: ReactNode;
}

export function StepNumber({ value }: { value: number }) {
  return <span className="number">{String(value).padStart(2, "0")}</span>;
}

export function Step({ number, title, illustration, children }: StepProps) {
  return (
    <section>
      <div className="stack">
        {illustration}
        <h2 className="heading">{number !== undefined && <StepNumber value={number} />}{title}</h2>
        {children}
      </div>
    </section>
  );
}
