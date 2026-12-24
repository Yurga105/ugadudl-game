import { useState } from 'react';
import type { Socket } from 'socket.io-client';
import { BRUSH_SIZES, PALETTE } from '../../shared/game';
import type { ChatMessage, DrawingTool, ViewerRoomState, WordOption } from '../../shared/types';
import { CLIENT_EVENTS } from '../../shared/types';
import { request } from '../lib/socket';
import { useCountdown } from '../lib/useCountdown';
import { ChatPanel } from './ChatPanel';
import { DrawingBoard } from './DrawingBoard';
import { GameEndPanel, RoundEndPanel, SelectionPanel } from './RoundPanels';
import { PlayerList } from './PlayerList';
import { Toolbar } from './Toolbar';
import { TopBar } from './TopBar';

interface GameScreenProps {
  socket: Socket | null;
  room: ViewerRoomState;
  selfId: string;
  chatMessages: ChatMessage[];
  wordOptions: WordOption[];
  secretWord: string | null;
  busy: boolean;
  notice: string | null;
  muted: boolean;
  onSendChat: (text: string) => void;
  onSelectWord: (wordId: string) => void;
  onToggleMute: () => void;
  onExit: () => void;
  onPlayAgain: () => void;
  onReturnLobby: () => void;
  onNotice: (message: string) => void;
}

export function GameScreen({
  socket,
  room,
  selfId,
  chatMessages,
  wordOptions,
  secretWord,
  busy,
  notice,
  muted,
  onSendChat,
  onSelectWord,
  onToggleMute,
  onExit,
  onPlayAgain,
  onReturnLobby,
  onNotice,
}: GameScreenProps) {
  const [tool, setTool] = useState<DrawingTool>('brush');
  const [color, setColor] = useState<string>(PALETTE[0]);
  const [brushSize, setBrushSize] = useState<number>(BRUSH_SIZES[1]);
  const [mobileTab, setMobileTab] = useState<'players' | 'chat'>('chat');
  const remainingMs = useCountdown(room.endsAt);
  const me = room.players.find((player) => player.playerId === selfId);
  const isDrawer = room.drawerId === selfId;
  const canDraw = room.phase === 'DRAWING' && isDrawer && Boolean(me?.connected) && !me?.isSpectator;
  const hasOwnStroke = room.strokes.some((stroke) => stroke.playerId === selfId);

  async function handleUndo() {
    if (!socket) return;
    try {
      await request(socket, CLIENT_EVENTS.undoStroke);
    } catch {
      onNotice('Сейчас нельзя отменить штрих');
    }
  }

  async function handleClear() {
    if (!socket) return;
    try {
      await request(socket, CLIENT_EVENTS.clearCanvas);
    } catch {
      onNotice('Сейчас нельзя очистить холст');
    }
  }

  const chatDisabledReason = !me?.connected
    ? 'Соединение потеряно'
    : me.isSpectator
      ? 'Наблюдение до следующего матча'
      : isDrawer
        ? 'Вы рисуете в этом раунде'
        : room.phase !== 'DRAWING'
          ? 'Ответы доступны во время раунда'
          : me.guessedThisRound
            ? 'Вы уже угадали слово'
            : undefined;

  const canSendChat = room.phase === 'DRAWING' && Boolean(me?.connected) && !me?.isSpectator && !isDrawer && !me?.guessedThisRound;

  return (
    <main className="game-page">
      <TopBar
        room={room}
        selfId={selfId}
        secretWord={secretWord}
        muted={muted}
        remainingMs={remainingMs}
        onToggleMute={onToggleMute}
        onExit={onExit}
      />

      <div className="game-alerts">
        {notice && <div className="game-notice" role="status">{notice}</div>}
        {me?.isSpectator && room.phase !== 'LOBBY' && <div className="spectator-banner">Матч уже идёт. Вы наблюдатель до следующего матча.</div>}
      </div>

      <div className="game-layout">
        <div className="desktop-players">
          <PlayerList players={room.players} phase={room.phase} />
        </div>

        <section className="board-column" aria-label="Игровой холст">
          {room.phase === 'WORD_SELECTION' && (
            <SelectionPanel isDrawer={isDrawer} options={wordOptions} remainingMs={remainingMs} onSelect={onSelectWord} />
          )}
          {room.phase === 'ROUND_END' && <RoundEndPanel room={room} />}
          {room.phase === 'GAME_END' && (
            <GameEndPanel room={room} selfId={selfId} busy={busy} onPlayAgain={onPlayAgain} onReturnLobby={onReturnLobby} />
          )}

          <DrawingBoard
            socket={socket}
            room={room}
            canDraw={canDraw}
            tool={tool}
            color={color}
            brushSize={brushSize}
            onError={onNotice}
          />

          {canDraw ? (
            <Toolbar
              tool={tool}
              color={color}
              brushSize={brushSize}
              canUndo={hasOwnStroke}
              onToolChange={setTool}
              onColorChange={setColor}
              onSizeChange={setBrushSize}
              onUndo={handleUndo}
              onClear={handleClear}
            />
          ) : (
            room.phase === 'DRAWING' && (
              <div className="viewer-toolbar">Сейчас рисует <strong>{room.drawerName}</strong>. Инструменты доступны только рисующему.</div>
            )
          )}
        </section>

        <div className="desktop-chat">
          <ChatPanel messages={chatMessages} canSend={canSendChat} disabledReason={chatDisabledReason} onSend={onSendChat} />
        </div>
      </div>

      <div className="mobile-dock">
        <div className="mobile-tabs" role="tablist" aria-label="Игровые панели">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'players'}
            className={mobileTab === 'players' ? 'active' : ''}
            onClick={() => setMobileTab('players')}
          >
            Игроки
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'chat'}
            className={mobileTab === 'chat' ? 'active' : ''}
            onClick={() => setMobileTab('chat')}
          >
            Чат
          </button>
        </div>
        <div className="mobile-panel">
          {mobileTab === 'players' ? (
            <PlayerList players={room.players} phase={room.phase} />
          ) : (
            <ChatPanel messages={chatMessages} canSend={canSendChat} disabledReason={chatDisabledReason} onSend={onSendChat} />
          )}
        </div>
      </div>
    </main>
  );
}
