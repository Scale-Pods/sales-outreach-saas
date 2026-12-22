// Builds the calling-setup guides (public/guides/*.pdf) from content.mjs using headless Edge or Chrome.
// Run from the project root:  node scripts/guides/build.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { GUIDES, PLAN_TABLE } from "./content.mjs";

const BROWSERS = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"];
const browser = BROWSERS.find(existsSync);
if (!browser) throw new Error("Install Edge or Chrome to build the guides.");

const rates = JSON.parse(readFileSync("lib/voice/maqsam/default-rates.json", "utf8"));
const rate = (p) => rates.find((r) => r.prefix === p && r.type === "Outbound");
const SHOW = [["971", "United Arab Emirates"], ["966", "Saudi Arabia"], ["965", "Kuwait"], ["974", "Qatar"], ["973", "Bahrain"], ["968", "Oman"], ["91", "India"], ["44", "United Kingdom"]];

const esc = (s) => String(s);
const li = (a) => a.map((x) => `<li>${x}</li>`).join("");
const table = (head, rows) => `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

function html(g) {
  const ratesBlock = g.rates
    ? `<h2>Maqsam calling rates (examples)</h2>
       <p>Maqsam charges per minute, by the country and dial code you call. The full table (${rates.length} rows, searchable) is in the Maqsam step of the ScalePods guide and under Costs. A few examples from the current sheet:</p>
       ${table(["Country", "Dial code", "Rate per minute (USD)", "Total with $0.02 connection fee"], SHOW.map(([p, n]) => [n, "+" + p, rate(p) ? "$" + rate(p).rate.toFixed(4) : "see app", rate(p) ? "$" + (rate(p).rate + 0.02).toFixed(4) : "see app"]))}
       <p class="note">The rate sheet does not state its currency; ScalePods shows it in US dollars unless the app says otherwise. The last column adds the $0.02 per minute that Maqsam charges for connecting your number to the voice agent. Some prefixes inside a country are cheaper (India mobile prefixes, for example). The sheet covers outgoing calls. Your Maqsam contract and invoice are the final word.</p>`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${g.name} guide</title><style>
  @page { size: A4; margin: 18mm 16mm; }
  * { box-sizing: border-box; }
  body { font: 10.5pt/1.55 "Segoe UI", Arial, sans-serif; color: #1b1f2a; margin: 0; }
  .brand { font-size: 9pt; letter-spacing: .04em; color: #6b7280; text-transform: uppercase; }
  h1 { font-size: 24pt; margin: 4px 0 2px; letter-spacing: -0.02em; }
  .tag { font-size: 12pt; color: #4b5563; margin: 0 0 12px; }
  .pill { display: inline-block; background: #eaf2ff; color: #1d4ed8; border-radius: 99px; padding: 3px 11px; font-size: 9.5pt; font-weight: 600; }
  h2 { font-size: 13pt; margin: 20px 0 6px; padding-bottom: 4px; border-bottom: 1px solid #e5e7eb; break-after: avoid; }
  p { margin: 6px 0; } ul, ol { margin: 6px 0; padding-left: 20px; } li { margin: 3px 0; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0; font-size: 9.5pt; break-inside: avoid; }
  th, td { border: 1px solid #e5e7eb; padding: 5px 8px; text-align: left; vertical-align: top; }
  th { background: #f3f4f6; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .box { border-radius: 10px; padding: 10px 14px; break-inside: avoid; }
  .good { background: #ecfdf5; border: 1px solid #a7f3d0; } .bad { background: #fff7ed; border: 1px solid #fed7aa; }
  .box h3 { margin: 0 0 4px; font-size: 11pt; }
  .note { font-size: 9pt; color: #6b7280; }
  .faq b { display: block; margin-top: 7px; }
  footer { margin-top: 22px; padding-top: 8px; border-top: 1px solid #e5e7eb; font-size: 8.5pt; color: #6b7280; }
  </style></head><body>
  <div class="brand">ScalePods · Voice calling guide</div>
  <h1>${g.name}</h1>
  <p class="tag">${g.tagline}</p>
  <span class="pill">Recommended for: ${g.recommended}</span>
  <p class="note" style="margin-top:8px">You choose your setup. This is the one we recommend for those countries, and any country can use any setup.</p>

  <h2>What it is</h2>${g.what.map((p) => `<p>${p}</p>`).join("")}
  <h2>How you set it up</h2><ol>${li(g.steps)}</ol>
  <p class="note">At every step ScalePods has an <b>Ask ScalePods for help</b> button that opens a support ticket with the step filled in. Never put an API key or password in a ticket.</p>

${g.charges ? `<h2>Maqsam charges you should know before you choose</h2>${table(["Charge", "Amount", "Notes"], [
    ["Phone number", "$50 per month for each number", "Each number you ask for. Different numbers for different needs (for example one per team or property type) cost $50 each."],
    ["Monthly commitment", "$300 per month", "Maqsam asks for $300 each month. If less than $300 is used in the month, the unused money is lost and does not move to next month. If you load more than $300, the amount above $300 carries forward to the next month."],
    ["Billing model", "Pay in advance, one account", "Maqsam is a prepaid monthly account, while Vapi is pay as you go: the more calls your agent makes, the more you pay Vapi, and it is billed by Vapi, not by Maqsam. Move both accounts to your own name before adding leads, because until then calls run through the ScalePods accounts."],
    ["Connecting the number to the voice agent", "$0.02 per minute", "Added to the call rate for every minute. Taken by Maqsam, not by ScalePods."],
    ["Calls", "Per minute, by country", "See the rate table below. The full rate list is also in the app as a PDF."],
  ])}<p class="note">Maqsam sets and can change these terms; your Maqsam agreement is the final word. Vapi is separate: it is pay as you go, so the more calls your agent makes, the more you pay Vapi. Maqsam is billed by Maqsam, ScalePods does not add to it.</p><p class="note">By sending the number request in ScalePods you confirm you have read these charges.</p>` : ""}
  <h2>Who you pay for what</h2>${table(["Who", "What"], g.pays)}
  <p class="note">Provider prices change and are set by the providers, not by ScalePods. Check the provider's own pricing page for today's rate.</p>

  <h2>Is it worth it for you?</h2>
  <div class="cols">
    <div class="box good"><h3>A good fit if</h3><ul>${li(g.worth)}</ul></div>
    <div class="box bad"><h3>Think twice if</h3><ul>${li(g.notWorth)}</ul></div>
  </div>

  ${ratesBlock}
  <h2>Plans and limits (the same on every setup)</h2>${table(PLAN_TABLE.head, PLAN_TABLE.rows)}
  <p>${g.limits}</p>

  <h2>Common questions</h2><div class="faq">${g.faq.map(([q, a]) => `<b>${q}</b><span>${a}</span>`).join("")}</div>
  <footer>ScalePods · This guide describes the setup at the time it was written (December 2026). Features and provider policies can change; the ScalePods app and Help Center are always current.</footer>
  </body></html>`;
}

mkdirSync("public/guides", { recursive: true });
const work = join(tmpdir(), "sp-guides");
mkdirSync(work, { recursive: true });
for (const g of GUIDES) {
  const src = join(work, g.file.replace(".pdf", ".html"));
  writeFileSync(src, html(g));
  const out = resolve("public/guides", g.file);
  execFileSync(browser, ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--user-data-dir=${join(work, "profile-" + g.file)}`, `--print-to-pdf=${out}`, pathToFileURL(src).href], { stdio: "ignore", timeout: 60000 });
  // the browser can exit before the file is fully written: wait until it exists and stops growing
  let last = -1;
  for (let i = 0; i < 40; i++) {
    const size = existsSync(out) ? statSync(out).size : 0;
    if (size > 0 && size === last) break;
    last = size;
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log("built", g.file, last, "bytes");
}
try { rmSync(work, { recursive: true, force: true }); } catch { /* the browser may still hold its profile folder; the OS temp cleanup removes it */ }
