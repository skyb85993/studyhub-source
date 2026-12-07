/**
 * 단축키 일람 다이얼로그 (Ctrl+/)
 */
import { useEffect, useState } from 'react';
import { Strings } from '@/lib/strings';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [globalShortcut, setGlobalShortcut] = useState('Alt+Space');
  useEffect(() => {
    if (!open) return;
    window.studyhub?.system?.getStatus().then((s) => setGlobalShortcut(s.globalShortcut)).catch(() => undefined);
  }, [open]);
  const items = Strings.shortcuts.items.map((item) =>
    item.description.includes('빠른 검색') ? { ...item, keys: globalShortcut } : item,
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{Strings.shortcuts.title}</DialogTitle>
          <DialogDescription className="sr-only">{Strings.shortcuts.title}</DialogDescription>
        </DialogHeader>
        <ul className="divide-y divide-[var(--sh-border)]">
          {items.map((item) => (
            <li key={item.keys} className="flex items-center justify-between gap-4 py-2 text-sm">
              <span className="text-[var(--sh-text-muted)]">{item.description}</span>
              <kbd className="rounded-md border border-[var(--sh-border-strong)] bg-[var(--sh-surface-2)] px-2 py-0.5 font-mono text-[11px] text-[var(--sh-text)]">
                {item.keys}
              </kbd>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {Strings.shortcuts.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
