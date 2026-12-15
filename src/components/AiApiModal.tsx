import { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Key, Loader2, MessageSquareText, Mic, Plus, Plug, Trash2, AlertTriangle, GraduationCap, Building2, X } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import {
  AI_PROVIDERS,
  AI_PROVIDERS_EVENT,
  BROWSER_MIC_ID,
  SERVER_DEFAULT_ID,
  addLinkedProvider,
  changeCompanyAi,
  getAiConfig,
  getCompanyAi,
  getLocalAiConfig,
  hearingModel,
  maskKey,
  presetFor,
  removeLinkedProvider,
  setDefaultProvider,
  setMicProvider,
  testProviderConnection,
  type AiProviderConfig,
  type ProviderKind,
} from '@/lib/ai/providers';
import { tryMic } from '@/lib/ai/speechToText';
import { TrainAiModal } from '@/components/TrainAiModal';

export function AiApiModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [cfg, setCfg] = useState<AiProviderConfig>(() => getAiConfig());
  const [provider, setProvider] = useState<ProviderKind>('openai');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [makeDefault, setMakeDefault] = useState(true);
  const [useForMic, setUseForMic] = useState(false);
  const [trying, setTrying] = useState<'' | 'ta-IN' | 'en-IN'>('');
  const [heard, setHeard] = useState<{ text?: string; error?: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [train, setTrain] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);   // the "Connect a new AI" form
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [co, setCo] = useState(() => getCompanyAi());
  const [saving, setSaving] = useState(false);
  // a company admin shared a setup: everyone in the company uses it; only admins change it (the keys stay on the server)
  const shared = !!co.setup;
  const canEdit = !shared || co.editable;

  useEffect(() => {
    const sync = () => { setCfg(getAiConfig()); setCo(getCompanyAi()); };
    window.addEventListener(AI_PROVIDERS_EVENT, sync);
    return () => window.removeEventListener(AI_PROVIDERS_EVENT, sync);
  }, []);

  useEffect(() => {
    if (open) {
      setCfg(getAiConfig());
      setCo(getCompanyAi());
      setStatus(null);
      setHeard(null);
    }
  }, [open]);

  /** A change to the company's setup: saved on the server for everyone. */
  const company = async (body: Parameters<typeof changeCompanyAi>[0], done?: string) => {
    setSaving(true); setStatus(null);
    try { await changeCompanyAi(body); if (done) setStatus({ kind: 'ok', text: done }); return true; } catch (e) {
      setStatus({ kind: 'err', text: e instanceof Error ? e.message : 'It could not be saved.' }); return false;
    } finally { setSaving(false); }
  };
  const chooseMic = (id: string) => { setHeard(null); if (shared) void company({ action: 'choose', micId: id }); else setCfg(setMicProvider(id)); };
  const chooseAnswers = (id: string) => { if (shared) void company({ action: 'choose', defaultId: id }); else setCfg(setDefaultProvider(id)); };
  const remove = (id: string, label: string) => {
    if (!shared) { setCfg(removeLinkedProvider(id)); return; }
    if (window.confirm(`Remove ${label} for everyone in the company?`)) void company({ action: 'remove', id });
  };
  const shareMine = () => {
    const mine = getLocalAiConfig();
    if (!window.confirm(mine.providers.length
      ? `Use your ${mine.providers.length} linked AI for everyone in this company? Their keys are saved on the server, and users cannot see them.`
      : 'Share with everyone in this company? Nothing is linked yet: everyone uses the built-in AI until you link one here.')) return;
    void company({ action: 'import', providers: mine.providers, defaultId: mine.defaultId, micId: mine.micId }, 'Shared. Everyone in this company now uses these.');
  };
  const stopSharing = () => {
    if (window.confirm('Stop sharing? Each person then uses what is linked in their own browser.')) void company({ action: 'clear' }, 'Not shared any more.');
  };

  const preset = presetFor(provider);
  const hasUrl = provider === 'custom' || provider === 'argus';

  const onProviderChange = (next: ProviderKind) => {
    const p = presetFor(next);
    setProvider(next);
    setBaseUrl(p.id === 'custom' ? '' : p.baseUrl);
    // our own service is good at hearing; full answers about the company need a strong server
    if (next === 'argus') { setUseForMic(true); setMakeDefault(false); }
    else if (provider === 'argus') { setUseForMic(false); setMakeDefault(true); }
    setStatus(null);
  };

  const handleLink = async () => {
    setStatus(null);
    const trimmedKey = apiKey.trim();
    if (!trimmedKey && provider !== 'custom') {
      setStatus({ kind: 'err', text: `Enter your ${preset.shortName} API key first.` });
      return;
    }
    if (provider === 'custom' && !baseUrl.trim()) {
      setStatus({ kind: 'err', text: 'Enter the Custom API endpoint URL (e.g. https://.../v1/chat/completions).' });
      return;
    }
    const forMic = useForMic && !!hearingModel(provider);
    const usedFor = makeDefault && forMic ? 'It now listens and answers.' : makeDefault ? 'It now answers your questions.' : forMic ? 'It now listens to your voice.' : '';
    // the same key linked twice: just make the existing one Default instead of adding a copy
    const dup = shared ? undefined : cfg.providers.find((p) => p.provider === provider && p.apiKey === trimmedKey && (!hasUrl || (p.baseUrl || '') === baseUrl.trim()));
    if (dup) {
      if (makeDefault) setCfg(setDefaultProvider(dup.id));
      if (forMic) setCfg(setMicProvider(dup.id));
      setApiKey('');
      setStatus({ kind: 'ok', text: `${preset.shortName} is already linked. ${usedFor}` });
      return;
    }
    // check the key works before saving it, so a wrong key never becomes the Default
    setLinking(true);
    const check = await testProviderConnection({
      provider,
      apiKey: trimmedKey,
      model: preset.defaultModel,
      ...(hasUrl ? { baseUrl: baseUrl.trim() } : {}),
    });
    setLinking(false);
    if (!check.ok) {
      setStatus({ kind: 'err', text: `Not linked: ${check.error || 'the connection test failed.'}` });
      return;
    }
    if (shared) {
      setApiKey('');
      setConnectOpen(false);
      void company({ action: 'add', provider, label: preset.name, apiKey: trimmedKey, model: preset.defaultModel, ...(hasUrl ? { baseUrl: baseUrl.trim() } : {}), useForMic: forMic, useForAnswers: makeDefault },
        `${preset.shortName} linked for everyone in the company. ${usedFor}`);
      return;
    }
    const nextCfg = addLinkedProvider(
      {
        provider,
        label: preset.name,
        apiKey: trimmedKey,
        model: preset.defaultModel,
        ...(hasUrl ? { baseUrl: baseUrl.trim() } : {}),
      },
      makeDefault,
      forMic,
    );
    setCfg(nextCfg);
    setApiKey('');
    setConnectOpen(false);
    setStatus({
      kind: 'ok',
      text: `${preset.shortName} linked. ${usedFor}`,
    });
  };

  const handleTestDraft = async () => {
    setStatus(null);
    if (!apiKey.trim() && provider !== 'custom') {
      setStatus({ kind: 'err', text: `Enter your ${preset.shortName} API key to test.` });
      return;
    }
    setTesting(true);
    const res = await testProviderConnection({
      provider,
      apiKey: apiKey.trim(),
      model: preset.defaultModel,
      ...(hasUrl ? { baseUrl: baseUrl.trim() } : {}),
    });
    setTesting(false);
    setStatus(res.ok ? { kind: 'ok', text: `${preset.shortName} connected successfully!` } : { kind: 'err', text: res.error || 'Connection failed.' });
  };

  const handleTestSaved = async (id: string) => {
    const item = cfg.providers.find((p) => p.id === id);
    if (!item) return;
    setStatus(null);
    setTestingId(id);
    const res = await testProviderConnection(item);
    setTestingId(null);
    setStatus(res.ok ? { kind: 'ok', text: `${item.label} (${item.model}) is working!` } : { kind: 'err', text: res.error || 'Test failed.' });
  };

  const tryNow = async (lang: 'ta-IN' | 'en-IN') => {
    setHeard(null);
    setTrying(lang);
    setHeard(await tryMic(lang));
    setTrying('');
  };
  // the last characters of the key tell two links of the same provider apart
  const nameOf = (p: AiProviderConfig['providers'][number]) =>
    `${p.label}${cfg.providers.filter((x) => x.provider === p.provider).length > 1 ? ` (…${(p.masked || p.apiKey).slice(-4)})` : ''}`;
  const ears = cfg.providers.filter((p) => hearingModel(p.provider));
  const selectClass = 'mt-2 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-200';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Link AI APIs"
      subtitle="Choose one AI to hear your voice and one to answer"
      accent={{ panel: 'bg-white border-sky-200', head: 'bg-gradient-to-r from-sky-500 via-blue-500 to-indigo-500 border-b-blue-600', title: 'text-white', note: 'text-sky-50/90' }}
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">{shared ? 'Shared with everyone in this company. Keys stay on the server; users never see them.' : 'Your choices and keys are kept in this browser only.'}</span>
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Done
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {status && (
          <div
            role="status"
            data-testid="ai-api-status"
            className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
              status.kind === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            {status.kind === 'ok' ? <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> : <AlertTriangle size={15} className="mt-0.5 shrink-0" />}
            <span>{status.text}</span>
          </div>
        )}

        {/* For the whole company, or only this browser */}
        {(shared || co.editable || co.needsUpdate) && (
          <section data-testid="company-ai" className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-slate-500"><Building2 size={15} /></span>
            <div className="min-w-0 flex-1 text-[11px] text-slate-600">
              {shared ? (<>
                <p className="text-[13px] font-semibold text-slate-900">Same for everyone in this company</p>
                <p>{co.editable ? 'Your changes here apply to all users of the company.' : 'Your company admin chooses these. You can still try the microphone.'}{co.setup?.updatedBy ? ` Last changed by ${co.setup.updatedBy}.` : ''}</p>
              </>) : co.needsUpdate ? (<>
                <p className="text-[13px] font-semibold text-slate-900">Share with the whole company</p>
                <p>{co.needsUpdate}</p>
              </>) : (<>
                <p className="text-[13px] font-semibold text-slate-900">Only in this browser</p>
                <p>Share it, and every user of this company gets the same microphone and answers, without seeing the keys.</p>
              </>)}
            </div>
            {co.editable && !co.needsUpdate && (shared
              ? <button type="button" disabled={saving} onClick={stopSharing} className="h-8 rounded-lg px-2.5 text-xs font-semibold text-slate-500 hover:bg-white hover:text-red-700 disabled:opacity-50">Stop sharing</button>
              : <button type="button" data-testid="share-company" disabled={saving} onClick={shareMine} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-sky-500 to-blue-600 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">{saving && <Loader2 size={13} className="animate-spin" />}Share with everyone</button>)}
          </section>
        )}

        {/* The two jobs: hearing and answering */}
        <div className="grid gap-3 sm:grid-cols-2">
          <section data-testid="mic-ai" className="rounded-xl border border-slate-200 bg-white p-3.5">
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900"><Mic size={14} className="text-sky-600" /> Microphone</h3>
            <p className="mt-0.5 text-[11px] text-slate-600">Turns what you say into text.</p>
            <select aria-label="Microphone AI" data-testid="mic-ai-select" value={cfg.micId} className={selectClass} disabled={!canEdit || saving}
              onChange={(e) => chooseMic(e.target.value)}>
              <option value={BROWSER_MIC_ID}>Browser microphone (free)</option>
              {ears.map((p) => <option key={p.id} value={p.id}>{nameOf(p)} · {hearingModel(p.provider)}</option>)}
            </select>
            {!ears.length && canEdit && <p className="mt-1.5 text-[11px] text-slate-500">Link Argus AI, Groq, ChatGPT or Gemini below to use it as the microphone.</p>}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {(['ta-IN', 'en-IN'] as const).map((l) => (
                <button key={l} type="button" disabled={!!trying} onClick={() => void tryNow(l)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60">
                  {trying === l ? <Loader2 size={11} className="animate-spin" /> : <Mic size={11} />}
                  {trying === l ? 'Speak now…' : l === 'ta-IN' ? 'Try in Tamil' : 'Try in English'}
                </button>
              ))}
            </div>
            {heard && (
              <p role="status" data-testid="mic-heard" className={`mt-2 text-[11px] ${heard.text ? 'text-slate-800' : 'text-red-700'}`}>
                {heard.text ? <>Heard: <b>{heard.text}</b></> : heard.error}
              </p>
            )}
          </section>

          <section data-testid="answer-ai" className="rounded-xl border border-slate-200 bg-white p-3.5">
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900"><MessageSquareText size={14} className="text-blue-600" /> Answers</h3>
            <p className="mt-0.5 text-[11px] text-slate-600">Answers after you say "over" or press Send.</p>
            <select aria-label="Answering AI" data-testid="answer-ai-select" value={cfg.defaultId} className={selectClass} disabled={!canEdit || saving}
              onChange={(e) => chooseAnswers(e.target.value)}>
              <option value={SERVER_DEFAULT_ID}>Built-in Server (ChatGPT)</option>
              {cfg.providers.map((p) => <option key={p.id} value={p.id}>{nameOf(p)} · {p.model}</option>)}
            </select>
            <p className="mt-1.5 text-[11px] text-slate-500">Also used by Teaching, Co-worker and Reports. If it fails, the built-in server answers.</p>
          </section>
        </div>

        {/* Add / Link new API: folded away until asked for (open by itself while nothing is linked) */}
        {canEdit && !(connectOpen || !cfg.providers.length) && (
          <button type="button" data-testid="open-connect" onClick={() => setConnectOpen(true)}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-sky-300 bg-sky-50/50 py-2.5 text-xs font-semibold text-sky-700 hover:border-sky-400 hover:bg-sky-100 hover:text-sky-900">
            <Plus size={14} /> Connect a new AI
          </button>
        )}
        {canEdit && (connectOpen || !cfg.providers.length) && <section className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
              <Plug size={14} className="text-slate-500" />
              Connect a new AI
            </h3>
            <span className="ml-auto truncate text-[11px] text-slate-400">{preset.docsHint}</span>
            {cfg.providers.length > 0 && <button type="button" aria-label="Close" onClick={() => setConnectOpen(false)} className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"><X size={14} /></button>}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              AI API Provider
              <select
                aria-label="AI Provider"
                data-testid="ai-provider-select"
                value={provider}
                onChange={(e) => onProviderChange(e.target.value as ProviderKind)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold normal-case text-slate-800 focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-200"
              >
                {AI_PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </label>

            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              API Key
              <div className="relative mt-1">
                <input
                  aria-label="API Key"
                  data-testid="ai-key-input"
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={preset.keyPlaceholder}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-2.5 pr-8 text-xs font-mono normal-case text-slate-800 focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-200"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </label>

            {hasUrl && (
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 sm:col-span-2">
                {provider === 'argus' ? 'Address (keep this one when it runs on this computer)' : 'Custom API Endpoint URL'}
                <input
                  aria-label="Custom Endpoint URL"
                  data-testid="ai-url-input"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.example.com/v1/chat/completions"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-mono normal-case text-slate-800 focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-200"
                />
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-slate-700">
              <span>Use it for</span>
              <label className={`inline-flex items-center gap-2 ${hearingModel(provider) ? 'cursor-pointer' : 'cursor-not-allowed text-slate-400'}`}
                title={hearingModel(provider) ? undefined : `${preset.shortName} cannot turn a voice into text`}>
                <input type="checkbox" disabled={!hearingModel(provider)} checked={useForMic && !!hearingModel(provider)} onChange={(e) => setUseForMic(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-400" />
                Microphone
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-400" />
                Answers
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={testing}
                onClick={() => void handleTestDraft()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {testing && <Loader2 size={13} className="animate-spin" />}
                Test
              </button>
              <button
                type="button"
                data-testid="link-api-submit"
                disabled={linking || testing || saving}
                onClick={() => void handleLink()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-sky-500 to-blue-600 px-3.5 text-xs font-semibold text-white hover:from-sky-600 hover:to-blue-700 disabled:opacity-60"
              >
                {linking ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                {linking ? 'Checking…' : shared ? 'Link for everyone' : 'Link API'}
              </button>
            </div>
          </div>
        </section>}

        {/* Linked APIs: the keys. Which one does what is chosen above. */}
        {cfg.providers.length > 0 && <section className="space-y-2">
          <h3 className="text-[13px] font-semibold text-slate-900">Linked APIs ({cfg.providers.length})</h3>

          <div className="space-y-1.5">
            {cfg.providers.map((item) => {
              const p = presetFor(item.provider);
              const isDef = cfg.defaultId === item.id;
              const isMic = cfg.micId === item.id;
              return (
                <div
                  key={item.id}
                  data-testid={`ai-provider-row-${item.id}`}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition ${
                    'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                      <Key size={14} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-bold text-slate-800">{item.label}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">{p.shortName}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">{item.model}</span>
                        {isMic && <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700"><Mic size={9} /> Microphone</span>}
                        {isDef && <span data-testid="active-default-badge" className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700"><MessageSquareText size={9} /> Answers</span>}
                      </div>
                      <p className="font-mono text-[11px] text-slate-500">
                        Key: {item.masked || maskKey(item.apiKey)}{item.baseUrl ? ` · ${item.baseUrl}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {item.provider === 'argus' && (
                      <button type="button" data-testid="open-train" onClick={() => setTrain(true)} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-100">
                        <GraduationCap size={12} /> Train
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={testingId === item.id}
                      onClick={() => void handleTestSaved(item.id)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {testingId === item.id ? 'Testing…' : 'Test'}
                    </button>
                    {canEdit && <button
                      type="button"
                      aria-label={`Remove ${item.label}`}
                      disabled={saving}
                      onClick={() => remove(item.id, item.label)}
                      className="rounded-lg border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50"
                      title="Remove linked API"
                    >
                      <Trash2 size={13} />
                    </button>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>}
      </div>
      {train && <TrainAiModal onClose={() => setTrain(false)} />}
    </Modal>
  );
}
