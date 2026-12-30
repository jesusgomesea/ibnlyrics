/**
 * @typedef {import('../settings.js').ThemeMeta & {fragment: string}} Theme
 *   `fragment` é o GLSL que segue `FRAGMENT_PRELUDE`, com o `void main()`
 */

import { coroa } from './coroa.js';
import { fluido } from './fluido.js';
import { luzes } from './luzes.js';
import { papel } from './papel.js';
import { folhagem } from './folhagem.js';
import { formas } from './formas.js';
import { tecido } from './tecido.js';

/** @type {Theme[]} na ordem do editor */
export const THEMES = [coroa, fluido, luzes, papel, folhagem, formas, tecido];
