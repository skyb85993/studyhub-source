/**
 * 개발 전용 컴포넌트 쇼케이스 — 디자인 시스템 부품을 실제 상호작용으로 점검한다.
 * 제품 기능/데이터는 포함하지 않는다.
 */
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { Inbox, MoreHorizontal, RefreshCw, Search, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Strings } from '@/lib/strings';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-[var(--sh-border)] bg-[var(--sh-surface)] p-5">
      <h2 className="text-xs font-semibold tracking-wide text-[var(--sh-text-muted)]">{title}</h2>
      <div className="mt-3 flex flex-wrap items-center gap-2">{children}</div>
    </section>
  );
}

export default function Showcase() {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const target = 72;
    const frame = window.setTimeout(() => setProgress(target), 50);
    return () => window.clearTimeout(frame);
  }, []);

  return (
    <div className="mx-auto flex w-full max-w-[980px] flex-col gap-4 px-6 py-7">
      <header className="flex items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-[var(--sh-text)]">{Strings.showcase.title}</h1>
            <Badge variant="secondary">개발 전용</Badge>
          </div>
          <p className="mt-0.5 text-xs text-[var(--sh-text-muted)]">
            {Strings.showcase.description}
          </p>
        </div>
        <Button variant="outline" asChild>
          <a href="#/">{Strings.showcase.backToApp}</a>
        </Button>
      </header>

      <Section title={Strings.showcase.buttons}>
        <Button>{Strings.showcase.demoButton}</Button>
        <Button variant="secondary">{Strings.showcase.demoButton}</Button>
        <Button variant="outline">{Strings.showcase.demoButton}</Button>
        <Button variant="ghost">{Strings.showcase.demoButton}</Button>
        <Button variant="destructive">{Strings.showcase.demoButton}</Button>
        <Button disabled>{Strings.showcase.demoButton}</Button>
        <IconButton
          aria-label="새로 고침"
          onClick={() => toast.success(Strings.showcase.toastMessage)}
        >
          <RefreshCw className="size-4" aria-hidden="true" />
        </IconButton>
      </Section>

      <Section title={Strings.showcase.inputs}>
        <div className="flex w-full max-w-xs flex-col gap-1.5">
          <Label htmlFor="showcase-name">이름</Label>
          <Input
            id="showcase-name"
            name="showcase-name"
            placeholder={Strings.showcase.inputPlaceholder}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <Select defaultValue="a">
          <SelectTrigger className="w-44" aria-label={Strings.showcase.selectPlaceholder}>
            <SelectValue placeholder={Strings.showcase.selectPlaceholder} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="a">{Strings.showcase.selectOptionA}</SelectItem>
            <SelectItem value="b">{Strings.showcase.selectOptionB}</SelectItem>
            <SelectItem value="c">{Strings.showcase.selectOptionC}</SelectItem>
          </SelectContent>
        </Select>
        <Tooltip>
          <TooltipTrigger asChild>
            <IconButton aria-label="검색">
              <Search className="size-4" aria-hidden="true" />
            </IconButton>
          </TooltipTrigger>
          <TooltipContent>{Strings.showcase.selectPlaceholder}</TooltipContent>
        </Tooltip>
      </Section>

      <Section title={Strings.showcase.dialog}>
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="outline">{Strings.showcase.showDialog}</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{Strings.showcase.dialogTitle}</DialogTitle>
              <DialogDescription>{Strings.showcase.dialogBody}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="secondary">{Strings.showcase.cancel}</Button>
              <Button>{Strings.showcase.confirm}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={Strings.showcase.menu}>
              <MoreHorizontal className="size-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => toast.success(Strings.showcase.toastMessage)}>
              {Strings.showcase.toastMessage}
            </DropdownMenuItem>
            <DropdownMenuItem>{Strings.showcase.demoButton}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Separator orientation="horizontal" className="w-full" />
      </Section>

      <Section title={Strings.showcase.states}>
        <div className="flex w-full max-w-xs flex-col gap-1.5">
          <Label htmlFor="showcase-progress">{Strings.showcase.progressLabel}</Label>
          <Progress
            id="showcase-progress"
            value={progress}
            aria-label={Strings.showcase.progressLabel}
          />
        </div>
        <Skeleton className="h-8 w-40" />
        <span className="flex items-center gap-2 text-xs text-[var(--sh-text-muted)]">
          <Spinner className="size-3.5" />
          {Strings.showcase.loadingLabel}
        </span>
      </Section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Empty className="border border-dashed border-[var(--sh-border-strong)]">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Inbox aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{Strings.showcase.emptyTitle}</EmptyTitle>
            <EmptyDescription>{Strings.showcase.emptyDescription}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm">{Strings.showcase.demoButton}</Button>
          </EmptyContent>
        </Empty>
        <Alert variant="destructive">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>{Strings.showcase.errorTitle}</AlertTitle>
          <AlertDescription>
            {Strings.showcase.errorDescription}
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => toast.info(Strings.showcase.retry)}
            >
              {Strings.showcase.retry}
            </Button>
          </AlertDescription>
        </Alert>
      </div>

      <Section title={Strings.showcase.toast}>
        <Button variant="outline" onClick={() => toast.success(Strings.showcase.toastMessage)}>
          {Strings.showcase.showToast}
        </Button>
        <motion.p
          className="text-xs text-[var(--sh-text-faint)]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.2 }}
        >
          Motion · prefers-reduced-motion 존중
        </motion.p>
      </Section>
    </div>
  );
}
