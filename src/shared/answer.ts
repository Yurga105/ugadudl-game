import { NEAR_ANSWER_MIN_LENGTH } from './game';
import type { WordEntry } from './types';

const EDGE_PUNCTUATION = /^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu;

export function normalizeAnswer(input: string): string {
  return input
    .toLowerCase()
    .replace(/ё/g, 'е')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(EDGE_PUNCTUATION, '');
}

export function acceptedAnswers(word: Pick<WordEntry, 'answer' | 'aliases'>): string[] {
  return [word.answer, ...word.aliases].map(normalizeAnswer);
}

export function isCorrectAnswer(input: string, word: Pick<WordEntry, 'answer' | 'aliases'>): boolean {
  const normalized = normalizeAnswer(input);
  return normalized.length > 0 && acceptedAnswers(word).includes(normalized);
}

export function levenshteinDistance(left: string, right: string): number {
  if (left === right) return 0;
  if (left.length === 0) return right.length;
  if (right.length === 0) return left.length;

  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);

  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const substitution = previous[rightIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1);
      current[rightIndex] = Math.min(previous[rightIndex] + 1, current[rightIndex - 1] + 1, substitution);
    }
    previous = current;
  }

  return previous[right.length];
}

export function isNearAnswer(input: string, word: Pick<WordEntry, 'answer' | 'aliases'>): boolean {
  const normalized = normalizeAnswer(input);
  if (normalized.length < NEAR_ANSWER_MIN_LENGTH || isCorrectAnswer(normalized, word)) {
    return false;
  }

  return acceptedAnswers(word).some((accepted) => levenshteinDistance(normalized, accepted) === 1);
}
