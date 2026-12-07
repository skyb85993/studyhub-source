/**
 * 전역 단축키(Accelerator) 검증/정규화 (Electron 의존 없음).
 * - OS 등록 성공 여부는 Electron globalShortcut이 최종 판단하지만,
 *   형식이 잘못된 문자열이나 단일 키를 사전에 거부해 불필요한 등록 시도를 막는다.
 * - 충돌 감지는 실제 등록 시도 결과로만 판단한다 (거짓 성공 금지).
 */
export const DEFAULT_GLOBAL_SHORTCUT = 'Alt+Space';
export const MAX_ACCELERATOR_LENGTH = 64;

const MODIFIERS = new Set([
  'control',
  'ctrl',
  'alt',
  'shift',
  'super',
  'meta',
  'command',
  'cmd',
  'commandorcontrol',
  'cmdorctrl',
  'controlorcommand',
]);

const NAMED_KEYS = new Set([
  'space',
  'tab',
  'enter',
  'return',
  'escape',
  'esc',
  'backspace',
  'delete',
  'insert',
  'up',
  'down',
  'left',
  'right',
  'home',
  'end',
  'pageup',
  'pagedown',
  'plus',
  'numadd',
  'numsub',
  'nummult',
  'numdiv',
  'numdec',
]);

const MODIFIER_DISPLAY: Record<string, string> = {
  control: 'Control',
  ctrl: 'Control',
  alt: 'Alt',
  shift: 'Shift',
  super: 'Super',
  meta: 'Super',
  command: 'Command',
  cmd: 'Command',
  commandorcontrol: 'CommandOrControl',
  cmdorctrl: 'CommandOrControl',
  controlorcommand: 'CommandOrControl',
};

const KEY_DISPLAY: Record<string, string> = {
  space: 'Space',
  tab: 'Tab',
  enter: 'Enter',
  return: 'Enter',
  escape: 'Escape',
  esc: 'Escape',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  plus: 'Plus',
  numadd: 'numadd',
  numsub: 'numsub',
  nummult: 'nummult',
  numdiv: 'numdiv',
  numdec: 'numdec',
};

export type AcceleratorValidation =
  | { ok: true; value: string }
  | { ok: false; reason: string };

/**
 * 'Ctrl+Shift+K' 같은 단축키를 Electron Accelerator 표기로 정규화한다.
 * 최소 1개의 보조키와 1개의 일반 키가 필요하다 (단일 키 전역 점유 방지).
 */
export function validateAccelerator(input: unknown): AcceleratorValidation {
  if (typeof input !== 'string') {
    return { ok: false, reason: '단축키는 문자열이어야 합니다.' };
  }
  const raw = input.trim();
  if (raw.length === 0) return { ok: false, reason: '단축키가 비어 있습니다.' };
  if (raw.length > MAX_ACCELERATOR_LENGTH) {
    return { ok: false, reason: `단축키는 ${MAX_ACCELERATOR_LENGTH}자 이하여야 합니다.` };
  }
  const tokens = raw.split('+').map((token) => token.trim());
  if (tokens.some((token) => token.length === 0)) {
    return { ok: false, reason: '단축키 형식이 올바르지 않습니다.' };
  }

  const modifiers: string[] = [];
  let key: string | null = null;
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (MODIFIERS.has(lower)) {
      const normalized = MODIFIER_DISPLAY[lower];
      if (modifiers.includes(normalized)) {
        return { ok: false, reason: `보조키가 중복되었습니다: ${normalized}` };
      }
      modifiers.push(normalized);
      continue;
    }
    if (key !== null) {
      return { ok: false, reason: '일반 키는 하나만 지정할 수 있습니다.' };
    }
    if (/^[a-z]$/i.test(token)) {
      key = token.toUpperCase();
    } else if (/^[0-9]$/.test(token)) {
      key = token;
    } else if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(token)) {
      key = token.toUpperCase();
    } else if (NAMED_KEYS.has(lower)) {
      key = KEY_DISPLAY[lower] ?? token;
    } else {
      return { ok: false, reason: `지원하지 않는 키입니다: ${token}` };
    }
  }

  if (modifiers.length === 0) {
    return { ok: false, reason: 'Ctrl/Alt/Shift/Super 중 하나 이상의 보조키가 필요합니다.' };
  }
  if (key === null) {
    return { ok: false, reason: '일반 키가 필요합니다.' };
  }
  return { ok: true, value: [...modifiers, key].join('+') };
}

/** 사용자에게 보여줄 한국어 키 표기 (예: Alt+Space) */
export function formatAcceleratorForDisplay(accelerator: string): string {
  return accelerator
    .split('+')
    .map((token) => {
      const lower = token.toLowerCase();
      if (lower === 'controlorcommand' || lower === 'commandorcontrol') return 'Ctrl';
      if (lower === 'control') return 'Ctrl';
      return KEY_DISPLAY[lower] ?? MODIFIER_DISPLAY[lower] ?? token;
    })
    .join('+');
}
