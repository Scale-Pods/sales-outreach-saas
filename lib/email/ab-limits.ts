/** Shared by the server's winner picker and the editor's explanation of it. */

/** Every version must have gone to this many leads before any is picked. */
export const AB_MIN_SENDS = 100;
/** The leader needs at least this many replies, and a quarter more (relative) than the next best. */
export const AB_MIN_REPLIES = 5;
export const AB_MIN_LEAD = 1.25;
