const pad = (value) => String(value).padStart(2, '0');

/**
 * Nome do arquivo exportado: `tema-molde-AAAA-MM-DD-HHMMSS.ext`, no horário local.
 *
 * @param {string} themeId
 * @param {string} panelId
 * @param {Date} date
 * @param {string} ext extensão sem ponto
 * @returns {string}
 */
export function exportName(themeId, panelId, date, ext) {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${themeId}-${panelId}-${day}-${time}.${ext}`;
}
