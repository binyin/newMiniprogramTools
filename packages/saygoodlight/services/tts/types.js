"use strict";
// services/tts/types.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.TTSError = void 0;
class TTSError extends Error {
    constructor(provider, code, message, retryable, httpStatus, cause) {
        super(message);
        this.provider = provider;
        this.code = code;
        this.retryable = retryable;
        this.httpStatus = httpStatus;
        this.cause = cause;
        this.name = 'TTSError';
    }
}
exports.TTSError = TTSError;
