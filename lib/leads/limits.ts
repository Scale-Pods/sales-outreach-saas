/**
 * How big an upload may be. Generous for a real customer list, small enough that a huge file, a
 * crafted one, or one with pages of text in every cell can't stall the page or fill the database.
 */
export type TableLimits = { rows: number; columns: number };
/** what any lead file may hold (the email importer too) */
export const IMPORT_LIMITS: TableLimits = { rows: 50_000, columns: 200 };
/** one WhatsApp upload */
export const WHATSAPP_IMPORT_LIMITS: TableLimits = { rows: 10_000, columns: 100 };
/** a cell keeps this many characters: enough for any note, not for a book */
export const MAX_CELL_CHARS = 2_000;
/** a value kept in a custom field */
export const MAX_CUSTOM_CHARS = 500;
/** names, company, city… */
export const MAX_FIELD_CHARS = 200;
/** a web address */
export const MAX_URL_CHARS = 500;
export const MAX_CUSTOM_FIELDS = 10;
export const MAX_PHONES = 3;
export const MAX_PASTE_CHARS = 2_000_000;

const n = (x: number) => x.toLocaleString("en-US");
export const tooManyRows = (limit: number) => `This list has more than ${n(limit)} rows. Split it into smaller files and upload them one after another.`;
export const tooManyColumns = (limit: number) => `This list has more than ${n(limit)} columns. Remove the ones you don't need and try again.`;
export const cutCell = (v: string) => (v.length > MAX_CELL_CHARS ? v.slice(0, MAX_CELL_CHARS) : v);
