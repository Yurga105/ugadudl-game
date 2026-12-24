import { describe, expect, it } from 'vitest';
import { acceptedAnswers, isCorrectAnswer, isNearAnswer, levenshteinDistance, normalizeAnswer } from '../../src/shared/answer';
import { createRoomCode, isValidRoomCode } from '../../src/shared/room-code';
import { WORDS } from '../../src/shared/words';

describe('нормализация русских ответов', () => {
  it('приводит регистр, пробелы и повторяющиеся пробелы', () => {
    expect(normalizeAnswer('  Большой   Синий  Кит ')).toBe('большой синий кит');
  });

  it('сравнивает ё и е', () => {
    expect(normalizeAnswer('Ёжик')).toBe('ежик');
    expect(isCorrectAnswer('обезьяна', { answer: 'обезьЯна', aliases: [] })).toBe(true);
  });

  it('убирает знаки препинания по краям', () => {
    expect(normalizeAnswer('«Трамвай!»')).toBe('трамвай');
    expect(normalizeAnswer('...пицца,...')).toBe('пицца');
  });

  it('принимает явно разрешённые варианты ответа', () => {
    const word = { answer: 'велосипед', aliases: ['велик'] };
    expect(acceptedAnswers(word)).toEqual(['велосипед', 'велик']);
    expect(isCorrectAnswer('  Велик ', word)).toBe(true);
    expect(isCorrectAnswer('велосипед', word)).toBe(true);
    expect(isCorrectAnswer('мопед', word)).toBe(false);
  });

  it('определяет ответ с одной опечаткой только для достаточно длинных слов', () => {
    const word = { answer: 'велосипед', aliases: ['велик'] };
    expect(levenshteinDistance('кот', 'код')).toBe(1);
    expect(isNearAnswer('велосипд', word)).toBe(true);
    expect(isNearAnswer('велосипед', word)).toBe(false);
    expect(isNearAnswer('кот', { answer: 'код', aliases: [] })).toBe(false);
  });
});

describe('словарь и коды комнат', () => {
  it('содержит не менее 180 уникальных русских слов', () => {
    expect(WORDS.length).toBeGreaterThanOrEqual(180);
    expect(new Set(WORDS.map((word) => word.id)).size).toBe(WORDS.length);
    expect(new Set(WORDS.map((word) => word.answer)).size).toBe(WORDS.length);
    expect(new Set(WORDS.map((word) => word.category)).size).toBe(6);
  });

  it('создаёт шестизначный код без похожих символов', () => {
    for (let index = 0; index < 100; index += 1) {
      const code = createRoomCode();
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
      expect(isValidRoomCode(code)).toBe(true);
    }
    expect(isValidRoomCode('O0I123')).toBe(false);
  });
});
