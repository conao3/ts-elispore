/** Structural checks for JSON payloads that this site builds and serves itself. */
const date =
  /(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|02-(?:0[1-9]|1\d|2[0-8])))/
const time = /(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?/
const utcDateTime = new RegExp(`^${date.source}T${time.source}Z$`)
const calendarDate = new RegExp(`^${date.source}$`)
const offsetDateTime = new RegExp(
  `^${date.source}T${time.source}(?:Z|[+-](?:[01]\\d|2[0-3]):[0-5]\\d)$`,
)

/** Fail with the name of the field that has the invalid value. */
export function invalid(field: string): never {
  throw new Error(`Invalid ${field}`)
}

export function parseRecord(value: unknown, field: string): Record<string, unknown> {
  return isRecord(value) ? value : invalid(field)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function parseArray<T>(
  value: unknown,
  field: string,
  parse: (item: unknown, field: string) => T,
): T[] {
  if (!Array.isArray(value)) return invalid(field)
  return value.map((item: unknown) => parse(item, field))
}

export function parseString(value: unknown, field: string): string {
  return typeof value === "string" ? value : invalid(field)
}

export function parseText(value: unknown, field: string): string {
  return typeof value === "string" && value ? value : invalid(field)
}

export function parseInteger(value: unknown, field: string): number {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : invalid(field)
}

export function parseCount(value: unknown, field: string): number {
  const count = parseInteger(value, field)
  return count >= 0 ? count : invalid(field)
}

/** A date without a time, such as `2026-10-11`. */
export function parseCalendarDate(value: unknown, field: string): string {
  return typeof value === "string" && calendarDate.test(value) ? value : invalid(field)
}

export function parseUtcDateTime(value: unknown, field: string): string {
  return typeof value === "string" && utcDateTime.test(value) ? value : invalid(field)
}

export function parseDateTime(value: unknown, field: string): string {
  return typeof value === "string" && offsetDateTime.test(value) ? value : invalid(field)
}
