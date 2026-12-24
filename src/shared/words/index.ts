import type { WordEntry } from '../types';
import { ANIMAL_SEEDS } from './animals';
import { FOOD_SEEDS } from './food';
import { OBJECT_SEEDS } from './objects';
import { PROFESSION_SEEDS } from './professions';
import type { CategorySeeds } from './types';
import { SPORT_SEEDS } from './sports';
import { TRANSPORT_SEEDS } from './transport';

const CATEGORY_SEEDS: CategorySeeds[] = [
  ANIMAL_SEEDS,
  FOOD_SEEDS,
  OBJECT_SEEDS,
  TRANSPORT_SEEDS,
  PROFESSION_SEEDS,
  SPORT_SEEDS,
];

export const WORDS: WordEntry[] = CATEGORY_SEEDS.flatMap(({ slug, category, words }) =>
  words.map(([answer, difficulty, aliases = []], index) => ({
    id: `${slug}-${index + 1}`,
    answer,
    category,
    difficulty,
    aliases,
  })),
);

export function getWordById(id: string): WordEntry | undefined {
  return WORDS.find((word) => word.id === id);
}

export function getWordsByCategory(category: WordEntry['category']): WordEntry[] {
  return WORDS.filter((word) => word.category === category);
}
