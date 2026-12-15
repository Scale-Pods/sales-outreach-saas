/**
 * Who receives ScalePods' internal e-mails. Fixed in code on purpose (not environment variables), so a stale
 * Vercel setting can never send tickets or errors to another address. Change them here.
 */
export const VOICE_ERROR_EMAILS = ["abeer@scalepods.co", "info@scalepods.co"];
export const EMAIL_ERROR_EMAILS = ["naveen@scalepods.co", "info@scalepods.co"];
export const SUPPORT_TICKET_EMAILS = ["automation@scalepods.co", "abeer@scalepods.co", "naveen@scalepods.co"];
