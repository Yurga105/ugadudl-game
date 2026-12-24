import { createServer, type Server as HttpServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import { GUESS_SCORES, TEST_GAME_OVERRIDES } from '../../src/shared/game';
import type { Ack, JoinRoomData, PublicRoomState, WordOption } from '../../src/shared/types';
import { CLIENT_EVENTS, SERVER_EVENTS } from '../../src/shared/types';
import { createExpressApp } from '../../src/server/app';
import { attachGameServer, type RunningGameServer } from '../../src/server/game-server';

interface Client {
  socket: Socket;
  join: JoinRoomData;
  nickname: string;
}

interface Observation<T> {
  clientIndex: number;
  receivedAt: number;
  payload: T;
}

function emitWithAck<T>(socket: Socket, event: string, payload?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Таймаут события ${event}`)), 5_000);
    const callback = (error: Error | null, response: Ack<T>) => {
      clearTimeout(timer);
      if (error) reject(error);
      else if (!response) reject(new Error(`Пустой ответ сервера на ${event}`));
      else if (response.ok) resolve(response.data);
      else reject(new Error(`${response.error.code}: ${response.error.message}`));
    };
    if (payload === undefined) socket.timeout(5_000).emit(event, callback);
    else socket.timeout(5_000).emit(event, payload, callback);
  });
}

function waitForEvent<T>(
  socket: Socket,
  event: string,
  predicate: (payload: T) => boolean = () => true,
  timeoutMs = 8_000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Событие ${event} не получено`));
    }, timeoutMs);
    const handler = (payload: T) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

function waitForEventFromAny<T>(
  clients: Client[],
  event: string,
  predicate: (payload: T) => boolean = () => true,
  timeoutMs = 8_000,
): Promise<{ clientIndex: number; payload: T }> {
  return new Promise((resolve, reject) => {
    const handlers = clients.map((client, clientIndex) => {
      const handler = (payload: T) => {
        if (!predicate(payload)) return;
        cleanup();
        resolve({ clientIndex, payload });
      };
      client.socket.on(event, handler);
      return { client, handler };
    });
    const cleanup = () => {
      clearTimeout(timer);
      for (const { client, handler } of handlers) client.socket.off(event, handler);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Событие ${event} не получено ни от одного клиента`));
    }, timeoutMs);
  });
}

describe('локальный preflight шести клиентов', () => {
  let httpServer: HttpServer;
  let gameServer: RunningGameServer;
  let clients: Client[];

  beforeAll(async () => {
    httpServer = createServer(createExpressApp());
    gameServer = attachGameServer(httpServer, { durations: TEST_GAME_OVERRIDES });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const address = httpServer.address();
    if (!address || typeof address === 'string') throw new Error('Сервер не запустился');
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const sockets: Socket[] = [];
    for (let index = 0; index < 6; index += 1) {
      const socket = createClient(baseUrl, { transports: ['websocket'] });
      sockets.push(socket);
    }
    await Promise.all(sockets.map((socket) => waitForEvent(socket, 'connect')));

    const hostSocket = sockets[0];
    const hostJoin = await emitWithAck<JoinRoomData>(hostSocket, CLIENT_EVENTS.createRoom, { nickname: 'Хост' });
    clients = [{ socket: hostSocket, join: hostJoin, nickname: 'Хост' }];
    for (let index = 1; index < sockets.length; index += 1) {
      const nickname = `Игрок ${index + 1}`;
      const join = await emitWithAck<JoinRoomData>(sockets[index], CLIENT_EVENTS.joinRoom, {
        nickname,
        code: hostJoin.room.code,
      });
      clients.push({ socket: sockets[index], join, nickname });
    }
  }, 20_000);

  afterAll(async () => {
    for (const client of clients) client.socket.disconnect();
    await gameServer.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  it('проводит полный матч шести игроков и готовит rematch на 18 раундов', async () => {
    expect(clients).toHaveLength(6);
    const host = clients[0];
    const code = host.join.room.code;
    const optionsObservations: Observation<WordOption[]>[] = [];
    const secretObservations: Observation<{ word: string }>[] = [];
    const stateObservations: Observation<PublicRoomState>[] = [];

    for (const [clientIndex, client] of clients.entries()) {
      client.socket.on(SERVER_EVENTS.wordOptions, (payload: WordOption[]) => {
        optionsObservations.push({ clientIndex, receivedAt: Date.now(), payload });
      });
      client.socket.on(SERVER_EVENTS.wordSecret, (payload: { word: string }) => {
        secretObservations.push({ clientIndex, receivedAt: Date.now(), payload });
      });
      client.socket.on(SERVER_EVENTS.roomState, (payload: PublicRoomState) => {
        stateObservations.push({ clientIndex, receivedAt: Date.now(), payload });
      });
    }

    let roundStartPromise = waitForEvent<PublicRoomState>(
      host.socket,
      SERVER_EVENTS.roomState,
      (state) => state.phase === 'WORD_SELECTION' && state.roundNumber === 1 && state.drawerId !== null,
    );
    let optionsPromise = waitForEventFromAny<{ options: WordOption[]; endsAt: number }>(clients, SERVER_EVENTS.wordOptions);
    await emitWithAck(host.socket, CLIENT_EVENTS.startGame);
    const lastGuessAt = new Map<string, number>();
    const totalRounds = 18;

    for (let round = 1; round <= totalRounds; round += 1) {
      const roundState = await roundStartPromise;
      const drawerIndex = clients.findIndex((client) => client.join.playerId === roundState.drawerId);
      const drawer = clients[drawerIndex];
      const { payload: roundOptions } = await optionsPromise;
      const options = roundOptions.options;
      expect(options).toHaveLength(3);

      const secretPromise = waitForEventFromAny<{ word: string }>(
        clients,
        SERVER_EVENTS.wordSecret,
        ({ word }) => word.length > 0,
      );
      await emitWithAck(drawer.socket, CLIENT_EVENTS.selectWord, { wordId: options[0].id });
      const { payload: secret, clientIndex: secretClientIndex } = await secretPromise;
      expect(secretClientIndex).toBe(drawerIndex);

      const roundEndPromise = waitForEvent<PublicRoomState>(
        host.socket,
        SERVER_EVENTS.roomState,
        (state) => state.phase === 'ROUND_END' && state.roundNumber === round,
      );
      const guessers = clients.filter((client) => client.join.playerId !== drawer.join.playerId);
      expect(guessers).toHaveLength(5);

      for (const [guessIndex, guesser] of guessers.entries()) {
        const previousAt = lastGuessAt.get(guesser.join.playerId);
        if (previousAt) {
          const remainingMs = 650 - (Date.now() - previousAt);
          if (remainingMs > 0) await new Promise((resolve) => setTimeout(resolve, remainingMs));
        }
        lastGuessAt.set(guesser.join.playerId, Date.now());
        await expect(await emitWithAck<'correct'>(guesser.socket, CLIENT_EVENTS.sendChat, { text: secret.word })).toBe(
          'correct',
        );
        expect(GUESS_SCORES[Math.min(guessIndex, GUESS_SCORES.length - 1)]).toBeGreaterThan(0);
      }

      const roundEnd = await roundEndPromise;
      expect(roundEnd.result?.word).toBe(secret.word);
      expect(roundEnd.result?.guessed).toHaveLength(5);
      expect(roundEnd.result?.drawerDisconnected).toBe(false);
      expect(roundEnd.players.find((player) => player.playerId === drawer.join.playerId)?.lastDelta).toBe(100);

      if (round < totalRounds) {
        const nextRound = round + 1;
        roundStartPromise = waitForEvent<PublicRoomState>(
          host.socket,
          SERVER_EVENTS.roomState,
          (state) => state.phase === 'WORD_SELECTION' && state.roundNumber === nextRound && state.drawerId !== null,
        );
        optionsPromise = waitForEventFromAny<{ options: WordOption[]; endsAt: number }>(clients, SERVER_EVENTS.wordOptions);
      }
    }

    const finalState = await waitForEvent<PublicRoomState>(
      host.socket,
      SERVER_EVENTS.roomState,
      (state) => state.phase === 'GAME_END',
      10_000,
    );

    expect(finalState.totalRounds).toBe(totalRounds);
    expect(finalState.players).toHaveLength(6);
    expect(finalState.players.every((player) => !player.isSpectator)).toBe(true);
    expect(finalState.players.map((player) => player.roundsDrawn).sort()).toEqual([3, 3, 3, 3, 3, 3]);
    expect(finalState.players.map((player) => player.wordsGuessed).sort()).toEqual([15, 15, 15, 15, 15, 15]);
    expect(finalState.players.reduce((sum, player) => sum + player.score, 0)).toBe(totalRounds * 400);
    expect(finalState.players.every((player) => player.score > 0)).toBe(true);
    expect(finalState.winners.length).toBeGreaterThan(0);

    expect(optionsObservations).toHaveLength(totalRounds);
    expect(secretObservations).toHaveLength(totalRounds);
    for (let clientIndex = 0; clientIndex < clients.length; clientIndex += 1) {
      expect(optionsObservations.filter((observation) => observation.clientIndex === clientIndex)).toHaveLength(3);
      expect(secretObservations.filter((observation) => observation.clientIndex === clientIndex)).toHaveLength(3);
    }
    for (const secret of secretObservations) {
      const leakedState = stateObservations.find(
        (candidate) =>
          candidate.clientIndex !== secret.clientIndex &&
          candidate.receivedAt >= secret.receivedAt &&
          candidate.payload.phase === 'DRAWING' &&
          JSON.stringify(candidate.payload).includes(secret.payload.word),
      );
      expect(leakedState).toBeUndefined();
    }

    const rematchStatePromise = waitForEvent<PublicRoomState>(
      host.socket,
      SERVER_EVENTS.roomState,
      (state) => state.phase === 'WORD_SELECTION' && state.roundNumber === 1,
    );
    await emitWithAck(host.socket, CLIENT_EVENTS.playAgain);
    const rematchState = await rematchStatePromise;
    expect(rematchState.totalRounds).toBe(totalRounds);
    expect(rematchState.players.every((player) => player.score === 0)).toBe(true);
  }, 120_000);
});
