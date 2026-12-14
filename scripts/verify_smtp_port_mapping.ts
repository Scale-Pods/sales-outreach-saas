import assert from 'node:assert/strict';
import {
  EMAIL_PROVIDER_PRESETS,
  formatTransportError,
  resolveImapTransportSecurity,
  resolveSmtpTransportSecurity,
} from '../lib/email/provider-presets';

// 1. Port 465 vs 587 SMTP security mapping
const smtp465 = resolveSmtpTransportSecurity(465);
assert.equal(smtp465.secure, true);
assert.equal(smtp465.requireTLS, false);
assert.equal(smtp465.modeLabel, 'SSL/TLS (Port 465)');

const smtp587 = resolveSmtpTransportSecurity(587);
assert.equal(smtp587.secure, false);
assert.equal(smtp587.requireTLS, true);
assert.equal(smtp587.modeLabel, 'STARTTLS (Port 587)');

// 2. Port 993 vs 143 IMAP security mapping
const imap993 = resolveImapTransportSecurity(993);
assert.equal(imap993.secure, true);
assert.equal(imap993.modeLabel, 'SSL/TLS (Port 993)');

const imap143 = resolveImapTransportSecurity(143);
assert.equal(imap143.secure, false);
assert.equal(imap143.modeLabel, 'STARTTLS (Port 143)');

// 3. Timeout error formatting distinguishes SMTP vs IMAP and suggests 587 on 465 timeout
const smtpTimeout = formatTransportError('SMTP', 'smtp.ethereal.email', 465, {
  code: 'ETIMEDOUT',
  message: 'Connection timeout',
});
assert.ok(
  smtpTimeout.includes('smtp.ethereal.email:465') && smtpTimeout.includes('587 (STARTTLS)'),
  `Unexpected SMTP timeout message: ${smtpTimeout}`
);

const imapTimeout = formatTransportError('IMAP', 'imap.ethereal.email', 993, {
  code: 'ETIMEDOUT',
  message: 'Greeting never received',
});
assert.ok(
  imapTimeout.startsWith('IMAP connection timed out on imap.ethereal.email:993'),
  `Unexpected IMAP timeout message: ${imapTimeout}`
);

// 4. Ethereal preset check
const ethereal = EMAIL_PROVIDER_PRESETS.find((p) => p.id === 'ethereal');
assert.ok(ethereal, 'Ethereal Test preset must exist');
assert.equal(ethereal.smtpHost, 'smtp.ethereal.email');
assert.equal(ethereal.smtpPort, 587);
assert.equal(ethereal.imapHost, 'imap.ethereal.email');
assert.equal(ethereal.imapPort, 993);

console.log('✓ verify_smtp_port_mapping: all 4 assertions passed.');
