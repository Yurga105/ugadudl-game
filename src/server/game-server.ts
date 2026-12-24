import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { MAX_CANVAS_PACKETS_PER_SECOND, type Durations } from '../shared/game';
import { createRoomCode } from '../shared/room-code';
import type {
  Ack,
  ChatSendPayload,
  JoinRoomData,
  ResumeRoomData,
  SelectWordPayload,
  StrokeBeginPayload,
  StrokePointsPayload,
} from '../shared/types';
import { CLIENT_EVENTS, SERVER_EVENTS } from '../shared/types';
import { GameRoom, type InternalPlayer, type RoomResult } from './room';

interface SocketData {
  playerId?: string;
  roomCode?: string;
  suppressDisconnect?: boolean;
}

export interface GameServerOptions {
  durations?: Partial<Durations>;
  roundsPerPlayer?: number;
}

export interface RunningGameServer {
  io: Server;
  rooms: Map<string, GameRoom>;
  close(): Promise<void>;
}

type AckCallback = (response: Ack<unknown>) => void;

type SocketAck<T> = (response: Ack<T>) => void;

function toAck<T>(result: RoomResult<T>): Ack<T> {
  return result.ok ? { ok: true, data: result.data } : { ok: false, error: { code: result.code, message: result.message } };
}

function readAck<T>(callback: unknown): SocketAck<T> | null {
  return typeof callback === 'function' ? (callback as SocketAck<T>) : null;
}

export function attachGameServer(httpServer: HttpServer, options: GameServerOptions = {}): RunningGameServer {
  const io = new Server(httpServer, {
    cors: { origin: true },
    maxHttpBufferSize: 64 * 1024,
    serveClient: false,
  });
  const rooms = new Map<string, GameRoom>();
  const roomCleanupTimers = new Map<string, NodeJS.Timeout>();
  const packetWindows = new Map<string, { resetAt: number; count: number }>();

  function createRoom(): { room: GameRoom; code: string } {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const code = createRoomCode();
      if (!rooms.has(code)) {
        let room!: GameRoom;
        const sink = {
          broadcast(event: string, payload: unknown) {
            io.to(code).emit(event, payload);
          },
          sendTo(playerId: string, event: string, payload: unknown) {
            const player = room.getPlayer(playerId);
            if (player?.connected) io.to(player.socketId).emit(event, payload);
          },
          stateChanged(_includeDetails: boolean) {
            io.to(code).emit(SERVER_EVENTS.roomState, room.getPublicState(true));
          },
        };
        room = new GameRoom({ code, sink, durations: options.durations, roundsPerPlayer: options.roundsPerPlayer });
        rooms.set(code, room);
        return { room, code };
      }
    }
    throw new Error('Не удалось создать код комнаты');
  }

  function allowPacket(playerId: string): boolean {
    const now = Date.now();
    const current = packetWindows.get(playerId);
    if (!current || current.resetAt <= now) {
      packetWindows.set(playerId, { resetAt: now + 1000, count: 1 });
      return true;
    }
    current.count += 1;
    return current.count <= MAX_CANVAS_PACKETS_PER_SECOND;
  }

  function scheduleRoomCleanup(room: GameRoom): void {
    if (roomCleanupTimers.has(room.code)) return;
    const timer = setTimeout(() => {
      roomCleanupTimers.delete(room.code);
      if (room.isEmpty) {
        room.dispose();
        rooms.delete(room.code);
      }
    }, 5_000);
    timer.unref();
    roomCleanupTimers.set(room.code, timer);
  }

  function roomAndPlayer(socket: Socket): { room: GameRoom; player: InternalPlayer } | null {
    if (!socket.data.roomCode || !socket.data.playerId) return null;
    const room = rooms.get(socket.data.roomCode);
    const player = room?.getPlayer(socket.data.playerId);
    return room && player ? { room, player } : null;
  }

  function finish<T>(callback: unknown, result: RoomResult<T>): void {
    readAck<T>(callback)?.(toAck(result));
  }

  io.on('connection', (socket: Socket) => {
    socket.on(CLIENT_EVENTS.createRoom, (payload: { nickname?: unknown }, callback?: AckCallback) => {
      try {
        if (typeof payload?.nickname !== 'string') {
          readAck(callback)?.({ ok: false, error: { code: 'INVALID_NICKNAME', message: 'Введите никнейм' } });
          return;
        }
        const { room, code } = createRoom();
        const result = room.addPlayer(payload.nickname, socket.id);
        if (!result.ok) {
          room.dispose();
          rooms.delete(code);
          finish(callback, result);
          return;
        }
        socket.data.playerId = result.data.playerId;
        socket.data.roomCode = code;
        void socket.join(code);
        const response: Ack<JoinRoomData> = {
          ok: true,
          data: {
            room: room.getViewerState(result.data.playerId),
            playerId: result.data.playerId,
            sessionToken: result.data.sessionToken,
          },
        };
        readAck<JoinRoomData>(callback)?.(response);
      } catch (error) {
        readAck(callback)?.({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'Сервер недоступен' } });
        console.error('Socket error:', error instanceof Error ? error.message : error);
      }
    });

    socket.on(CLIENT_EVENTS.joinRoom, (payload: { nickname?: unknown; code?: unknown }, callback?: AckCallback) => {
      try {
        if (typeof payload?.nickname !== 'string' || typeof payload?.code !== 'string') {
          readAck(callback)?.({ ok: false, error: { code: 'INVALID_INPUT', message: 'Введите никнейм и код комнаты' } });
          return;
        }
        const code = payload.code.trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          readAck(callback)?.({ ok: false, error: { code: 'ROOM_NOT_FOUND', message: 'Комната не найдена' } });
          return;
        }
        const result = room.addPlayer(payload.nickname, socket.id);
        if (!result.ok) {
          finish(callback, result);
          return;
        }
        socket.data.playerId = result.data.playerId;
        socket.data.roomCode = code;
        void socket.join(code);
        const response: Ack<JoinRoomData> = {
          ok: true,
          data: {
            room: room.getViewerState(result.data.playerId),
            playerId: result.data.playerId,
            sessionToken: result.data.sessionToken,
          },
        };
        readAck<JoinRoomData>(callback)?.(response);
      } catch (error) {
        readAck(callback)?.({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'Сервер недоступен' } });
        console.error('Socket error:', error instanceof Error ? error.message : error);
      }
    });

    socket.on(CLIENT_EVENTS.resume, (payload: { sessionToken?: unknown }, callback?: AckCallback) => {
      try {
        if (typeof payload?.sessionToken !== 'string') {
          readAck(callback)?.({ ok: false, error: { code: 'SESSION_NOT_FOUND', message: 'Сессия не найдена' } });
          return;
        }
        for (const room of rooms.values()) {
          const player = room.findByToken(payload.sessionToken);
          if (!player) continue;
          const previousSocket = player.connected ? io.sockets.sockets.get(player.socketId) : undefined;
          if (previousSocket && previousSocket.id !== socket.id) {
            previousSocket.data.suppressDisconnect = true;
            previousSocket.disconnect(true);
          }
          const viewerState = room.resumePlayer(player, socket.id);
          socket.data.playerId = player.playerId;
          socket.data.roomCode = room.code;
          void socket.join(room.code);
          const response: Ack<ResumeRoomData> = {
            ok: true,
            data: { room: viewerState, playerId: player.playerId },
          };
          readAck<ResumeRoomData>(callback)?.(response);
          return;
        }
        readAck(callback)?.({ ok: false, error: { code: 'SESSION_NOT_FOUND', message: 'Сессия не найдена' } });
      } catch (error) {
        readAck(callback)?.({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'Сервер недоступен' } });
        console.error('Socket error:', error instanceof Error ? error.message : error);
      }
    });

    socket.on(CLIENT_EVENTS.leaveRoom, (callback?: AckCallback) => {
      const context = roomAndPlayer(socket);
      if (!context) {
        readAck(callback)?.({ ok: false, error: { code: 'PLAYER_NOT_FOUND', message: 'Игрок не найден' } });
        return;
      }
      const result = context.room.disconnectPlayer(context.player.playerId);
      socket.data.playerId = undefined;
      socket.data.roomCode = undefined;
      void socket.leave(context.room.code);
      if (context.room.isEmpty) scheduleRoomCleanup(context.room);
      finish(callback, result);
    });

    socket.on(CLIENT_EVENTS.startGame, (callback?: AckCallback) => {
      const context = roomAndPlayer(socket);
      if (!context) {
        readAck(callback)?.({ ok: false, error: { code: 'PLAYER_NOT_FOUND', message: 'Игрок не найден' } });
        return;
      }
      finish(callback, context.room.startMatch(context.player.playerId));
    });

    socket.on(CLIENT_EVENTS.playAgain, (callback?: AckCallback) => {
      const context = roomAndPlayer(socket);
      if (!context) {
        readAck(callback)?.({ ok: false, error: { code: 'PLAYER_NOT_FOUND', message: 'Игрок не найден' } });
        return;
      }
      finish(callback, context.room.startMatch(context.player.playerId));
    });

    socket.on(CLIENT_EVENTS.returnLobby, (callback?: AckCallback) => {
      const context = roomAndPlayer(socket);
      if (!context) {
        readAck(callback)?.({ ok: false, error: { code: 'PLAYER_NOT_FOUND', message: 'Игрок не найден' } });
        return;
      }
      finish(callback, context.room.returnToLobby(context.player.playerId));
    });

    socket.on(CLIENT_EVENTS.selectWord, (payload: SelectWordPayload, callback?: AckCallback) => {
      const context = roomAndPlayer(socket);
      if (!context) {
        readAck(callback)?.({ ok: false, error: { code: 'PLAYER_NOT_FOUND', message: 'Игрок не найден' } });
        return;
      }
      finish(callback, context.room.chooseWord(context.player.playerId, String(payload?.wordId ?? '')));
    });


    socket.on(CLIENT_EVENTS.sendChat, (payload: ChatSendPayload, callback?: AckCallback) => {
      const context = roomAndPlayer(socket);
      if (!context) {
        readAck(callback)?.({ ok: false, error: { code: 'PLAYER_NOT_FOUND', message: 'Игрок не найден' } });
        return;
      }
      finish(callback, context.room.sendChat(context.player.playerId, String(payload?.text ?? '')));
    });

    socket.on(CLIENT_EVENTS.beginStroke, (payload: StrokeBeginPayload, callback?: AckCallback) => {
      try {
        if (!payload || typeof payload !== 'object' || !Array.isArray(payload.points)) {
          readAck(callback)?.({ ok: false, error: { code: 'INVALID_INPUT', message: 'Некорректные данные штриха' } });
          return;
        }
        const context = roomAndPlayer(socket);
        if (!context) {
          readAck(callback)?.({ ok: false, error: { code: 'PLAYER_NOT_FOUND', message: 'Игрок не найден' } });
          return;
        }
        if (!allowPacket(context.player.playerId)) {
          readAck(callback)?.({ ok: false, error: { code: 'RATE_LIMITED', message: 'Слишком частые данные холста' } });
          return;
        }
        finish(callback, context.room.beginStroke(context.player.playerId, payload));
      } catch (error) {
        console.error('Ошибка обработки canvas:begin', error);
        readAck(callback)?.({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'Не удалось обработать данные холста' } });
      }
    });

    socket.on(CLIENT_EVENTS.strokePoints, (payload: StrokePointsPayload, callback?: AckCallback) => {
      try {
        if (!payload || typeof payload !== 'object' || !Array.isArray(payload.points)) {
          readAck(callback)?.({ ok: false, error: { code: 'INVALID_INPUT', message: 'Некорректные данные штриха' } });
          return;
        }
        const context = roomAndPlayer(socket);
        if (!context) {
          readAck(callback)?.({ ok: false, error: { code: 'PLAYER_NOT_FOUND', message: 'Игрок не найден' } });
          return;
        }
        if (!allowPacket(context.player.playerId)) {
          readAck(callback)?.({ ok: false, error: { code: 'RATE_LIMITED', message: 'Слишком частые данные холста' } });
          return;
        }
        finish(callback, context.room.appendStrokePoints(context.player.playerId, payload));
      } catch (error) {
        console.error('Ошибка обработки canvas:points', error);
        readAck(callback)?.({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'Не удалось обработать данные холста' } });
      }
    });

    socket.on(CLIENT_EVENTS.undoStroke, (callback?: AckCallback) => {
      const context = roomAndPlayer(socket);
      if (!context) {
        readAck(callback)?.({ ok: false, error: { code: 'PLAYER_NOT_FOUND', message: 'Игрок не найден' } });
        return;
      }
      finish(callback, context.room.undoStroke(context.player.playerId));
    });

    socket.on(CLIENT_EVENTS.clearCanvas, (callback?: AckCallback) => {
      const context = roomAndPlayer(socket);
      if (!context) {
        readAck(callback)?.({ ok: false, error: { code: 'PLAYER_NOT_FOUND', message: 'Игрок не найден' } });
        return;
      }
      finish(callback, context.room.clearCanvas(context.player.playerId));
    });

    socket.on('disconnect', () => {
      if (socket.data.suppressDisconnect) return;
      for (const room of rooms.values()) {
        const player = room.findBySocketId(socket.id);
        if (!player) continue;
        room.disconnectPlayer(player.playerId);
        socket.data.playerId = undefined;
        socket.data.roomCode = undefined;
        if (room.isEmpty) scheduleRoomCleanup(room);
        return;
      }
    });
  });

  const cleanupInterval = setInterval(() => {
    for (const room of rooms.values()) {
      if (room.isEmpty) scheduleRoomCleanup(room);
    }
  }, 30_000);
  cleanupInterval.unref();

  async function close(): Promise<void> {
    clearInterval(cleanupInterval);
    for (const timer of roomCleanupTimers.values()) clearTimeout(timer);
    roomCleanupTimers.clear();
    for (const room of rooms.values()) room.dispose();
    rooms.clear();
    packetWindows.clear();
    await new Promise<void>((resolve) => io.close(() => resolve()));
  }

  return { io, rooms, close };
}
