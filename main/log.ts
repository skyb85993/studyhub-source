import { maskLogLine } from './redact';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';
type Details = Record<string, string | number | boolean>;
type WriteDiagnostic = (code: string, message: string, details?: Details) => void;

export type Logger = Record<LogLevel, WriteDiagnostic>;

const levels: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger({ level = 'warn' }: { level?: LogLevel } = {}): Logger {
  const write = (at: LogLevel): WriteDiagnostic => (code, message, details) => {
    if (levels[at] < levels[level]) return;
    const context = details
      ? Object.fromEntries(Object.entries(details).map(([key, value]) => [
          key,
          typeof value === 'string' ? maskLogLine(value) : value,
        ]))
      : undefined;
    const line = `[StudyHub] ${maskLogLine(code)}: ${maskLogLine(message)}`;
    if (context) console[at](line, context);
    else console[at](line);
  };

  return { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error') };
}
