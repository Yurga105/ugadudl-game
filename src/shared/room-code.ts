import { ROOM_CODE_LENGTH } from './game';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const AMBIGUOUS = /[O0I1L]/;

export function isValidRoomCode(value: string): boolean {
  return (
    value.length === ROOM_CODE_LENGTH &&
    !AMBIGUOUS.test(value) &&
    [...value].every((character) => CODE_ALPHABET.includes(character))
  );
}

export function createRoomCode(random: () => number = Math.random): string {
  let code = '';
  while (code.length < ROOM_CODE_LENGTH) {
    const character = CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
    if (!code.includes(character)) code += character;
  }
  return code;
}
