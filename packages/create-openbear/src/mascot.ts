import { bgfg, colorOn, INK, LILAC, PURPLE } from './ansi.js';

/** The OpenBear mascot: the same 16×12 pixel bear as the panel and the site. */
export const BEAR = [
  '.###........###.',
  '#MM##########MM#',
  '##M##########M##',
  '.##############.',
  '.##############.',
  '.###EE####EE###.',
  '.###EE####EE###.',
  '.#####MMMM#####.',
  '.####MMDDMM####.',
  '.####MMMMMM####.',
  '..############..',
  '...##########...'
];

/** Eyes closed (a blink) and happy eyes (when the install is done). */
export const BEAR_BLINK = BEAR.map((row, y) => (y === 5 ? row.replace(/E/g, '#') : row));
export const BEAR_HAPPY = BEAR.map((row, y) => (y === 6 ? '.##E##E##E##E##.' : row));

const COLORS: Record<string, string | null> = { '#': PURPLE, M: LILAC, E: INK, D: INK, '.': null };

/**
 * Draws the pixel art with half blocks: each text line shows two pixel rows (top = foreground "▀",
 * bottom = background), so the 16×12 bear takes 16 columns × 6 lines.
 */
export function renderPixels(grid: string[]): string[] {
  if (!colorOn) {
    const out: string[] = [];
    for (let y = 0; y < grid.length; y += 2) {
      let row = '';
      for (let x = 0; x < grid[y].length; x++) {
        const t = grid[y][x];
        const b = grid[y + 1]?.[x] ?? '.';
        row += t === 'E' || t === 'D' || b === 'E' || b === 'D' ? 'o' : t !== '.' && b !== '.' ? '█' : t !== '.' ? '▀' : b !== '.' ? '▄' : ' ';
      }
      out.push(row);
    }
    return out;
  }
  const lines: string[] = [];
  for (let y = 0; y < grid.length; y += 2) {
    let line = '';
    for (let x = 0; x < grid[y].length; x++) {
      const top = COLORS[grid[y][x]] ?? null;
      const bottom = COLORS[grid[y + 1]?.[x] ?? '.'] ?? null;
      if (!top && !bottom) line += ' ';
      else if (top && !bottom) line += bgfg(null, top, '▀');
      else if (!top && bottom) line += bgfg(null, bottom, '▄');
      else if (top === bottom) line += bgfg(null, top, '█');
      else line += bgfg(bottom, top, '▀');
    }
    lines.push(line);
  }
  return lines;
}

export const bear = (mood: 'idle' | 'blink' | 'happy' = 'idle') => renderPixels(mood === 'blink' ? BEAR_BLINK : mood === 'happy' ? BEAR_HAPPY : BEAR);
