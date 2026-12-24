import { LogOut, Timer, Volume2, VolumeX } from 'lucide-react';
import type { PublicRoomState } from '../../shared/types';
import { formatSeconds } from '../lib/format';
import { Logo } from './Logo';

interface TopBarProps {
  room: PublicRoomState;
  selfId: string;
  secretWord: string | null;
  muted: boolean;
  remainingMs: number;
  onToggleMute: () => void;
  onExit: () => void;
}

export function TopBar({ room, selfId, secretWord, muted, remainingMs, onToggleMute, onExit }: TopBarProps) {
  const isDrawer = room.drawerId === selfId;
  const tense = remainingMs <= 10_000 && remainingMs > 0;

  return (
    <header className="game-topbar">
      <Logo compact />
      <div className="round-chip" aria-label={`Раунд ${room.roundNumber} из ${room.totalRounds}`}>
        Раунд {room.roundNumber || '—'} / {room.totalRounds || '—'}
      </div>
      <div className="topbar-word">
        {isDrawer && secretWord ? (
          <div className="secret-word-card" data-testid="secret-word">
            <span>Ваше слово</span>
            <strong>{secretWord}</strong>
          </div>
        ) : room.phase === 'DRAWING' ? (
          <>
            {room.category && <span className="category-chip">{room.category}</span>}
            <strong className="word-mask" aria-label={`Слово из ${room.maskedWord?.replaceAll(' ', '')?.length ?? 0} букв`}>
              {room.maskedWord}
            </strong>
          </>
        ) : (
          <span className="drawer-chip">{room.drawerName ? `Рисует: ${room.drawerName}` : 'Подготовка'}</span>
        )}
      </div>
      <div className={`timer${tense ? ' timer-tense' : ''}`} role="timer" aria-label={`Осталось ${Math.ceil(remainingMs / 1000)} секунд`}>
        <Timer size={18} aria-hidden="true" />
        <span>{formatSeconds(remainingMs)}</span>
      </div>
      <button className="btn btn-icon" type="button" onClick={onToggleMute} aria-label={muted ? 'Включить звук' : 'Выключить звук'}>
        {muted ? <VolumeX size={20} aria-hidden="true" /> : <Volume2 size={20} aria-hidden="true" />}
      </button>
      <button className="btn btn-icon btn-danger-icon" type="button" onClick={onExit} aria-label="Выйти из игры">
        <LogOut size={20} aria-hidden="true" />
      </button>
    </header>
  );
}
