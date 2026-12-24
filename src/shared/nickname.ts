import { MAX_NICKNAME_LENGTH, MIN_NICKNAME_LENGTH } from './game';

export function normalizeNickname(input: string): string {
  return input.trim().replace(/\s+/g, ' ');
}

export function validateNickname(input: string): string | null {
  const nickname = normalizeNickname(input);
  if (nickname.length < MIN_NICKNAME_LENGTH) {
    return `Никнейм должен содержать минимум ${MIN_NICKNAME_LENGTH} символа`;
  }
  if (nickname.length > MAX_NICKNAME_LENGTH) {
    return `Никнейм должен содержать максимум ${MAX_NICKNAME_LENGTH} символов`;
  }
  return null;
}
