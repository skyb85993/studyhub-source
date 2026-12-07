import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { Plus, Server } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AI_PROVIDER_DEFAULT_URLS, AI_PROVIDER_LABELS, AI_PROVIDER_TYPES,
  type AIModel, type AIProviderConfig, type AIProviderType,
} from '../../../shared/ai';

type Draft = {
  id?: string;
  type: AIProviderType;
  label: string;
  baseUrl: string;
  apiKey: string;
  manualModels: string;
  chat: string;
  embedding: string;
  reasoning: string;
  enabled: boolean;
};

const newDraft: Draft = {
  type: 'lmstudio', label: '', baseUrl: AI_PROVIDER_DEFAULT_URLS.lmstudio, apiKey: '',
  manualModels: '', chat: '', embedding: '', reasoning: '', enabled: true,
};
const field = 'block min-w-0 text-xs font-medium text-[var(--sh-text-muted)]';
const select = 'mt-1 h-9 w-full min-w-0 rounded-md border border-input bg-[var(--sh-surface)] px-2 text-sm text-foreground';
const summary = 'cursor-pointer rounded-sm py-2 text-sm font-medium text-[var(--sh-text-muted)] hover:text-foreground';

function needsVisibleApiKey(type: AIProviderType) {
  return type !== 'lmstudio' && type !== 'ollama' && type !== 'openai-compatible';
}

export function AISettingsPanel() {
  const api = window.studyhub?.ai;
  const settings = window.studyhub?.settings;
  const formId = useId();
  const [providers, setProviders] = useState<AIProviderConfig[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [localOnly, setLocalOnly] = useState(true);
  const [allowLan, setAllowLan] = useState(false);
  const [embeddingModel, setEmbeddingModel] = useState('bge-m3');
  const [savedEmbeddingModel, setSavedEmbeddingModel] = useState('bge-m3');
  const [models, setModels] = useState<AIModel[] | null>(null);
  const [busy, setBusy] = useState<'save' | 'models' | 'remove' | null>(null);
  const [savingPreference, setSavingPreference] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const reload = useCallback(async () => {
    if (!api) { setLoading(false); return; }
    setLoading(true);
    try {
      const [list, preferences] = await Promise.all([api.listProviders(), settings?.getAll()]);
      setProviders(list.items);
      if (preferences) {
        const embedding = preferences.aiEmbeddingModel || 'bge-m3';
        setLocalOnly(preferences.aiLocalOnly);
        setAllowLan(preferences.aiAllowLan);
        setEmbeddingModel(embedding);
        setSavedEmbeddingModel(embedding);
      }
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [api, settings]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void reload(); }, [reload]);

  const selected = providers.find((provider) => provider.id === draft?.id);
  const changedConnection = Boolean(selected && draft && (
    draft.type !== selected.type || draft.baseUrl.trim() !== selected.baseUrl || draft.apiKey.trim()
  ));

  const edit = (provider?: AIProviderConfig) => {
    setModels(null);
    setConfirmRemove(false);
    setDraft(provider ? {
      id: provider.id, type: provider.type, label: provider.label,
      baseUrl: provider.baseUrl, apiKey: '', manualModels: provider.manualModelIds.join(', '),
      chat: provider.taskModels.chat ?? '', embedding: provider.taskModels.embedding ?? '',
      reasoning: provider.taskModels.reasoning ?? '', enabled: provider.enabled,
    } : newDraft);
  };

  const changeDraft = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((current) => current ? { ...current, [key]: value } : current);
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!api || !draft || busy) return;
    setBusy('save');
    try {
      const key = draft.apiKey.trim();
      const baseUrl = draft.baseUrl.trim();
      const { id } = await api.saveProvider({
        id: draft.id,
        type: draft.type,
        label: draft.label.trim() || AI_PROVIDER_LABELS[draft.type],
        baseUrl,
        manualModelIds: [...new Set(draft.manualModels.split(',').map((model) => model.trim()).filter(Boolean))],
        taskModels: {
          chat: draft.chat.trim() || null,
          embedding: draft.embedding.trim() || null,
          reasoning: draft.reasoning.trim() || null,
        },
        enabled: draft.enabled,
        ...(key ? { apiKey: key } : {}),
        ...(selected?.hasKey && !key && (draft.type !== selected.type || baseUrl !== selected.baseUrl)
          ? { clearKey: true } : {}),
      });
      setDraft(draft.id ? null : { ...draft, id, apiKey: '' });
      try {
        const { items } = await api.listProviders();
        setProviders(items);
      } catch {
        toast.error('설정은 저장되었습니다. 공급자 목록을 다시 불러와 주세요.');
        return;
      }
      toast.success('AI 공급자 설정을 저장했습니다.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '공급자 설정을 저장하지 못했습니다.');
    } finally {
      setBusy(null);
    }
  };

  const loadModels = async () => {
    if (!api || !draft?.id || busy || changedConnection) return;
    setBusy('models');
    try {
      const result = await api.listModels(draft.id);
      setModels(result.items);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '모델 목록을 불러오지 못했습니다.');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!api || !draft?.id || busy) return;
    setBusy('remove');
    try {
      await api.removeProvider(draft.id);
      setProviders((items) => items.filter((provider) => provider.id !== draft.id));
      setDraft(null);
      toast.success('AI 공급자를 삭제했습니다.');
    } catch {
      toast.error('AI 공급자를 삭제하지 못했습니다.');
    } finally {
      setBusy(null);
    }
  };

  const savePreference = async (
    key: 'aiLocalOnly' | 'aiAllowLan' | 'aiEmbeddingModel',
    value: boolean | string,
  ) => {
    if (!settings || savingPreference) return;
    setSavingPreference(true);
    try {
      await settings.set(key, value);
      if (key === 'aiLocalOnly') setLocalOnly(value === true);
      if (key === 'aiAllowLan') setAllowLan(value === true);
      if (key === 'aiEmbeddingModel' && typeof value === 'string') {
        setSavedEmbeddingModel(value);
        toast.success('검색용 임베딩 모델을 저장했습니다.');
      }
    } catch {
      toast.error('AI 환경설정을 저장하지 못했습니다.');
    } finally {
      setSavingPreference(false);
    }
  };

  if (!api) return <p className="text-sm text-[var(--sh-text-muted)]">AI 설정을 사용할 수 없습니다.</p>;
  if (loading) return <p role="status" className="text-sm text-[var(--sh-text-muted)]">AI 설정을 불러오는 중…</p>;
  if (loadError) return (
    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
      AI 설정을 불러오지 못했습니다.
      <Button variant="outline" size="sm" onClick={() => void reload()}>다시 시도</Button>
    </div>
  );

  const formFields = draft && {
    provider: (
      <label className={field}>공급자
        <select value={draft.type} className={select} onChange={(event) => {
          const type = event.target.value as AIProviderType;
          setDraft({ ...draft, type, apiKey: '', baseUrl: AI_PROVIDER_DEFAULT_URLS[type] });
        }}>
          {AI_PROVIDER_TYPES.map((type) => <option key={type} value={type}>{AI_PROVIDER_LABELS[type]}</option>)}
        </select>
      </label>
    ),
    server: (
      <label className={field}>서버 주소
        <Input className="mt-1" type="url" required value={draft.baseUrl}
          onChange={(event) => changeDraft('baseUrl', event.target.value)} />
      </label>
    ),
    apiKey: (
      <label className={field}>
        API 키
        <Input type="password" autoComplete="off" className="mt-1" value={draft.apiKey}
          placeholder={selected?.hasKey ? '키가 저장되어 있습니다' : undefined}
          onChange={(event) => changeDraft('apiKey', event.target.value)} />
      </label>
    ),
  };
  const suggestedModels = !changedConnection ? models : null;

  return (
    <div className="max-w-3xl space-y-3">
      <ul className="divide-y divide-[var(--sh-border)]" aria-label="AI 공급자">
        {providers.map((provider) => (
          <li key={provider.id} className="flex items-center gap-3 py-2.5">
            <Server className="size-4 shrink-0 text-[var(--sh-text-faint)]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="break-words text-sm font-medium">{provider.label}</div>
              <div className="break-words text-xs text-[var(--sh-text-muted)]">
                {provider.enabled ? provider.taskModels.chat || '채팅 모델 미설정' : '사용 안 함'}
              </div>
            </div>
            <Button size="sm" variant="ghost" onClick={() => draft?.id === provider.id ? setDraft(null) : edit(provider)} disabled={Boolean(busy)}
              aria-label={`${provider.label} 설정`} aria-expanded={draft?.id === provider.id} aria-controls={draft?.id === provider.id ? formId : undefined}>
              설정
            </Button>
          </li>
        ))}
      </ul>

      {draft && formFields ? (
        <form id={formId} onSubmit={(event) => void save(event)}
          className="space-y-3 rounded-lg border border-[var(--sh-border)] bg-[var(--sh-surface)] px-4 py-3">
          <h3 className="text-sm font-semibold">{draft.id ? draft.label.trim() || AI_PROVIDER_LABELS[draft.type] : '공급자 추가'}</h3>
          <fieldset disabled={Boolean(busy)} className="min-w-0 space-y-3">
            {!draft.id && formFields.provider}
            {needsVisibleApiKey(draft.type) && formFields.apiKey}
            {draft.type === 'openai-compatible' && formFields.server}

            <div className="flex flex-wrap items-end gap-2">
              <label className={`${field} min-w-48 max-w-full grow`}>기본 채팅 모델
                <Input className="mt-1" value={draft.chat} list={suggestedModels?.length ? `${formId}-models` : undefined} placeholder="모델 ID"
                  onChange={(event) => changeDraft('chat', event.target.value)} />
              </label>
              {draft.id && (
                <Button type="button" variant="outline" onClick={() => void loadModels()} disabled={changedConnection}>
                  {busy === 'models' ? '불러오는 중…' : '모델 불러오기'}
                </Button>
              )}
            </div>

            {Boolean(suggestedModels?.length) && (
              <datalist id={`${formId}-models`}>
                {suggestedModels?.map((model) => <option key={model.id} value={model.id} label={model.label} />)}
              </datalist>
            )}
            {suggestedModels && (
              <p role="status" className="text-xs text-[var(--sh-text-muted)]">
                {suggestedModels.length
                  ? `채팅 모델 입력란에서 ${suggestedModels.length}개 모델을 선택할 수 있습니다.`
                  : '조회된 모델이 없습니다. 모델 ID를 직접 입력할 수 있습니다.'}
              </p>
            )}

            {selected && changedConnection && (
              <p className="text-xs text-[var(--sh-text-muted)]">
                연결 설정을 저장하면 모델을 불러올 수 있습니다.
                {selected.hasKey && !draft.apiKey.trim() && (draft.type !== selected.type || draft.baseUrl.trim() !== selected.baseUrl)
                  && ' 서버 주소나 공급자를 변경하면 기존 키가 지워집니다.'}
              </p>
            )}

            <details>
              <summary className={summary}>고급 연결·모델 설정</summary>
              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                {draft.id && formFields.provider}
                <label className={field}>표시 이름
                  <Input className="mt-1" value={draft.label} onChange={(event) => changeDraft('label', event.target.value)} />
                </label>
                {draft.type !== 'openai-compatible' && formFields.server}
                {!needsVisibleApiKey(draft.type) && formFields.apiKey}
                <label className={field}>수동 모델 ID
                  <Input className="mt-1" placeholder="쉼표로 구분" value={draft.manualModels}
                    onChange={(event) => changeDraft('manualModels', event.target.value)} />
                </label>
                <label className={field}>공급자 임베딩 모델
                  <Input className="mt-1" value={draft.embedding} onChange={(event) => changeDraft('embedding', event.target.value)} />
                </label>
                <label className={field}>추론 모델
                  <Input className="mt-1" value={draft.reasoning} onChange={(event) => changeDraft('reasoning', event.target.value)} />
                </label>
              </div>
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={draft.enabled} onChange={(event) => changeDraft('enabled', event.target.checked)} />
                공급자 사용
              </label>
              {selected && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {confirmRemove ? (
                    <>
                      <span className="text-xs text-[var(--sh-text-muted)]">이 공급자와 저장된 API 키를 삭제할까요?</span>
                      <Button type="button" size="sm" variant="destructive" onClick={() => void remove()}>삭제 확인</Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmRemove(false)}>삭제 취소</Button>
                    </>
                  ) : <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmRemove(true)}>공급자 삭제</Button>}
                </div>
              )}
            </details>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm">{busy === 'save' ? '저장 중…' : '저장'}</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>닫기</Button>
            </div>
          </fieldset>
        </form>
      ) : (
        <Button type="button" size="sm" variant={providers.length ? 'outline' : 'default'} onClick={() => edit()}>
          <Plus aria-hidden="true" /> 공급자 추가
        </Button>
      )}

      {settings && (
        <details className="border-t border-[var(--sh-border)] pt-1">
          <summary className={summary}>
            개인정보 및 검색 설정
            <span className="ml-2 text-xs font-normal">{localOnly ? '로컬 전용' : '외부 연결 허용'}</span>
          </summary>
          <fieldset disabled={savingPreference} className="space-y-3 pb-2 pt-1">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={localOnly} onChange={(event) => void savePreference('aiLocalOnly', event.target.checked)} />
              로컬 전용 모드
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={allowLan} onChange={(event) => void savePreference('aiAllowLan', event.target.checked)} />
              같은 네트워크의 AI 서버 허용
            </label>
            <div className="flex flex-wrap items-end gap-2">
              <label className={`${field} min-w-48 grow`}>검색용 임베딩 모델
                <Input className="mt-1" value={embeddingModel} onChange={(event) => setEmbeddingModel(event.target.value)} />
              </label>
              <Button type="button" variant="outline" onClick={() => void savePreference('aiEmbeddingModel', embeddingModel.trim())}
                disabled={!embeddingModel.trim() || embeddingModel.trim() === savedEmbeddingModel}>임베딩 모델 저장</Button>
            </div>
          </fieldset>
        </details>
      )}
    </div>
  );
}
