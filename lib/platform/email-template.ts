import { COMPANY } from "../legal/company";

/**
 * Layout for account e-mails. Mail clients ignore most modern CSS, so this is tables and inline styles.
 * The link lives only on the button; the address is deliberately not printed in the body.
 */
export type ActionEmail = {
    heading: string;
    intro: string;
    button: string;
    url: string;
    note: string;
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function renderActionEmail(m: ActionEmail & { to: string; siteUrl: string }): string {
    const site = m.siteUrl.replace(/\/+$/, "");
    const link = `color:#6B7280;text-decoration:underline`;
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${esc(m.heading)}</title>
</head>
<body style="margin:0;padding:0;background:#F3F4F6">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(m.intro)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F3F4F6" style="background:#F3F4F6">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;font-family:${FONT}">
<tr><td bgcolor="#0B0F19" style="background:#0B0F19;padding:22px 32px;border-radius:12px 12px 0 0">
<img src="${esc(site)}/scalepods-logo-trimmed.png" width="150" height="25" alt="ScalePods" style="display:block;border:0;color:#FFFFFF;font-size:20px;font-weight:700">
</td></tr>
<tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;padding:36px 32px 32px;border:1px solid #E5E7EB;border-top:0;border-radius:0 0 12px 12px">
<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;font-weight:600;color:#111827">${esc(m.heading)}</h1>
<p style="margin:0 0 28px;font-size:15px;line-height:1.65;color:#374151">${esc(m.intro)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0">
<tr><td bgcolor="#1D5BD6" style="background:#1D5BD6;border-radius:8px">
<a href="${esc(m.url)}" target="_blank" style="display:inline-block;padding:13px 28px;font-size:15px;font-weight:600;line-height:1.2;color:#FFFFFF;text-decoration:none">${esc(m.button)}</a>
</td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-top:28px"><div style="border-top:1px solid #E5E7EB;font-size:0;line-height:0">&nbsp;</div></td></tr>
</table>
<p style="margin:16px 0 0;font-size:13px;line-height:1.6;color:#6B7280">${esc(m.note)}</p>
</td></tr>
<tr><td align="center" style="padding:24px 24px 0;font-size:12px;line-height:1.7;color:#6B7280">
This email was sent to ${esc(m.to)} about your ${esc(COMPANY.product)} account.<br>
Need help? <a href="mailto:${esc(COMPANY.email)}" style="${link}">${esc(COMPANY.email)}</a>
&nbsp;&middot;&nbsp; <a href="${esc(site)}/privacy" style="${link}">Privacy policy</a><br>
${esc(COMPANY.legalName)}, ${esc(COMPANY.address)}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
