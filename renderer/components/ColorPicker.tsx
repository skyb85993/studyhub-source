/**
 * 색상 선택기 컴포넌트 (GOAL-5-2).
 * 미리 정의된 색상 팔레트와 커스텀 색상 입력을 제공한다.
 */
import { useCallback, useState } from 'react';
import { X, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function ColorPicker({
  value,
  onChange,
  colors = [
    '#6366f1', '#0ea5e9', '#22c55e', '#eab308',
    '#f97316', '#ef4444', '#ec4899', '#a855f7',
  ],
}: {
  value: string;
  onChange: (color: string) => void;
  colors?: string[];
}) {
  const [customColor, setCustomColor] = useState(value || '');

  const handleColorClick = useCallback((color: string) => {
    onChange(color);
  }, [onChange]);

  const handleCustomChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const color = e.target.value;
    setCustomColor(color);
    if (/^#[0-9a-fA-F]{6}$/.test(color)) {
      onChange(color);
    }
  }, [onChange]);

  const handleCustomBlur = useCallback(() => {
    if (/^#[0-9a-fA-F]{6}$/.test(customColor)) {
      onChange(customColor);
    } else if (!customColor) {
      onChange('');
    } else {
      setCustomColor(value || '');
    }
  }, [customColor, onChange, value]);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className={cn(
            'relative h-9 w-9 rounded-full border-2 flex items-center justify-center',
            value ? 'border-transparent' : 'border-[var(--sh-border)]'
          )}
          style={{ backgroundColor: value || 'transparent' }}
          aria-label="색상 선택"
        >
          {value && <Check className="size-4 text-white drop-shadow-sm" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-3" side="bottom" align="start">
        <div className="space-y-3">
          <div>
            <Label className="text-xs font-medium text-[var(--sh-text-muted)]">미리 정의된 색상</Label>
            <div className="mt-2 grid grid-cols-8 gap-2">
              {colors.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={cn(
                    'h-8 w-8 rounded-full border-2 transition-all',
                    value === color ? 'border-[var(--sh-text)] scale-110' : 'border-transparent hover:border-[var(--sh-border)]'
                  )}
                  style={{ backgroundColor: color }}
                  onClick={() => handleColorClick(color)}
                  aria-label={color}
                  aria-pressed={value === color}
                />
              ))}
            </div>
          </div>
          <div className="border-t border-[var(--sh-border)] pt-3">
            <Label className="text-xs font-medium text-[var(--sh-text-muted)]">커스텀 색상</Label>
            <div className="mt-2 flex items-center gap-2">
              <Input
                type="color"
                value={customColor || '#6366f1'}
                onChange={handleCustomChange}
                onBlur={handleCustomBlur}
                className="h-9 w-9 rounded-full border border-[var(--sh-border)] cursor-pointer"
                aria-label="커스텀 색상 선택"
              />
              <Input
                type="text"
                value={customColor}
                onChange={handleCustomChange}
                onBlur={handleCustomBlur}
                placeholder="#RRGGBB"
                className="flex-1 text-sm font-mono"
                aria-label="HEX 색상 코드"
                maxLength={7}
              />
              {customColor && (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => { setCustomColor(''); onChange(''); }}
                  aria-label="색상 초기화"
                >
                  <X className="size-3.5" />
                </Button>
              )}
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}