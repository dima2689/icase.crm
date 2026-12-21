export interface SentryEvent {
  event_id?: string;
  message?: string;
  level?: string;
  environment?: string;
  release?: string;
  user?: Record<string, unknown> | null;
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
  contexts?: Record<string, Record<string, unknown>>;
  request?: {
    url?: string;
    method?: string;
    headers?: Record<string, string>;
    query_string?: string;
    data?: unknown;
    cookies?: Record<string, string> | string;
  };
  breadcrumbs?: Array<Record<string, unknown>>;
  exception?: {
    values?: Array<{
      type?: string;
      value?: string;
      stacktrace?: { frames?: Array<Record<string, unknown>> };
    }>;
  };
  [key: string]: unknown;
}

export interface EdgeSentryOptions {
  dsn?: string;
  environment?: string;
  release?: string;
  tracesSampleRate?: number;
  fetch?: typeof fetch;
  transport?: (options: { url: string; recordDroppedEvent: (...args: unknown[]) => void }) => {
    send(envelope: unknown): Promise<{ statusCode?: number; headers?: Record<string, string | null> }>;
    flush(timeout?: number): Promise<boolean>;
  };
  beforeSend?: (event: SentryEvent) => SentryEvent | null;
}

export interface SentryScope {
  setTag(key: string, value: string): this;
  setTags(tags: Record<string, string>): this;
  setExtra(key: string, value: unknown): this;
  setExtras(extras: Record<string, unknown>): this;
  setUser(user: Record<string, unknown> | null): this;
  setContext(name: string, context: Record<string, unknown> | null): this;
}

export interface SentryClient {
  flush(timeout?: number): Promise<boolean>;
  close(timeout?: number): Promise<boolean>;
}

export declare function initEdgeSentry(options?: EdgeSentryOptions): SentryClient | null;
export declare function captureException(exception: unknown): string;
export declare function captureMessage(message: string, level?: string): string;
export declare function withScope<T>(callback: (scope: SentryScope) => T): T;
export declare function getClient(): SentryClient | undefined;
export declare function makeDsn(dsn: string): Record<string, unknown> | undefined;
