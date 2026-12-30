import { THEMES } from './themes/index.js';
import { mountApp } from './ui/app.js';

/** Com os dados do site bloqueados, só ler `localStorage` já lança. */
function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

mountApp(document.querySelector('#app'), { storage: browserStorage(), themes: THEMES });
