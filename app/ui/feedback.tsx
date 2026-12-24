import type { ReactNode } from "react";

interface NoticeProps {
  tone: "info" | "success" | "warning" | "danger";
  title?: string;
  className?: string;
  children?: ReactNode;
}

export function Notice({ tone, title, className = "", children }: NoticeProps) {
  return (
    <div className={`notice ${tone} ${className}`.trim()} role={tone === "danger" ? "alert" : "status"}>
      {title && <strong>{title}</strong>}
      {children}
    </div>
  );
}

/** Without a value the length of the operation is unknown. */
export function Progress({ label, value }: { label: string; value?: number }) {
  return (
    <div className="progress">
      <span role="status">{label}</span>
      {value !== undefined && <span aria-hidden="true">{Math.round(value)}%</span>}
      <progress aria-label={label} max={100} value={value} />
    </div>
  );
}
