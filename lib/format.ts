const BYTE_UNITS = ["byte", "kilobyte", "megabyte", "gigabyte"];

/** Decimal units, for example "2.1 MB". */
export function formatBytes(value: number): string {
  let amount = value;
  let index = 0;
  // The rounded amount decides, so that 999,999 bytes are 1 MB and not 1,000 kB.
  while (index < BYTE_UNITS.length - 1 && Math.round(amount * 10) / 10 >= 1000) {
    amount /= 1000;
    index += 1;
  }
  return new Intl.NumberFormat("en", {
    style: "unit",
    unit: BYTE_UNITS[index],
    unitDisplay: index === 0 ? "long" : "short",
    maximumFractionDigits: 1,
  }).format(amount);
}

/** Uses the language and the time zone of the browser by default. */
export function formatDateTime(value: string, locale?: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone,
  }).format(new Date(value));
}
