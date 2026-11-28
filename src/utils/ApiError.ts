export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code?: string,
    public readonly options: {
      field?: string;
      errors?: Record<string, string>;
      details?: unknown;
    } = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}
