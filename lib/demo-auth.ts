/** Secret that signs the app's session and emailed-link tokens. Never falls back to a fixed string in production. */
export { getJwtSecretKey as getAuthSecret } from '@/lib/auth/jwt-secret';
