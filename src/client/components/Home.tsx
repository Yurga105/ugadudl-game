import { useEffect, useState, type FormEvent } from 'react';
import { DoorOpen, Eye, PencilLine, Sparkles, Trophy, Users } from 'lucide-react';
import { MAX_NICKNAME_LENGTH, MIN_PLAYERS, MAX_PLAYERS } from '../../shared/game';
import { Logo } from './Logo';

interface HomeProps {
  busy: boolean;
  error: string | null;
  initialCode: string;
  onCreate: (nickname: string) => void;
  onJoin: (nickname: string, code: string) => void;
}

const NICKNAME_KEY = 'ugadudl-nickname';

export function Home({ busy, error, initialCode, onCreate, onJoin }: HomeProps) {
  const [nickname, setNickname] = useState(() => localStorage.getItem(NICKNAME_KEY) ?? '');
  const [code, setCode] = useState(initialCode);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (initialCode) setCode(initialCode);
  }, [initialCode]);

  function validate(): boolean {
    const name = nickname.trim();
    if (name.length < 2 || name.length > MAX_NICKNAME_LENGTH) {
      setFormError(`Никнейм должен содержать от 2 до ${MAX_NICKNAME_LENGTH} символов`);
      return false;
    }
    setFormError(null);
    localStorage.setItem(NICKNAME_KEY, name);
    return true;
  }

  function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (validate()) onCreate(nickname.trim());
  }

  function handleJoin(event: FormEvent) {
    event.preventDefault();
    if (!validate()) return;
    if (code.trim().length !== 6) {
      setFormError('Введите шестизначный код комнаты');
      return;
    }
    onJoin(nickname.trim(), code.trim().toUpperCase());
  }

  return (
    <main className="home-page">
      <div className="home-hero">
        <Logo />
        <p className="tagline">Рисуй каракули. Угадывай слова</p>
        <div className="brand-squiggle" aria-hidden="true" />
      </div>

      <section className="home-card" aria-labelledby="join-title">
        <h1 id="join-title" className="visually-hidden">Начать игру УгаДудл</h1>
        <div className="field-group">
          <label htmlFor="nickname">Никнейм</label>
          <input
            id="nickname"
            value={nickname}
            maxLength={MAX_NICKNAME_LENGTH}
            autoComplete="nickname"
            placeholder="Например, Каракуля"
            onChange={(event) => setNickname(event.target.value)}
          />
        </div>

        <button className="btn btn-primary btn-large" type="button" disabled={busy} onClick={handleCreate}>
          <Sparkles size={19} aria-hidden="true" />
          Создать комнату
        </button>

        <div className="divider">
          <span />
          <DoorOpen size={17} aria-hidden="true" />
          <strong>Присоединиться</strong>
          <span />
        </div>

        <form className="join-form" onSubmit={handleJoin}>
          <div className="field-group">
            <label htmlFor="room-code">Код комнаты</label>
            <input
              id="room-code"
              value={code}
              maxLength={6}
              autoComplete="off"
              autoCapitalize="characters"
              placeholder="ABC123"
              inputMode="text"
              onChange={(event) => setCode(event.target.value.toUpperCase())}
            />
          </div>
          <button className="btn btn-secondary" type="submit" disabled={busy || code.trim().length !== 6}>
            Войти
          </button>
        </form>

        {(formError ?? error) && (
          <p className="form-error" role="alert">{formError ?? error}</p>
        )}
      </section>

      <section className="rules-card" aria-labelledby="rules-title">
        <h2 id="rules-title">Как играть</h2>
        <ol className="rules-list">
          <li>
            <PencilLine size={22} aria-hidden="true" />
            <span>Получи слово и нарисуй его.</span>
          </li>
          <li>
            <Eye size={22} aria-hidden="true" />
            <span>Следи за рисунками других игроков.</span>
          </li>
          <li>
            <Trophy size={22} aria-hidden="true" />
            <span>Первым отправь правильный ответ и набери больше всех очков.</span>
          </li>
        </ol>
        <p className="players-note">
          <Users size={18} aria-hidden="true" />
          В комнате может находиться от {MIN_PLAYERS} до {MAX_PLAYERS} игроков
        </p>
      </section>
    </main>
  );
}
