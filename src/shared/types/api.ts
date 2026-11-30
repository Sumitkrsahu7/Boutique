/** Shared pagination metadata returned by list endpoints. */
export interface PaginationMeta {
  total?: number;
  page?: number;
  pageSize?: number;
  [key: string]: unknown;
}

/** Standard successful API JSON envelope. */
export interface ApiSuccessEnvelope<T> {
  ok: true;
  data: T;
  meta?: PaginationMeta;
}

/** Standard error API JSON envelope (strips internal SQL/stack details). */
export interface ApiErrorEnvelope {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type ApiResponseEnvelope<T> = ApiSuccessEnvelope<T> | ApiErrorEnvelope;
