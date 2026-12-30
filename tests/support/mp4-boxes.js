// Leitor mínimo de MP4, independente do empacotador, para os testes do Node e do navegador.

/** Caixas que contêm outras; o número é o que há antes da primeira filha. */
const CONTAINERS = { moov: 0, trak: 0, mdia: 0, minf: 0, dinf: 0, stbl: 0, dref: 8, stsd: 8, avc1: 78 };

/**
 * @typedef {object} Box
 * @property {string} type
 * @property {number} start posição do conteúdo no arquivo
 * @property {DataView} body conteúdo, sem o cabeçalho
 * @property {Box[]} children
 */

/**
 * @param {Uint8Array} bytes
 * @returns {Box[]}
 */
export function parseBoxes(bytes, start = 0, end = bytes.length) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const boxes = [];
  for (let at = start; at < end;) {
    const size = view.getUint32(at);
    if (size < 8 || at + size > end) throw new Error(`caixa inválida na posição ${at}`);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const skip = CONTAINERS[type];
    boxes.push({
      type,
      start: at + 8,
      body: new DataView(bytes.buffer, bytes.byteOffset + at + 8, size - 8),
      children: skip === undefined ? [] : parseBoxes(bytes, at + 8 + skip, at + size),
    });
    at += size;
  }
  return boxes;
}

/** Todas as caixas de um tipo, em qualquer nível. @returns {Box[]} */
export const findBoxes = (boxes, type) => boxes.flatMap(
  (box) => [...(box.type === type ? [box] : []), ...findBoxes(box.children, type)],
);

/** `count` números de 32 bits a partir de `offset`. */
export const readUint32s = ({ body }, offset, count) => (
  Array.from({ length: count }, (_, i) => body.getUint32(offset + i * 4))
);

/** Tamanho de cada quadro. */
export function sampleSizes(boxes) {
  const [stsz] = findBoxes(boxes, 'stsz');
  return readUint32s(stsz, 12, stsz.body.getUint32(8));
}
