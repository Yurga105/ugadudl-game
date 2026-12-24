import type { WordCategory, WordDifficulty } from '../types';

export type WordSeed = [answer: string, difficulty: WordDifficulty, aliases?: string[]];

export type CategorySeeds = {
  slug: string;
  category: WordCategory;
  words: WordSeed[];
};
