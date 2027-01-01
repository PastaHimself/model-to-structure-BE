export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface DiagnosticContext {
  readonly elementUuid?: string;
  readonly groupPath?: readonly string[];
  readonly jsonPath?: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface Diagnostic extends DiagnosticContext {
  readonly code: string;
  readonly message: string;
  readonly severity: DiagnosticSeverity;
}

export class M2SError extends Error {
  readonly code: string;
  readonly context: DiagnosticContext;

  constructor(code: string, message: string, context: DiagnosticContext = {}, options?: ErrorOptions) {
    super(message, options);
    this.name = 'M2SError';
    this.code = code;
    this.context = context;
  }

  toDiagnostic(): Diagnostic {
    return {
      code: this.code,
      message: this.message,
      severity: 'error',
      ...this.context,
    };
  }
}

export function diagnostic(
  severity: DiagnosticSeverity,
  code: string,
  message: string,
  context: DiagnosticContext = {},
): Diagnostic {
  return { severity, code, message, ...context };
}

export function errorCode(error: unknown): string {
  return error instanceof M2SError ? error.code : 'INTERNAL_ERROR';
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
