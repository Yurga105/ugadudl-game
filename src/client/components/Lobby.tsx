import { useState } from 'react';
import { Check, Copy, Crown, LogOut, Play, WifiOff } from 'lucide-react';
import { MIN_PLAYERS } from '../../shared/game';
import type { PublicRoomState } from '../../shared/types';
import { Avatar } from './Avatar';
import { Logo } from './Logo';

interface LobbyProps {
  room: PublicRoomState;
  playerId: string;
  busy: boolean;
  onStart: () => void;
  onLeave: () => void;
}

export function Lobby({ room, playerId, busy, onStart, onLeave }: LobbyProps) {
  const [copied, setCopied] = useState(false);
  const connectedActive = room.players.filter((player) => !player.isSpectator && player.connected).length;
  const me = room.players.find((player) => player.playerId === playerId);
  const canStart = Boolean(me?.isHost) && connectedActive >= MIN_PLAYERS;

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(room.code);
    } catch {
      const input = document.createElement('textarea');
      input.value = room.code;
      document.body.append(input);
      input.select();
      document.execCommand('copy');
      input.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2_000);
  }

  return (
    <main className="lobby-page">
      <header className="lobby-header">
        <Logo compact />
        <div className="lobby-code" aria-label={`Код комнаты ${room.code}`}>
          <span>Код комнаты</span>
          <strong data-testid="room-code">{room.code}</strong>
        </div>
        <button className="btn btn-ghost" type="button" data-testid="copy-code" onClick={copyCode}>
          {copied ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
          {copied ? 'Код скопирован' : 'Копировать код'}
        </button>
      </header>

      <section className="lobby-main">
        <div className="lobby-title-row">
          <h1>Комната собирается</h1>
          <span className="participant-count">
            {room.players.length} участник{room.players.length === 1 ? '' : room.players.length < 5 ? 'а' : 'ов'} · до 6 мест
          </span>
        </div>

        <div className="player-grid" aria-label="Участники комнаты">
          {room.players.map((player) => (
            <article className={`player-card${player.connected ? '' : ' player-card-offline'}`} key={player.playerId}>
              <Avatar name={player.nickname} index={player.avatarIndex} disconnected={!player.connected} />
              <div className="player-card-info">
                <strong>{player.nickname}</strong>
                <span>
                  {player.isHost && <Crown size={14} aria-label="Хост" />}
                  {player.isHost ? 'Хост' : player.isSpectator ? 'Наблюдатель' : player.connected ? 'Готов к игре' : 'Отключён'}
                </span>
              </div>
              {!player.connected && <WifiOff size={18} className="offline-icon" aria-label="Отключён" />}
            </article>
          ))}
        </div>

        <div className="lobby-actions">
          {me?.isHost ? (
            <button className="btn btn-primary btn-large" type="button" disabled={!canStart || busy} onClick={onStart}>
              <Play size={19} aria-hidden="true" />
              Начать игру
            </button>
          ) : (
            <p className="host-waiting">Хост запускает матч</p>
          )}
          {!me?.isHost && connectedActive < MIN_PLAYERS && <p className="hint">Нужно минимум два участника</p>}
          <button className="btn btn-danger-ghost" type="button" onClick={onLeave}>
            <LogOut size={18} aria-hidden="true" />
            Выйти из комнаты
          </button>
        </div>
      </section>
    </main>
  );
}
