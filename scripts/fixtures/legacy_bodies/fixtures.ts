export interface LegacyBodyFixture {
  name: string;
  html: string;
  /**
   * True when the original HTML format is expected to be byte-identical after HTML -> Visual -> HTML.
   * False for shorthand variants like `<br>` -> `<br />` or plain-text bodies without `<p>` tags.
   */
  expectByteIdentical: boolean;
}

export const LEGACY_BODY_FIXTURES: LegacyBodyFixture[] = [
  {
    name: 'styled_anchor',
    html: '<p>Click <a href="https://acme.io" style="color:#2563eb;font-weight:bold" target="_blank">Book CTA</a>.</p>',
    expectByteIdentical: true,
  },
  {
    name: 'img_width_and_style',
    html: '<p>Look:</p>\n<p><img src="https://cdn.acme.io/img.png" alt="Demo" width="320" style="border-radius:8px;max-width:100%" /></p>',
    expectByteIdentical: true,
  },
  {
    name: 'table_layout',
    html: '<table width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:12px">Hi {{first_name}}</td></tr></table>',
    expectByteIdentical: true,
  },
  {
    name: 'p_with_inline_style',
    html: '<p style="font-size:14px;color:#222">Hello {{first_name}},</p>\n<p style="margin-top:12px">Quick check-in.</p>',
    expectByteIdentical: true,
  },
  {
    name: 'br_variants_normalized',
    html: '<p>Line 1<br>Line 2<br/>Line 3<br />Line 4</p>',
    expectByteIdentical: false, // `<br>` and `<br/>` normalize cleanly to `<br />`
  },
  {
    name: 'ul_list_outside_p',
    html: '<p>Highlights:</p>\n<ul><li>Fast setup</li><li>RFC 8058 compliance</li></ul>',
    expectByteIdentical: true,
  },
  {
    name: 'strong_and_em',
    html: '<p>We help <strong>B2B teams</strong> close <em>2x faster</em>.</p>',
    expectByteIdentical: true,
  },
  {
    name: 'span_inline_style',
    html: '<p>Save <span style="color:emerald;font-weight:600">40% time</span> today.</p>',
    expectByteIdentical: true,
  },
  {
    name: 'outlook_mso_op',
    html: '<p class="MsoNormal">Hello {{first_name}}<o:p></o:p></p>',
    expectByteIdentical: true,
  },
  {
    name: 'html_entities_and_lt',
    html: '<p>AT&amp;T&nbsp;&amp;&nbsp;Co — 5 &lt; 10 &amp; &quot;quoted&quot;</p>',
    expectByteIdentical: false, // `&nbsp;` normalizes to space; `&amp;` & `&lt;` & `&quot;` remain entity-escaped
  },
  {
    name: 'unicode_and_emoji',
    html: '<p>Hey {{first_name}} 🚀 — café résumé</p>',
    expectByteIdentical: true,
  },
  {
    name: 'adjacent_spintax_vars_and_link',
    html: '<p>{Hi|Hello}<strong>{{first_name}}</strong>, check <a href="https://acme.io">this</a>.</p>',
    expectByteIdentical: true,
  },
  {
    name: 'task2_unsubscribe_anchor',
    html: '<p>Reach out anytime.</p>\n<p><a href="{{unsubscribe_url}}">Opt out here</a></p>',
    expectByteIdentical: true,
  },
  {
    name: 'legacy_mailto_and_tel',
    html: '<p>Reply or <a href="mailto:sales@acme.io">email us</a> or <a href="tel:+1 (555) 123-4567">call</a>.</p>',
    expectByteIdentical: true,
  },
  // Real redacted DB campaign_steps structures captured during read-only audit
  {
    name: 'db_real_random_spintax_step1',
    html: '<p>{{RANDOM | Hi | Hello}} {{first_name}},</p>\n<p>I noticed your work at {{company}} and wanted to reach out regarding your sales infrastructure.</p>\n<p>Best,<br/>{{sender_name}}</p>',
    expectByteIdentical: false, // `<br/>` normalizes cleanly to `<br />`
  },
  {
    name: 'db_real_compact_p_link',
    html: '<p>{Hi|Hey} {{first_name}},</p><p>Link <a href="https://scalepods.tech">ScalePods</a>.</p><p>{{signature}}</p>',
    expectByteIdentical: false, // `</p><p>` normalizes cleanly to `</p>\n<p>`
  },
  {
    name: 'db_real_plaintext_step',
    html: 'Hi {{First_Name}},\n\nExpanding output across departments takes coordination.\n\nBest,\n\n{{Your_Signature}}',
    expectByteIdentical: false, // Double-newline plaintext wraps cleanly in `<p>...</p>`
  },
];
