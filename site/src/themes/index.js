/**
 * @typedef {import('../settings.js').ThemeMeta & {fragment: string}} Theme
 *   `fragment` é o GLSL que segue `FRAGMENT_PRELUDE`, com o `void main()`
 */

import { coroa } from './coroa.js';
import { fluido } from './fluido.js';
import { papel } from './papel.js';
import { folhagem } from './folhagem.js';

/** @type {Theme[]} na ordem do editor */
export const THEMES = [coroa, fluido, papel, folhagem];
