import assert from "node:assert/strict";
import { newCorrelationId, redactMetaSecretsDeep, recordWhatsAppError } from "../lib/whatsapp/error-tracking";

async function main() {
    let passed = 0;
    let failed = 0;

    async function test(name: string, fn: () => void | Promise<void>) {
        try {
            await fn();
            passed++;
        } catch (e) {
            failed++;
            console.error(`FAIL: ${name}\n`, e);
        }
    }

    await test("newCorrelationId produces unique prefixed ids", () => {
        const a = newCorrelationId("wa");
        const b = newCorrelationId("wa");
        assert.match(a, /^wa_[0-9a-f]{8}$/);
        assert.notEqual(a, b);
    });

    await test("redactMetaSecretsDeep scrubs tokens, headers, ciphertext, and secret keys", () => {
        const fakeMetaToken = "EAA" + "A1B2C3D4E5".repeat(3);
        const input = {
            channel: "whatsapp",
            workspaceId: "ws-123",
            statusCode: 502,
            access_token: "super-secret",
            detail: `Failed with Bearer ${fakeMetaToken} and ?client_secret=xyz123`,
            nested: [{ cipher: "enc:gcm:aa11:bb22:cc33", ok: true }],
        };
        const out = redactMetaSecretsDeep(input) as Record<string, any>;
        const serialized = JSON.stringify(out);
        assert.equal(out.channel, "whatsapp");
        assert.equal(out.workspaceId, "ws-123");
        assert.equal(out.statusCode, 502);
        assert.equal(out.access_token, "[redacted]");
        assert.ok(!serialized.includes(fakeMetaToken), "Meta EAA token leaked");
        assert.ok(!serialized.includes("xyz123"), "client_secret leaked");
        assert.ok(!serialized.includes("enc:gcm:aa11"), "ciphertext leaked");
        assert.ok(!serialized.includes("super-secret"), "secret key value leaked");
    });

    await test("recordWhatsAppError tags channel=whatsapp, redacts message, and returns correlationId", async () => {
        let captured: any = null;
        const fakeToken = "EAA" + "Z9Y8X7W6V5".repeat(3);
        const id = await recordWhatsAppError(
            {
                workspaceId: "ws-abc",
                source: "worker",
                route: "/api/webhooks/whatsapp",
                error: new Error(`Meta 401 Bearer ${fakeToken}`),
                metadata: { step: "ai_reply", waba_token: "should-hide" },
            },
            async (payload) => {
                captured = payload;
            },
        );
        assert.match(id, /^wa_[0-9a-f]{8}$/);
        assert.equal(captured.correlationId, id);
        assert.equal(captured.workspaceId, "ws-abc");
        assert.equal(captured.metadata.channel, "whatsapp");
        assert.equal(captured.metadata.step, "ai_reply");
        assert.equal(captured.metadata.waba_token, "[redacted]");
        assert.ok(!captured.message.includes(fakeToken));
    });

    await test("recordWhatsAppError swallows sink failures without throwing", async () => {
        const id = await recordWhatsAppError(
            { source: "api", route: "/api/whatsapp/send", error: "timeout" },
            async () => {
                throw new Error("ops db down");
            },
        );
        assert.match(id, /^wa_[0-9a-f]{8}$/);
    });

    console.log(`${passed} passed, ${failed} failed`);
    if (failed > 0) process.exit(1);
}

main();
