"use client";

import { useId, useState, type ComponentProps, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export type ButtonKind = "primary" | "plain" | "destructive" | "minor";

interface ButtonProps extends ComponentProps<"button"> {
  kind?: ButtonKind;
  icon?: LucideIcon;
  small?: boolean;
  wide?: boolean;
  /** Ignores clicks but keeps the focus on the button. */
  loading?: boolean;
}

export function Button({ kind = "primary", icon: Icon, small, wide, loading, onClick, children, ...props }: ButtonProps) {
  const classes = kind === "minor" ? ["minor"] : ["button", kind, small && "small", wide && "wide"];
  return (
    <button
      type="button"
      {...props}
      className={classes.filter(Boolean).join(" ")}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      onClick={loading ? (event) => event.preventDefault() : onClick}
    >
      {Icon && <Icon aria-hidden />}
      {children}
    </button>
  );
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="link" href={href} target="_blank" rel="noreferrer">
      {children}
      <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M6 5h13v13" /></svg>
    </a>
  );
}

interface FieldText {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
}

interface FieldControl {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}

/** Connects a control with its label, hint, and error. */
export function Field({ label, hint, error, children }: FieldText & { children(control: FieldControl): ReactNode }) {
  const id = useId();
  const described = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ");
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": described || undefined, "aria-invalid": error ? true : undefined })}
      {error && <p className="field-error" id={`${id}-error`} role="alert">{error}</p>}
      {hint && <p className="note" id={`${id}-hint`}>{hint}</p>}
    </div>
  );
}

export function TextField({ label, hint, error, ...props }: FieldText & ComponentProps<"input">) {
  return <Field label={label} hint={hint} error={error}>{(control) => <input className="input" {...props} {...control} />}</Field>;
}

export function TextArea({ label, hint, error, ...props }: FieldText & ComponentProps<"textarea">) {
  return <Field label={label} hint={hint} error={error}>{(control) => <textarea className="input" {...props} {...control} />}</Field>;
}

export interface Option {
  value: string;
  label: string;
}

interface SelectProps extends FieldText {
  value: string;
  options: readonly Option[];
  disabled?: boolean;
  onValueChange(value: string): void;
}

export function Select({ label, hint, error, value, options, disabled, onValueChange }: SelectProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(control) => (
        <div className="select">
          <select {...control} className="input" value={value} disabled={disabled} onChange={(event) => onValueChange(event.target.value)}>
            {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </div>
      )}
    </Field>
  );
}

interface NumberFieldProps extends FieldText {
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onValueChange(value: number): void;
}

/** Keeps the typed text until the user leaves the field. Then the number goes into the permitted range. */
export function NumberField({ label, hint, error, value, min, max, disabled, onValueChange }: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Field label={label} hint={hint} error={error}>
      {(control) => (
        <input
          {...control}
          className="input"
          type="number"
          min={min}
          max={max}
          disabled={disabled}
          value={draft ?? String(value)}
          onChange={(event) => {
            setDraft(event.target.value);
            if (event.target.value !== "") onValueChange(Number(event.target.value));
          }}
          onBlur={() => {
            setDraft(null);
            const settled = Math.min(max, Math.max(min, Math.round(value)));
            if (settled !== value) onValueChange(settled);
          }}
        />
      )}
    </Field>
  );
}

interface CheckboxProps {
  label: string;
  description?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange(checked: boolean): void;
}

export function Checkbox({ label, description, checked, disabled, onCheckedChange }: CheckboxProps) {
  const id = useId();
  return (
    <div className="tick">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? `${id}-description` : undefined}
        onChange={(event) => onCheckedChange(event.target.checked)}
      />
      <div>
        <label htmlFor={id}>{label}</label>
        {description && <small id={`${id}-description`}>{description}</small>}
      </div>
    </div>
  );
}

interface ChoiceProps {
  /** For screen readers. */
  label: string;
  value: string;
  options: readonly Option[];
  disabled?: boolean;
  wide?: boolean;
  onValueChange(value: string): void;
}

export function Choice({ label, value, options, disabled, wide, onValueChange }: ChoiceProps) {
  const name = useId();
  return (
    <fieldset className={wide ? "formats wide" : "formats"} disabled={disabled} aria-label={label}>
      {options.map((option) => (
        <label key={option.value}>
          <input type="radio" name={name} value={option.value} checked={option.value === value} onChange={() => onValueChange(option.value)} />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
