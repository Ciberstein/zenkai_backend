class AppError extends Error {
  // `code` es opcional: un texto estable (p. ej. "PIN_WRONG") para que el cliente distinga casos
  // que comparten estado HTTP sin depender del mensaje.
  constructor(message, statusCode, code) {
    super(message);
    this.statusCode = statusCode;
    this.status = `${statusCode}`.startsWith("4") ? "error" : "fail";
    this.isOperational = true;
    if (code) this.code = code;

    Error.captureStackTrace(this, this.constructor);
  }
}

module.exports = AppError;
