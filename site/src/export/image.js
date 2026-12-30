const REVOKE_DELAY_MS = 60_000;

/**
 * @param {HTMLCanvasElement} canvas já desenhado
 * @returns {Promise<Blob>} PNG do tamanho do canvas
 */
export async function exportPng(canvas) {
  if (canvas.getContext('webgl2')?.isContextLost()) {
    throw new Error('A placa de vídeo foi reiniciada. Tente exportar a imagem de novo.');
  }
  const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/png'); });
  if (!blob) throw new Error('O navegador não conseguiu gerar a imagem. Tente de novo.');
  return blob;
}

/**
 * @param {Blob} blob
 * @param {string} name nome do arquivo com extensão
 */
export function downloadBlob(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  // O navegador lê o endereço depois do clique; revogar já poderia interromper o download.
  setTimeout(() => URL.revokeObjectURL(link.href), REVOKE_DELAY_MS);
}
