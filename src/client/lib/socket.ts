import { io, type Socket } from 'socket.io-client';
import type { Ack } from '../../shared/types';

export class RequestError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'RequestError';
    this.code = code;
  }
}

export function createSocket(sessionToken: string | null): Socket {
  return io({
    auth: { sessionToken },
    transports: ['websocket', 'polling'],
    reconnectionAttempts: Infinity,
    reconnectionDelay: 500,
    reconnectionDelayMax: 4_000,
  });
}

export function request<T>(socket: Socket, event: string, payload?: unknown, timeoutMs = 6_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new RequestError('TIMEOUT', 'Сервер не ответил вовремя'));
    }, timeoutMs);

    const onAck = (error: Error | null, response: Ack<T>) => {
      window.clearTimeout(timer);
      if (error) {
        reject(new RequestError('CONNECTION', 'Соединение потеряно'));
        return;
      }
      if (response?.ok) resolve(response.data);
      else reject(new RequestError(response?.error?.code ?? 'UNKNOWN', response?.error?.message ?? 'Неизвестная ошибка'));
    };

    const emitter = socket.timeout(timeoutMs);
    if (payload === undefined) emitter.emit(event, onAck);
    else emitter.emit(event, payload, onAck);
  });
}
