'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Plus, Copy, Check, AlertCircle, X, Trash2 } from 'lucide-react';
import { Checkbox, ConfirmDialog } from '@/components/email/ui';

type ApiKeyView = {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  active: boolean;
};

type ScopeOption = { scope: string; label: string };

function formatDate(value: string | null): string {
  if (!value) return 'Never';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? 'Never' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Settings → Webhooks & API: make, list and revoke workspace API keys (owners and admins). */
export default function ApiKeysPanel() {
  const [keys, setKeys] = useState<ApiKeyView[]>([]);
  const [scopeOptions, setScopeOptions] = useState<ScopeOption[]>([]);
  const [maxActive, setMaxActive] = useState(10);
  const [available, setAvailable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [newKey, setNewKey] = useState<{ name: string; key: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const [baseUrl, setBaseUrl] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch('/api/email/api-keys', { signal });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setError(json.error || 'Could not load API keys.');
        return;
      }
      setError(null);
      setKeys(json.keys || []);
      setScopeOptions(json.scopes || []);
      setMaxActive(json.max_active || 10);
      setAvailable(json.available !== false);
    } catch (err: any) {
      if (err?.name !== 'AbortError') setError('Could not load API keys.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setBaseUrl(window.location.origin);
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const activeKeys = keys.filter((k) => k.active);
  const revokedKeys = keys.filter((k) => !k.active);
  const atLimit = activeKeys.length >= maxActive;

  const openForm = () => {
    setName('');
    setScopes(scopeOptions.map((s) => s.scope));
    setFormError(null);
    setFormOpen(true);
  };

  const createKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Give the key a name.');
      return;
    }
    if (scopes.length === 0) {
      setFormError('Pick at least one permission.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const res = await fetch('/api/email/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), scopes }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setFormError(json.error || 'Could not create the key.');
        return;
      }
      setFormOpen(false);
      setCopied(false);
      setNewKey({ name: json.api_key?.name || name.trim(), key: json.key });
      await load();
    } catch {
      setFormError('Could not create the key.');
    } finally {
      setSaving(false);
    }
  };

  const confirmRevoke = async () => {
    if (!revokeId) return;
    const res = await fetch(`/api/email/api-keys?id=${encodeURIComponent(revokeId)}`, { method: 'DELETE' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) {
      setError(json.error || 'Could not revoke the key.');
    }
    setRevokeId(null);
    await load();
  };

  const copyKey = async () => {
    if (!newKey) return;
    try {
      await navigator.clipboard.writeText(newKey.key);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const scopeLabel = (s: string) => scopeOptions.find((o) => o.scope === s)?.label || s;

  return (
    <div className="bg-surface border border-line rounded-xl overflow-hidden">
      <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-line">
        <div>
          <h3 className="text-sm font-medium text-fg flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-brand" />
            <span>API keys</span>
          </h3>
          <p className="text-xs text-fg-3 mt-1">
            Let your own app or a tool like Zapier add and read leads in this workspace. Keep keys on a server, never in a
            web page.
          </p>
        </div>
        {available && (
          <button
            onClick={openForm}
            disabled={atLimit || loading}
            title={atLimit ? `You have ${maxActive} active keys. Revoke one to make another.` : undefined}
            className="px-3.5 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-semibold flex items-center gap-2 transition-colors self-start sm:self-auto disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create API key</span>
          </button>
        )}
      </div>

      {error && (
        <div className="m-4 p-3 rounded-lg border border-transparent bg-danger/10 text-xs text-danger flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {newKey && (
        <div className="m-4 p-4 rounded-lg border border-transparent bg-success/10 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold text-fg">
              Copy the key for “{newKey.name}” now. It won&apos;t be shown again.
            </p>
            <button onClick={() => setNewKey(null)} className="p-1 text-fg-3 hover:text-fg" aria-label="Close">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 px-3 py-2 rounded-lg bg-canvas border border-line text-xs font-mono text-fg break-all">
              {newKey.key}
            </code>
            <button
              onClick={copyKey}
              className="px-3 py-2 rounded-lg border border-line hover:bg-surface-2 text-xs text-fg-2 flex items-center gap-1.5"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-success" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>
      )}

      {!available ? (
        <p className="p-4 text-xs text-fg-3">API keys need a database update before they can be used.</p>
      ) : loading ? (
        <p className="p-4 text-xs text-fg-3">Loading keys…</p>
      ) : activeKeys.length === 0 ? (
        <p className="p-4 text-xs text-fg-3">No API keys yet.</p>
      ) : (
        <div className="divide-y divide-line">
          {activeKeys.map((k) => (
            <div key={k.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-fg">{k.name}</div>
                <div className="text-[11px] text-fg-3 font-mono mt-0.5">{k.prefix}…</div>
                <div className="text-[11px] text-fg-3 mt-1">
                  {k.scopes.map(scopeLabel).join(' · ')} · Made {formatDate(k.created_at)} · Last used{' '}
                  {formatDate(k.last_used_at)}
                </div>
              </div>
              <button
                onClick={() => setRevokeId(k.id)}
                className="px-3 py-1.5 rounded-lg border border-line hover:bg-danger/10 hover:text-danger text-xs text-fg-2 flex items-center gap-1.5 self-start sm:self-auto"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Revoke</span>
              </button>
            </div>
          ))}
        </div>
      )}

      {revokedKeys.length > 0 && (
        <details className="border-t border-line">
          <summary className="px-4 py-2.5 text-[11px] text-fg-3 cursor-pointer select-none">
            Revoked keys ({revokedKeys.length})
          </summary>
          <div className="divide-y divide-line">
            {revokedKeys.map((k) => (
              <div key={k.id} className="px-4 py-2.5 text-[11px] text-fg-3">
                <span className="text-fg-2">{k.name}</span> <span className="font-mono">{k.prefix}…</span> · Revoked{' '}
                {formatDate(k.revoked_at)}
              </div>
            ))}
          </div>
        </details>
      )}

      {available && (
        <div className="p-4 border-t border-line space-y-2">
          <p className="text-[11px] font-semibold text-fg-2">Add a lead</p>
          <pre className="overflow-x-auto rounded-lg p-3 text-[11px] leading-relaxed bg-canvas border border-line text-fg-2">
            <code>{`curl ${baseUrl || 'https://your-app'}/api/v1/leads \\
  -H "Authorization: Bearer $SCALEPODS_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"email":"ava@example.com","first_name":"Ava","company":"Acme"}'`}</code>
          </pre>
          <p className="text-[11px] text-fg-3">
            Send up to 1,000 leads at once as {'{"leads": [ ... ]}'}. GET /api/v1/leads lists leads, newest first. Each key
            can make 60 requests a minute.
          </p>
        </div>
      )}

      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={createKey} className="w-full max-w-md bg-surface border border-line rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-fg">Create API key</h4>
              <button type="button" onClick={() => setFormOpen(false)} className="p-1 text-fg-3 hover:text-fg" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            {formError && (
              <div className="p-2.5 rounded-lg border border-transparent bg-danger/10 text-xs text-danger">{formError}</div>
            )}
            <div>
              <label className="block text-xs font-medium text-fg-2 mb-1">Name</label>
              <input
                type="text"
                maxLength={80}
                placeholder="e.g. Zapier or Website form"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-canvas border border-line rounded-lg text-fg placeholder-fg-4 focus:outline-none focus:border-brand"
              />
            </div>
            <div>
              <div className="text-xs font-medium text-fg-2 mb-2">Permissions</div>
              <div className="space-y-2">
                {scopeOptions.map((o) => {
                  const checked = scopes.includes(o.scope);
                  return (
                    <label key={o.scope} className="flex items-center gap-2.5 p-2 rounded-lg bg-surface-2 border border-line cursor-pointer">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(on) =>
                          setScopes(on ? [...scopes.filter((s) => s !== o.scope), o.scope] : scopes.filter((s) => s !== o.scope))
                        }
                        ariaLabel={o.label}
                      />
                      <span className="text-xs text-fg">{o.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="pt-3 border-t border-line flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-3.5 py-1.5 rounded-lg border border-line hover:bg-surface-2 text-xs text-fg-2 font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-semibold disabled:opacity-50"
              >
                {saving ? 'Creating…' : 'Create key'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(revokeId)}
        onOpenChange={(open) => {
          if (!open) setRevokeId(null);
        }}
        title="Revoke this API key?"
        description="Requests that use it stop working at once. This can't be undone."
        confirmLabel="Revoke key"
        onConfirm={confirmRevoke}
      />
    </div>
  );
}
