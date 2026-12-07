/**
 * 온보딩 (첫 실행 또는 설정에서 다시 보기). 오프라인, 권한 불필요.
 */
import { GraduationCap, Moon, Sun, Monitor, Search, NotebookPen, ShieldCheck } from 'lucide-react';
import { Strings } from '@/lib/strings';
import { useTheme, type ThemePreference } from '@/lib/theme';
import { useWorkspace } from '@/lib/workspace';
import { motion } from 'motion/react';
import { staggerContainer, staggerItem, useReducedMotionSafe } from '@/lib/motion';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string; icon: typeof Moon }> = [
  { value: 'dark', label: Strings.theme.dark, icon: Moon },
  { value: 'light', label: Strings.theme.light, icon: Sun },
  { value: 'system', label: Strings.theme.system, icon: Monitor },
];

const FEATURE_ICONS = [Search, NotebookPen, ShieldCheck];

export function OnboardingScreen({ onDone }: { onDone: () => void }) {
  const { preference, setPreference } = useTheme();
  const { finishOnboarding } = useWorkspace();
  const reduced = useReducedMotionSafe();

  const complete = () => {
    try {
      window.localStorage.setItem('studyhub.onboarding.done', '1');
    } catch {
      // 저장 실패해도 계속 진행
    }
    finishOnboarding();
    onDone();
  };

  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 p-8 text-center">
      <motion.div
        initial={reduced ? false : { opacity: 0, scale: 0.85, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', duration: 0.5, bounce: 0.2 }}
      >
        <GraduationCap className="size-16 text-[var(--sh-accent)]" aria-hidden="true" />
      </motion.div>
      <div className="max-w-md">
        <h1 className="text-2xl font-bold text-[var(--sh-text)]">{Strings.onboarding.title}</h1>
        <p className="mt-2 text-sm text-[var(--sh-text-muted)]">{Strings.onboarding.subtitle}</p>
      </div>

      <motion.ul
        className="grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-3"
        initial="initial"
        animate="animate"
        variants={staggerContainer(reduced)}
      >
        {Strings.onboarding.features.map((feature, index) => {
          const Icon = FEATURE_ICONS[index] ?? Search;
          return (
            <motion.li
              key={feature.title}
              variants={staggerItem(reduced)}
              whileHover={reduced ? undefined : { y: -3 }}
              className={cn(
                'flex flex-col items-start gap-2 rounded-xl border border-[var(--sh-border)] bg-[var(--sh-surface)] p-4 text-left',
                'transition-[border-color] duration-200 hover:border-[var(--sh-border-strong)]',
              )}
            >
              <Icon className="size-5 text-[var(--sh-accent)]" aria-hidden="true" />
              <p className="text-[13px] font-semibold text-[var(--sh-text)]">{feature.title}</p>
              <p className="text-xs leading-relaxed text-[var(--sh-text-muted)]">
                {feature.description}
              </p>
            </motion.li>
          );
        })}
      </motion.ul>

      <div className="flex flex-col items-center gap-3">
        <p className="text-xs font-semibold text-[var(--sh-text-muted)]">
          {Strings.onboarding.themeTitle}
        </p>
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={1}
          value={preference}
          onValueChange={(value) => {
            if (value === 'dark' || value === 'light' || value === 'system') setPreference(value);
          }}
          aria-label={Strings.theme.label}
        >
          {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
            <ToggleGroupItem key={value} value={value} aria-label={`${Strings.theme.label}: ${label}`} className="gap-2 px-4 data-[state=on]:bg-[var(--sh-accent-solid)] data-[state=on]:text-[var(--sh-on-accent)]">
              <Icon className="size-4" aria-hidden="true" />
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      <Button size="lg" autoFocus onClick={complete} className="px-10">
        {Strings.onboarding.start}
      </Button>
      <p className="max-w-sm text-[11px] text-[var(--sh-text-faint)]">{Strings.onboarding.startHint}</p>
    </div>
  );
}
