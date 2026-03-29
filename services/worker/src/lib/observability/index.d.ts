export interface ObservabilityOptions {
  url?: string;
  service?: string;
  labels?: Record<string, string>;
  flushInterval?: number;
  maxBatchSize?: number;
}

export interface LogExtra {
  [key: string]: any;
}

export class ObservabilityClient {
  constructor(options?: ObservabilityOptions);

  log(level: string, message: string | object, extra?: LogExtra): void;
  info(message: string | object, extra?: LogExtra): void;
  warn(message: string | object, extra?: LogExtra): void;
  error(message: string | object, extra?: LogExtra): void;
  debug(message: string | object, extra?: LogExtra): void;

  flush(): Promise<void>;

  metric(name: string, value: number, labels?: Record<string, string>): Promise<void>;
  increment(name: string, labels?: Record<string, string>): Promise<void>;

  trackRequest(req: any, res: any, next?: () => void): void;
  middleware(): (req: any, res: any, next: () => void) => void;
}

export function init(options?: ObservabilityOptions): ObservabilityClient;
export function getClient(): ObservabilityClient;
