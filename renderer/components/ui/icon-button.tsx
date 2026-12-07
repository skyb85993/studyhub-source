import * as React from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * 아이콘만 있는 버튼. aria-label 필수 (한국어).
 * React 19: ref는 prop으로 전달한다.
 */
export type IconButtonProps = React.ComponentProps<typeof Button> & {
  'aria-label': string;
  ref?: React.Ref<HTMLButtonElement>;
};

export function IconButton({ className, size = 'icon', variant = 'ghost', ref, ...props }: IconButtonProps) {
  return <Button ref={ref} size={size} variant={variant} className={cn(className)} {...props} />;
}
