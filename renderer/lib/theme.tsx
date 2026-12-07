/**
 * StudyHub 테마: 다크 / 라이트 / 시스템 따라가기.
 * - 시스템 모드에서는 OS 선호(prefers-color-scheme)를 따르고, OS 변경 시 실시간 반영.
 * - 선호의 권위 저장소는 SQLite settings 테이블(GOAL-2-1). localStorage는 첫 페인트용
 *   임시 캐시로만 쓰고, DB 로드 후 DB 값으로 확정한다 (레거시 localStorage는 1회 이관, 미삭제).
 * - SSR 없음. documentElement의 data-theme 속성으로 적용.
 */
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { isThemePreference, type ThemePreference } from '../../shared/settings';

export type { ThemePreference };

export type ResolvedTheme = 'dark' | 'light';

const STORAGE_KEY = 'studyhub.theme';

export function resolveTheme(preference: ThemePreference, systemDark: boolean): ResolvedTheme {
  if (preference === 'system') return systemDark ? 'dark' : 'light';
  return preference;
}

export function readStoredPreference(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'dark' || raw === 'light' || raw === 'system') return raw;
  } catch {
    // 저장소 접근 불가 시 기본값 사용
  }
  return 'system';
}

function applyResolvedTheme(resolved: ResolvedTheme) {
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
}

const ThemeContext = createContext<{
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
} | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<ThemePreference>(() => readStoredPreference());
  const [systemDark, setSystemDark] = useState<boolean>(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  // DB 로드(또는 실패/브리지 부재) 전에는 저장하지 않는다 — 임시 캐시가 DB를 덮어쓰는 것을 방지
  const persistReady = useRef(false);

  const resolved = resolveTheme(preference, systemDark);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  // 1회 로드: 레거시 localStorage를 DB로 이관(멱등)하고, DB 값을 권위로 확정한다.
  useEffect(() => {
    let cancelled = false;
    const api = window.studyhub?.settings;
    if (!api) {
      persistReady.current = true;
      return;
    }
    void (async () => {
      try {
        let legacy: ThemePreference | undefined;
        try {
          const raw = window.localStorage.getItem(STORAGE_KEY);
          if (isThemePreference(raw)) legacy = raw;
        } catch {
          // localStorage 접근 불가 시 이관 생략
        }
        if (legacy) {
          await api.migrateLegacy({ theme: legacy });
        }
        const settings = await api.getAll();
        if (cancelled) return;
        setPreference(settings.theme);
        try {
          window.localStorage.setItem(STORAGE_KEY, settings.theme);
        } catch {
          // 캐시 저장 실패는 무시
        }
      } catch (error) {
        console.warn('[StudyHub] 테마 설정을 불러오지 못했습니다. 현재 값을 유지합니다.', error);
      } finally {
        persistReady.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 첫 페인트 전에 적용해 테마 깜빡임을 방지한다.
  useLayoutEffect(() => {
    applyResolvedTheme(resolved);
  }, [resolved]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      // 저장소 접근 불가 시 기본값 사용
    }
    if (!persistReady.current) return;
    void window.studyhub?.settings?.set('theme', preference).catch((error) => {
      console.warn('[StudyHub] 테마 저장 실패:', error);
    });
  }, [preference]);

  return (
    <ThemeContext.Provider value={{ preference, resolved, setPreference }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme은 ThemeProvider 안에서만 사용할 수 있습니다.');
  return context;
}
