/**
 * Excel and OpenDocument files are ZIP archives, so a small upload can hold gigabytes (a "zip bomb"),
 * and what an archive says about its own sizes can be a lie. This reads the archive's list of files,
 * refuses what no spreadsheet needs, and then really unpacks every part while counting, stopping at
 * the limit, before the spreadsheet reader sees the file. Works in the browser and in Node.
 */
export const MAX_UNZIPPED_BYTES = 100 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 2_000;

const TOO_BIG = "This file unpacks to far more data than a lead list needs, so it wasn't opened. Save it as CSV, or copy the rows into a new sheet.";
const DAMAGED = "This spreadsheet is damaged or isn't a normal Excel file. Open it and save it again, or export it as CSV.";

type Entry = { method: number; packed: number; size: number; at: number };

function readEntries(b: Uint8Array): Entry[] | string {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let end = -1;
    for (let i = b.length - 22; i >= 0 && i >= b.length - 22 - 65_535; i--) {
        if (v.getUint32(i, true) === 0x06054b50) {
            end = i;
            break;
        }
    }
    if (end < 0) return DAMAGED;
    const count = v.getUint16(end + 10, true);
    let p = v.getUint32(end + 16, true);
    // the 64-bit format is only for archives of 4 GB or 65,535 files
    if (count === 0xffff || p === 0xffffffff) return TOO_BIG;
    if (count > MAX_ZIP_ENTRIES) return TOO_BIG;
    const out: Entry[] = [];
    let total = 0;
    for (let i = 0; i < count; i++) {
        if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) return DAMAGED;
        const flags = v.getUint16(p + 8, true);
        const method = v.getUint16(p + 10, true);
        const packed = v.getUint32(p + 20, true);
        const size = v.getUint32(p + 24, true);
        const local = v.getUint32(p + 42, true);
        if (flags & 1) return "This spreadsheet is locked with a password. Save a copy without the password and upload that.";
        if (method !== 0 && method !== 8) return DAMAGED;
        total += size;
        if (size > MAX_UNZIPPED_BYTES || total > MAX_UNZIPPED_BYTES) return TOO_BIG;
        if (local + 30 > b.length || v.getUint32(local, true) !== 0x04034b50) return DAMAGED;
        const at = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
        if (at + packed > b.length) return DAMAGED;
        out.push({ method, packed, size, at });
        p += 46 + v.getUint16(p + 28, true) + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return out;
}

/** How many bytes one part unpacks to, or null once it passes `limit`. */
async function unpackedSize(data: Uint8Array, limit: number): Promise<number | null> {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw" as CompressionFormat));
    const reader = stream.getReader();
    let n = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return n;
        n += value.byteLength;
        if (n > limit) {
            await reader.cancel().catch(() => undefined);
            return null;
        }
    }
}

/** Why this archive must not be opened, or null when it is fine. */
export async function zipProblem(bytes: Uint8Array): Promise<string | null> {
    const entries = readEntries(bytes);
    if (typeof entries === "string") return entries;
    // an old browser without it still has the sizes checked above
    if (typeof DecompressionStream === "undefined") return null;
    let left = MAX_UNZIPPED_BYTES;
    for (const e of entries) {
        if (e.method === 0) {
            left -= e.packed;
        } else {
            const n = await unpackedSize(bytes.subarray(e.at, e.at + e.packed), left).catch(() => -1);
            if (n === null) return TOO_BIG;
            // a part that isn't as long as it claims was made to fool a reader that trusts the claim
            if (n < 0 || n !== e.size) return DAMAGED;
            left -= n;
        }
        if (left < 0) return TOO_BIG;
    }
    return null;
}
