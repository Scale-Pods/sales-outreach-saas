/** Secret that signs the app's session and emailed-link tokens. */
const JWT_SECRET = process.env.JWT_SECRET || 'your-fallback-secret-change-this';
export const authSecret = new TextEncoder().encode(JWT_SECRET);
