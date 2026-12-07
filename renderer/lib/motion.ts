/**
 * StudyHub 모션 프리셋 — 일관된 spring/전환과 reduced-motion 대응.
 * Motion(motion/react)을 사용한다.
 */
import { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';

const MOTION_EVENT = 'studyhub:motion-preference';
let appMotionReduced = false;

/** 인앱 '모션 줄이기' 설정을 반영한다 (설정 화면에서 호출). */
export function setAppMotionReduced(enabled: boolean): void {
  appMotionReduced = enabled;
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('reduce-motion', enabled);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(MOTION_EVENT));
}

export const SPRING = {
  /** 직접 조작/레이아웃 전환용 (은은한 탄성) */
  gentle: { type: 'spring' as const, duration: 0.38, bounce: 0.14 },
  /** 피드백용 (빠른 반응) */
  snappy: { type: 'spring' as const, duration: 0.24, bounce: 0.08 },
  /** 진입 시 아주 부드럽게 */
  soft: { type: 'spring' as const, duration: 0.45, bounce: 0.06 },
} as const;

export const EASE_OUT = [0.2, 0.8, 0.2, 1] as const;
export const TRANSITION = {
  fast: { duration: 0.15, ease: EASE_OUT },
  base: { duration: 0.22, ease: EASE_OUT },
} as const;

/** 화면 전환 (탭/라우트 변경) */
export function screenVariants(reduced: boolean) {
  return {
    initial: reduced ? { opacity: 0 } : { opacity: 0, y: 12 },
    animate: reduced ? { opacity: 1 } : { opacity: 1, y: 0 },
    exit: reduced ? { opacity: 0 } : { opacity: 0, y: -8 },
  };
}

/** 팝오버/오버레이 진입 */
export function scaleInVariants(reduced: boolean) {
  return {
    initial: reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 6 },
    animate: reduced ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 },
    exit: reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 4 },
  };
}

/** 목록 항목 stagger 컨테이너 */
export function staggerContainer(reduced: boolean) {
  return {
    animate: {
      transition: {
        staggerChildren: reduced ? 0 : 0.055,
        delayChildren: reduced ? 0 : 0.03,
      },
    },
  };
}

/** 목록 항목 */
export function staggerItem(reduced: boolean) {
  return {
    initial: reduced ? { opacity: 0 } : { opacity: 0, y: 14 },
    animate: reduced ? { opacity: 1 } : { opacity: 1, y: 0 },
  };
}

export function useReducedMotionSafe(): boolean {
  const systemReduced = Boolean(useReducedMotion());
  const [appReduced, setAppReduced] = useState(appMotionReduced);
  useEffect(() => {
    const sync = () => setAppReduced(appMotionReduced);
    window.addEventListener(MOTION_EVENT, sync);
    return () => window.removeEventListener(MOTION_EVENT, sync);
  }, []);
  return systemReduced || appReduced;
}
