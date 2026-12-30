/**
 * @typedef {import('../settings.js').ThemeMeta & {fragment: string}} Theme
 *   `fragment` é o GLSL que segue `FRAGMENT_PRELUDE`, com o `void main()`
 */

import { coroa } from './coroa.js';

/** @type {Theme[]} na ordem do editor */
export const THEMES = [coroa];
