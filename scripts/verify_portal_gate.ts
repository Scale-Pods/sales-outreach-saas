/** Every developer portal page and data route uses the authenticator step. Voice ones are owned elsewhere. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const VOICE_ROUTES = ["voice", "maqsam-rates", "dialnexa-rates"];
const VOICE_PAGES = ["voice", "maqsam", "dialnexa"];

const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
        const file = path.join(dir, name);
        return statSync(file).isDirectory() ? walk(file) : [file];
    });
const rel = (file: string, root: string) => path.relative(root, file).split(path.sep).join("/");

const problems: string[] = [];

for (const file of walk("app/api/admin").filter((f) => f.endsWith("route.ts"))) {
    const name = rel(file, "app/api/admin");
    if (VOICE_ROUTES.includes(name.split("/")[0]) || name === "me/route.ts") continue;
    const source = readFileSync(file, "utf8");
    // each exported handler must call the check; leaving "view as" is the one exception
    for (const block of source.split(/(?=^export const (?:GET|POST|PUT|PATCH|DELETE)\b)/m).slice(1)) {
        const method = /^export const (\w+)/.exec(block)![1];
        if (name === "impersonate/route.ts" && method === "DELETE") continue;
        if (!block.includes("await requirePortalAdmin()")) problems.push(`app/api/admin/${name} ${method}`);
    }
}

for (const file of walk("app/admin").filter((f) => f.endsWith("page.tsx"))) {
    const name = rel(file, "app/admin");
    const parts = name.split("/");
    if (VOICE_PAGES.includes(parts[0]) || parts[0] === "email") continue; // email has its own layout
    const gated = parts.slice(0, -1).some((_, i) => {
        const layout = path.join("app/admin", ...parts.slice(0, i + 1), "layout.tsx");
        return existsSync(layout) && readFileSync(layout, "utf8").includes("<PortalGate");
    });
    if (!gated) problems.push(`app/admin/${name}`);
}

if (problems.length) {
    console.error("Missing the authenticator step:\n  " + problems.join("\n  "));
    process.exit(1);
}
console.log("Developer portal: every non-voice page and data route uses the authenticator step.");
