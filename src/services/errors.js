export class AppError extends Error {
  constructor(message, status = 400, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}
export const notFound = (what = 'Page') => new AppError(`${what} not found.`, 404);
export const forbidden = (msg = 'You do not have access to this.') => new AppError(msg, 403);
export const invalid = (msg) => new AppError(msg, 400);
