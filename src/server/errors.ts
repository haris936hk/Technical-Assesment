export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function badRequest(message: string): never {
  throw new ApiError(400, 'invalid_request', message);
}
