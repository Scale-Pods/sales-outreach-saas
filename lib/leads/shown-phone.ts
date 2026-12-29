/**
 * A saved phone value as something to show or keep. Some lead rows hold text with no digits in it,
 * such as "[]" from an export that wrote an empty list, and that is not a phone number.
 */
export function shownPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return /\d/.test(text) ? text : null;
}
