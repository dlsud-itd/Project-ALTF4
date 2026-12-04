import { randomInt } from 'crypto';

// Look-alike characters (0/O, 1/l/I) are left out, so it can be typed from an email.
const GROUPS = [
  'ABCDEFGHJKLMNPQRSTUVWXYZ',
  'abcdefghijkmnpqrstuvwxyz',
  '23456789',
  '!@#$%*?',
];
const LENGTH = 12;

const pick = (characters: string): string =>
  characters[randomInt(characters.length)];

// Always has an upper-case letter, a lower-case letter, a digit and a symbol.
export function generateTemporaryPassword(): string {
  const all = GROUPS.join('');
  const characters = [
    ...GROUPS.map(pick),
    ...Array.from({ length: LENGTH - GROUPS.length }, () => pick(all)),
  ];
  for (let index = characters.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [characters[index], characters[other]] = [characters[other], characters[index]];
  }
  return characters.join('');
}
