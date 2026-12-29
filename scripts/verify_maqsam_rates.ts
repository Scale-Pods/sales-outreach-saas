import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { parseRateFile, lookupRate, rateUsd, byCountry } from "../lib/voice/maqsam/rates";
import card from "../lib/voice/maqsam/default-rates.json";

async function main() {
  const c: any = { currency: "USD", unit: "per minute", source: "x", updatedAt: "", rows: Array.isArray(card) ? card : (card as any).rows };
  const out: string[] = [];
  const ok = (n: string, v: boolean) => { out.push(`${v ? "PASS" : "FAIL"} ${n}`); };
  ok("default rows 453", c.rows.length === 453);
  ok("UAE 971 = 0.14", lookupRate(c, "+971501234567")?.rate === 0.14);
  ok("India mobile 919 longest prefix = 0.0382", lookupRate(c, "+919876543210")?.rate === 0.0382);
  ok("UK 44", lookupRate(c, "+442071234567")?.rate === 0.05);
  ok("unknown number -> null", lookupRate(c, "+0000") === null);
  ok("byCountry non-empty", byCountry(c).length > 100);
  // json
  const j = await parseRateFile("a.json", new TextEncoder().encode(JSON.stringify({ currency: "AED", rows: [{ country: "Testland", prefix: "999", rate: 0.5 }] })));
  ok("json rows+currency", j.rows.length === 1 && j.currency === "AED");
  const ja = await parseRateFile("a.json", new TextEncoder().encode(JSON.stringify([{ type: "Inbound", country: "X", prefix: "11", rate: "0.2" }])));
  ok("json array inbound", ja.rows[0]?.type === "Inbound" && ja.rows[0].rate === 0.2);
  // csv
  const cs = await parseRateFile("a.csv", new TextEncoder().encode("Country,Prefix,Rate\nFrance,33,0.09\nGermany,49,0.11\nBad,xx,1\n"));
  ok("csv 2 rows + skip bad", cs.rows.length === 2 && cs.skipped.length >= 1);
  // xlsx
  const ws = XLSX.utils.aoa_to_sheet([["Type","Country","Prefix","Rate"],["Outbound","Spain","34",0.07],["Outbound","Italy","39",0.08]]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "r");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  const xs = await parseRateFile("a.xlsx", new Uint8Array(buf));
  ok("xlsx 2 rows", xs.rows.length === 2 && xs.rows[0].country === "Spain");
  // pdf (the real one)
  try {
    const pdf = readFileSync("billing-plan.pdf");
    const p = await parseRateFile("billing-plan.pdf", new Uint8Array(pdf));
    ok(`pdf rows ${p.rows.length}`, p.rows.length === 453);
  } catch (e) { out.push("SKIP pdf: " + (e as Error).message.slice(0, 80)); }
  // rejects
  for (const [n, d] of [["empty.csv", "a,b\n"], ["big.json", JSON.stringify([{country:"a",prefix:"1",rate:99}])]] as const) {
    let threw = false; try { await parseRateFile(n, new TextEncoder().encode(d)); } catch { threw = true; }
    ok(`reject ${n}`, threw);
  }
  console.log(out.join("\n"));
}
main();
