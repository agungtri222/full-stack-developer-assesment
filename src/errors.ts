export class InputError extends Error {
  constructor(readonly details: string[]) {
    super("Invalid request");
  }
}

export class GenerationError extends Error {
  constructor(readonly code: string, message: string, readonly httpStatus = 502) {
    super(message);
  }
}
