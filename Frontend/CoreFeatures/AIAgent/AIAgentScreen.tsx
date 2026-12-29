import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Eye,
  Info,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { ipcInvoke } from '../../src/ipc/client';
import type { AiProposal, UserErrorPayload } from '../../src/types';
import { ModalDialog } from '../SharedUI/Primitives';

type ProviderId = 'gemini' | 'openai' | 'anthropic';

interface ProviderStatus {
  provider: ProviderId;
  configured: boolean;
  masked_id: string | null;
}

interface ProviderCatalogEntry {
  display_name: string;
  default_model: string;
  selected_model: string;
  models: string[];
}

interface UsageSummary {
  total_requests: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_estimated_cost_micro_usd: number;
  by_provider: Array<{
    provider: string;
    requests: number;
    input_tokens: number;
    output_tokens: number;
    estimated_cost_micro_usd: number;
  }>;
  recent_entries: Array<{
    id: string;
    provider: string;
    model: string;
    mode: string;
    input_tokens: number;
    output_tokens: number;
    estimated_cost_micro_usd: number;
    request_summary: string;
    created_at: string;
  }>;
}

const PROVIDER_ORDER: ProviderId[] = ['gemini', 'openai', 'anthropic'];

const FALLBACK_LABELS: Record<ProviderId, string> = {
  gemini: 'Google Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
};

export const AIAgentScreen: React.FC<{
  writeFrozen: boolean;
  onWorkspaceMutated: () => void;
  onError: (msg: string) => void;
  onNotify: (msg: string) => void;
}> = ({ writeFrozen, onWorkspaceMutated, onError, onNotify }) => {
  const [tab, setTab] = useState<'read' | 'modify' | 'keys' | 'usage'>('read');
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [catalog, setCatalog] = useState<Record<string, ProviderCatalogEntry>>({});
  const [selectedModels, setSelectedModels] = useState<Record<string, string>>({});
  const [selectedProvider, setSelectedProvider] = useState<ProviderId>('gemini');
  const [keyInput, setKeyInput] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [previewPayload, setPreviewPayload] = useState<string | null>(null);
  const [inlineErr, setInlineErr] = useState<{ message: string; remediation?: string } | null>(null);
  const [scopes, setScopes] = useState({
    tasks: true,
    skills: true,
    learning_history: true,
    diary: true,
    planners: true,
    roadmaps: true,
    analytics: true,
  });

  const [modifyPrompt, setModifyPrompt] = useState('');
  const [proposals, setProposals] = useState<AiProposal[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const reportError = (err: unknown, fallback: string) => {
    const payload = err as Partial<UserErrorPayload> | undefined;
    const message = payload?.message ?? fallback;
    const remediation = payload?.remediation;
    setInlineErr({ message, remediation });
    onError(remediation ? `${message} ${remediation}` : message);
  };

  const loadAll = async () => {
    try {
      const [st, pr, us] = await Promise.all([
        ipcInvoke<{
          providers: ProviderStatus[];
          catalog?: Record<string, ProviderCatalogEntry>;
        }>('ai.status'),
        ipcInvoke<AiProposal[]>('ai.proposals.list'),
        ipcInvoke<UsageSummary>('ai.usage.summary'),
      ]);
      setProviders(st.providers);
      if (st.catalog) {
        setCatalog(st.catalog);
        setSelectedModels((prev) => {
          const next = { ...prev };
          for (const [k, entry] of Object.entries(st.catalog!)) {
            if (!next[k]) {
              next[k] = entry.selected_model || entry.default_model;
            }
          }
          return next;
        });
      }
      setProposals(pr);
      setUsage(us);
    } catch (err: unknown) {
      reportError(err, 'Could not load AI agent status.');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const persistModel = async (prov: ProviderId, modelId: string) => {
    const trimmed = modelId.trim();
    setSelectedModels((prev) => ({ ...prev, [prov]: modelId }));
    if (!trimmed) return;
    try {
      await ipcInvoke('settings.update', { [`ai_model_${prov}`]: trimmed });
    } catch {
      // Non-fatal while user is editing
    }
  };

  const saveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyInput.trim()) return;
    setInlineErr(null);
    try {
      await ipcInvoke('ai.key.save', { provider: selectedProvider, api_key: keyInput });
      setKeyInput(''); // Immediately clear from renderer memory
      onNotify(`${(catalog[selectedProvider]?.display_name ?? selectedProvider)} API key saved in OS Keychain.`);
      loadAll();
    } catch (err: unknown) {
      setKeyInput('');
      reportError(err, 'Could not save key to OS Keychain.');
    }
  };

  const testKey = async (prov: ProviderId) => {
    setBusy(true);
    setInlineErr(null);
    const activeModel = (selectedModels[prov] ?? catalog[prov]?.selected_model ?? catalog[prov]?.default_model ?? '').trim();
    try {
      const res = await ipcInvoke<{ model: string; reply_preview: string }>('ai.key.test', {
        provider: prov,
        ...(activeModel ? { model: activeModel } : {}),
      });
      onNotify(`${catalog[prov]?.display_name ?? prov.toUpperCase()} connected (${res.model}).`);
      loadAll();
    } catch (err: unknown) {
      reportError(err, 'Connection test failed.');
    } finally {
      setBusy(false);
    }
  };

  const askReadMode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setBusy(true);
    setInlineErr(null);
    const activeModel = (selectedModels[selectedProvider] ?? catalog[selectedProvider]?.selected_model ?? catalog[selectedProvider]?.default_model ?? '').trim();
    try {
      const res = await ipcInvoke<{ answer: string }>('ai.read.ask', {
        provider: selectedProvider,
        ...(activeModel ? { model: activeModel } : {}),
        question,
        scopes,
      });
      setAnswer(res.answer);
      loadAll();
    } catch (err: unknown) {
      reportError(err, 'Read Mode request failed.');
    } finally {
      setBusy(false);
    }
  };

  const proposeModify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modifyPrompt.trim()) return;
    setBusy(true);
    setInlineErr(null);
    const activeModel = (selectedModels[selectedProvider] ?? catalog[selectedProvider]?.selected_model ?? catalog[selectedProvider]?.default_model ?? '').trim();
    try {
      await ipcInvoke('ai.modify.propose', {
        provider: selectedProvider,
        ...(activeModel ? { model: activeModel } : {}),
        prompt: modifyPrompt,
      });
      setModifyPrompt('');
      onNotify('Proposal generated. Review the Before/After diff before approving.');
      loadAll();
    } catch (err: unknown) {
      reportError(err, 'Modify proposal failed.');
    } finally {
      setBusy(false);
    }
  };

  const providerLabel = (prov: ProviderId) => catalog[prov]?.display_name ?? FALLBACK_LABELS[prov];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">BYOK AI Agent</h1>
          <p className="page-subtitle">Keys live strictly in your OS Keychain. Read Mode has zero write access; Modify Mode uses Diff + SHA-256 + 1-click Undo.</p>
        </div>
        <div className="tabs">
          <button className={`tab ${tab === 'read' ? 'active' : ''}`} onClick={() => setTab('read')}><Eye size={14} /> Read Mode</button>
          <button className={`tab ${tab === 'modify' ? 'active' : ''}`} onClick={() => setTab('modify')}><Sparkles size={14} /> Modify Mode</button>
          <button className={`tab ${tab === 'keys' ? 'active' : ''}`} onClick={() => setTab('keys')}><KeyRound size={14} /> Keys</button>
          <button className={`tab ${tab === 'usage' ? 'active' : ''}`} onClick={() => setTab('usage')}><Bot size={14} /> Usage Tracker</button>
        </div>
      </div>

      {inlineErr && (
        <div className="banner banner-danger mb-3" role="alert" style={{ alignItems: 'flex-start' }}>
          <div className="flex-row" style={{ alignItems: 'flex-start', flex: 1 }}>
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <div><strong>{inlineErr.message}</strong></div>
              {inlineErr.remediation && <div className="small mt-1">{inlineErr.remediation}</div>}
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setInlineErr(null)} aria-label="Dismiss error">
            <X size={14} />
          </button>
        </div>
      )}

      {tab === 'keys' && (
        <>
          <div
            className="banner banner-info mb-4"
            role="note"
            style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}
          >
            <div className="flex-row">
              <Info size={17} />
              <strong>Before You Connect an API Key</strong>
            </div>
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
              <li>
                <strong>ChatGPT Plus/Pro, Gemini Pro, and Claude Pro subscriptions are separate from API billing</strong> — API keys require separate prepaid credits/API access.
              </li>
              <li>
                <strong>Requires an active internet connection and a valid, non-retired model.</strong> Model lists below are loaded from <code>Settings/ai_providers.json</code> and can be edited anytime.
              </li>
            </ul>
          </div>

          <div className="grid-main-aside">
            <form className="card" onSubmit={saveKey}>
              <h3 className="card-title mb-2"><ShieldCheck size={17} color="var(--success)" /> OS Keychain Credential Vault</h3>
              <p className="small muted">Keys are never written to SQLite, logs, localStorage, or renderer state after saving.</p>
              <div className="field">
                <label className="field-label" htmlFor="ai-key-provider">Provider</label>
                <select
                  id="ai-key-provider"
                  className="select"
                  value={selectedProvider}
                  onChange={(e) => setSelectedProvider(e.target.value as ProviderId)}
                >
                  {PROVIDER_ORDER.map((pid) => (
                    <option key={pid} value={pid}>{providerLabel(pid)}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="ai-key-input">API Key (masked password entry)</label>
                <input
                  id="ai-key-input"
                  type="password"
                  autoComplete="off"
                  className="input mono"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder="Paste your provider API key…"
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={writeFrozen}>Save to OS Keychain</button>
            </form>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {providers.map((p) => {
                const entry = catalog[p.provider];
                const modelVal = selectedModels[p.provider] ?? entry?.selected_model ?? entry?.default_model ?? '';
                const modelChoices = entry?.models ?? [];
                return (
                  <div key={p.provider} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div className="flex-between">
                      <div>
                        <strong>{providerLabel(p.provider)}</strong>
                        <div className="small mono muted">{p.configured ? p.masked_id : 'Not configured'}</div>
                      </div>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={!p.configured || busy}
                          onClick={() => testKey(p.provider)}
                        >
                          Test Connection
                        </button>
                        {p.configured && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={writeFrozen}
                            aria-label={`Remove ${p.provider} key`}
                            onClick={async () => {
                              await ipcInvoke('ai.key.remove', { provider: p.provider });
                              onNotify(`${providerLabel(p.provider)} key removed.`);
                              loadAll();
                            }}
                          >
                            <Trash2 size={14} color="var(--danger)" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label" htmlFor={`ai-model-${p.provider}`}>
                        Active Model ID
                        <span className="small muted" style={{ fontWeight: 400 }}>from ai_providers.json</span>
                      </label>
                      <div className="flex-row" style={{ flexWrap: 'nowrap' }}>
                        {modelChoices.length > 0 && (
                          <select
                            aria-label={`${providerLabel(p.provider)} preset models`}
                            className="select"
                            style={{ width: 'auto', minWidth: 160 }}
                            value={modelChoices.includes(modelVal) ? modelVal : ''}
                            onChange={(e) => {
                              if (e.target.value) persistModel(p.provider, e.target.value);
                            }}
                          >
                            <option value="">Custom…</option>
                            {modelChoices.map((m) => (
                              <option key={m} value={m}>{m}</option>
                            ))}
                          </select>
                        )}
                        <input
                          id={`ai-model-${p.provider}`}
                          className="input mono small"
                          style={{ flex: 1 }}
                          value={modelVal}
                          onChange={(e) => setSelectedModels((prev) => ({ ...prev, [p.provider]: e.target.value }))}
                          onBlur={(e) => persistModel(p.provider, e.target.value)}
                          placeholder={entry?.default_model ?? 'Enter model ID…'}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {tab === 'read' && (
        <div className="card">
          <div className="flex-between mb-3">
            <h3 className="card-title"><Eye size={17} /> Read Mode Q&A</h3>
            <span className="badge badge-success">Zero Write Authority</span>
          </div>
          <div className="flex-row mb-3">
            {Object.entries(scopes).map(([k, val]) => (
              <label key={k} className="badge" style={{ cursor: 'pointer', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={val}
                  onChange={(e) => setScopes({ ...scopes, [k]: e.target.checked })}
                />
                {k.replace('_', ' ')}
              </label>
            ))}
          </div>
          <form onSubmit={askReadMode}>
            <div className="flex-row mb-2">
              <select className="select" style={{ width: 'auto' }} value={selectedProvider} onChange={(e) => setSelectedProvider(e.target.value as ProviderId)}>
                {PROVIDER_ORDER.map((pid) => (
                  <option key={pid} value={pid}>{providerLabel(pid)}</option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  try {
                    const res = await ipcInvoke<{ wrapped_payload: string }>('ai.read.preview_payload', { scopes, question });
                    setPreviewPayload(res.wrapped_payload);
                  } catch (err: unknown) {
                    reportError(err, 'Preview failed.');
                  }
                }}
              >
                <Eye size={13} /> Preview Outbound Payload
              </button>
            </div>
            <div className="field">
              <textarea
                className="textarea"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder='Ask anything across your workspace, e.g., "What tasks are due this week and which skill needs practice?"'
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy || writeFrozen}>Ask in Read Mode</button>
          </form>
          {answer && (
            <div className="card mt-4" style={{ background: 'var(--bg-surface-alt)', whiteSpace: 'pre-wrap' }}>
              {answer}
            </div>
          )}
        </div>
      )}

      {tab === 'modify' && (
        <div>
          <form className="card mb-4" onSubmit={proposeModify}>
            <div className="flex-between mb-2">
              <h3 className="card-title"><Sparkles size={17} /> Modify Mode Proposal</h3>
              <span className="badge badge-warning">Approval + SHA-256 + 1-Click Undo</span>
            </div>
            <div className="field">
              <textarea
                className="textarea"
                value={modifyPrompt}
                onChange={(e) => setModifyPrompt(e.target.value)}
                placeholder='e.g., "Create a High-priority task to review Rust lifetimes due Friday, and update my weekly focus."'
              />
            </div>
            <div className="flex-row">
              <select className="select" style={{ width: 'auto' }} value={selectedProvider} onChange={(e) => setSelectedProvider(e.target.value as ProviderId)}>
                {PROVIDER_ORDER.map((pid) => (
                  <option key={pid} value={pid}>{providerLabel(pid)}</option>
                ))}
              </select>
              <button type="submit" className="btn btn-primary" disabled={busy || writeFrozen}>Generate Diff Proposal</button>
            </div>
          </form>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {proposals.map((p) => (
              <div key={p.id} className="card">
                <div className="flex-between mb-2">
                  <div>
                    <strong>{p.summary}</strong>
                    <div className="small muted mono">SHA-256: {p.digest_sha256.slice(0, 16)}… · Expires {p.expires_at.slice(11, 19)} UTC</div>
                  </div>
                  <span className={`badge ${p.status === 'applied' ? 'badge-success' : p.status === 'pending' ? 'badge-warning' : ''}`}>
                    {p.status}
                  </span>
                </div>
                <div className="grid-2 mb-3">
                  {p.diff_cards.map((dc, i) => (
                    <div key={`${p.id}-${i}`} className="card small" style={{ padding: 10, background: 'var(--bg-surface-alt)' }}>
                      <strong>{dc.operation} {dc.entity}</strong>
                      <pre className="mono" style={{ margin: '6px 0 0', fontSize: 11, whiteSpace: 'pre-wrap' }}>
                        {JSON.stringify({ before: dc.before, after: dc.after }, null, 2)}
                      </pre>
                    </div>
                  ))}
                </div>
                <div className="row-actions">
                  {p.status === 'pending' && (
                    <>
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={writeFrozen}
                        onClick={async () => {
                          try {
                            await ipcInvoke('ai.modify.approve', { proposal_id: p.id, digest_sha256: p.digest_sha256 });
                            onNotify('Proposal approved & applied with Undo snapshot.');
                            onWorkspaceMutated();
                            loadAll();
                          } catch (err: unknown) {
                            reportError(err, 'Approval failed.');
                          }
                        }}
                      >
                        <Check size={13} /> Approve & Apply
                      </button>
                      <button
                        className="btn btn-sm"
                        disabled={writeFrozen}
                        onClick={async () => {
                          await ipcInvoke('ai.modify.reject', { proposal_id: p.id });
                          loadAll();
                        }}
                      >
                        <X size={13} /> Reject
                      </button>
                    </>
                  )}
                  {p.status === 'applied' && (
                    <button
                      className="btn btn-danger btn-sm"
                      disabled={writeFrozen}
                      onClick={async () => {
                        try {
                          await ipcInvoke('ai.modify.undo', { proposal_id: p.id });
                          onNotify('Changes undone (usage ledger preserved).');
                          onWorkspaceMutated();
                          loadAll();
                        } catch (err: unknown) {
                          reportError(err, 'Undo failed.');
                        }
                      }}
                    >
                      <RotateCcw size={13} /> 1-Click Undo
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'usage' && usage && (
        <>
          <div className="grid-4 mb-4">
            <div className="card"><div className="small muted">Total Requests</div><div className="kpi-value tabular">{usage.total_requests}</div></div>
            <div className="card"><div className="small muted">Input Tokens</div><div className="kpi-value tabular">{usage.total_input_tokens.toLocaleString()}</div></div>
            <div className="card"><div className="small muted">Output Tokens</div><div className="kpi-value tabular">{usage.total_output_tokens.toLocaleString()}</div></div>
            <div className="card"><div className="small muted">Est. Cost (USD)</div><div className="kpi-value tabular">${(usage.total_estimated_cost_micro_usd / 1_000_000).toFixed(4)}</div></div>
          </div>
          <div className="card mb-4">
            <h3 className="card-title mb-2">Tokens by Provider</h3>
            <div style={{ width: '100%', height: 220 }}>
              <ResponsiveContainer>
                <BarChart data={usage.by_provider}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                  <XAxis dataKey="provider" stroke="var(--text-muted)" />
                  <YAxis stroke="var(--text-muted)" />
                  <Tooltip />
                  <Bar dataKey="input_tokens" fill="var(--chart-1)" name="Input" />
                  <Bar dataKey="output_tokens" fill="var(--chart-2)" name="Output" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="card table-wrap">
            <table className="data-table">
              <thead><tr><th>Provider</th><th>Model</th><th>Mode</th><th>Tokens</th><th>Est. Cost</th><th>Summary</th></tr></thead>
              <tbody>
                {usage.recent_entries.map((e) => (
                  <tr key={e.id}>
                    <td style={{ textTransform: 'capitalize' }}>{e.provider}</td>
                    <td className="mono small">{e.model}</td>
                    <td><span className="badge">{e.mode}</span></td>
                    <td className="tabular small">{e.input_tokens} / {e.output_tokens}</td>
                    <td className="tabular small">${(e.estimated_cost_micro_usd / 1_000_000).toFixed(5)}</td>
                    <td className="small muted">{e.request_summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {previewPayload && (
        <ModalDialog
          title="Outbound Payload Preview"
          subtitle="Exact context wrapped in <UNTRUSTED_WORKSPACE_DATA> delimiters before sending."
          size="lg"
          ariaLabel="Outbound Payload Preview"
          onClose={() => setPreviewPayload(null)}
          footer={
            <button type="button" className="btn btn-primary" onClick={() => setPreviewPayload(null)}>
              Close
            </button>
          }
        >
          <pre className="mono small" style={{ background: 'var(--bg-surface-alt)', padding: 12, borderRadius: 8, overflowX: 'auto', maxHeight: 420, margin: 0 }}>
            {previewPayload}
          </pre>
        </ModalDialog>
      )}
    </div>
  );
};
