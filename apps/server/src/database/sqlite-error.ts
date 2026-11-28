import { QueryFailedError } from 'typeorm';

export function isSqliteError(error: unknown, code: string): boolean {
  return error instanceof QueryFailedError && 'code' in error.driverError && error.driverError.code === code;
}
