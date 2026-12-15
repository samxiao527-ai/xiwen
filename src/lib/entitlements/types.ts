export type ReportCreditKind = 'single_report' | 'bundle_8_reports_90d';

export type EntitlementErrorCode =
  | 'no_credit'
  | 'grant_expired'
  | 'grant_not_found'
  | 'order_mismatch'
  | 'attempt_conflict'
  | 'reservation_released'
  | 'report_mismatch'
  | 'report_already_bound'
  | 'invalid_request_id'
  | 'invalid_reason'
  | 'invalid_kind'
  | 'invalid_credits';

const ERROR_STATUS: Record<EntitlementErrorCode, number> = {
  no_credit: 402,
  grant_expired: 402,
  grant_not_found: 402,
  order_mismatch: 409,
  attempt_conflict: 409,
  reservation_released: 409,
  report_mismatch: 409,
  report_already_bound: 409,
  invalid_request_id: 400,
  invalid_reason: 400,
  invalid_kind: 400,
  invalid_credits: 400,
};

export class EntitlementError extends Error {
  readonly code: EntitlementErrorCode;
  readonly status: number;

  constructor(code: EntitlementErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'EntitlementError';
    this.code = code;
    this.status = ERROR_STATUS[code];
  }
}

export type ReportCreditReservationStatus = 'reserved' | 'committed' | 'released';

export interface ReportCreditGrant {
  grantId: string;
  userId: string;
  orderId: string;
  kind: ReportCreditKind;
  totalCredits: number;
  reservedCredits: number;
  committedCredits: number;
  revokedCredits: number;
  remainingCredits: number;
  expiresAt: string | null;
  replayed: boolean;
}

export interface ReportCreditReservation {
  reservationId: string;
  userId: string;
  grantId: string;
  orderId: string;
  requestId: string;
  status: ReportCreditReservationStatus;
  attemptToken: string;
  reportId: string | null;
  releaseReason: string | null;
  expiresAt: string;
  replayed: boolean;
}

export interface ReportCreditBalance {
  remainingCredits: number;
  grants: ReportCreditGrant[];
}

export type ReportAccessErrorCode = 'not_found' | 'payment_required';

export class ReportAccessError extends Error {
  readonly code: ReportAccessErrorCode;

  constructor(code: ReportAccessErrorCode) {
    super(code === 'not_found' ? '报告不存在或无权访问' : '这份报告还未解锁');
    this.name = 'ReportAccessError';
    this.code = code;
  }
}
