export type FreeQaDenialCode = 'requires_report' | 'quota_exceeded' | 'budget_exceeded';

export class FreeQaDeniedError extends Error {
  readonly status: 402 | 429;
  readonly retryAfterSeconds?: number;

  constructor(readonly code: FreeQaDenialCode, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'FreeQaDeniedError';
    this.status = code === 'requires_report' ? 402 : 429;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface FreeQaReservation {
  reservationId: string;
  userId: string;
  requestId: string;
  usageDate: string;
  status: 'reserved' | 'committed' | 'released';
  attemptToken: string;
  result?: unknown;
  expiresAt: string;
  replayed: boolean;
}
