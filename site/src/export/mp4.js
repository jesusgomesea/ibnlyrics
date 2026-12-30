/**
 * Empacota H.264 em MP4: uma faixa de vídeo, índice (`moov`) antes dos dados e
 * todos os quadros em sequência, com a mesma duração.
 */

/** Divisões de tempo por quadro: 30 qps dão a escala 15360, que é divisível por 30. */
const TICKS_PER_FRAME = 512;

/** Códigos da ISO/IEC 23091-2 para os nomes do WebCodecs. */
const PRIMARIES = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte432: 12 };
const TRANSFER = { bt709: 1, smpte170m: 6, linear: 8, 'iec61966-2-1': 13, pq: 16, hlg: 18 };
const MATRIX = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 };
const BT709 = 1;

const IDENTITY_MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];

/** Inteiros sem sinal em ordem de rede. */
const u16 = (...values) => values.flatMap((value) => [value >>> 8 & 255, value & 255]);
const u32 = (...values) => values.flatMap((value) => [...u16(value >>> 16), ...u16(value)]);
const ascii = (text) => [...text].map((char) => char.charCodeAt(0));
const zeros = (count) => new Array(count).fill(0);

/** @param {...(ArrayLike<number>)} parts */
function concat(...parts) {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

const boxHeader = (type, contentLength) => [...u32(8 + contentLength), ...ascii(type)];

function box(type, ...parts) {
  const content = concat(...parts);
  return concat(boxHeader(type, content.length), content);
}

const fullBox = (type, flags, ...parts) => box(type, u32(flags), ...parts);

function colorBox({ primaries, transfer, matrix, fullRange } = {}) {
  return box('colr', ascii('nclx'), u16(
    PRIMARIES[primaries] ?? BT709,
    TRANSFER[transfer] ?? BT709,
    MATRIX[matrix] ?? BT709,
  ), [fullRange ? 0x80 : 0]);
}

function sampleEntry({ width, height, avcC, colorSpace }) {
  return box(
    'avc1',
    zeros(6), u16(1), // única referência de dados
    zeros(16),
    u16(width, height),
    u32(0x480000, 0x480000), // 72 dpi
    zeros(4),
    u16(1), // quadros por amostra
    zeros(32), // nome do codificador
    u16(24, 0xffff), // 24 bits, sem tabela de cores
    box('avcC', avcC),
    colorBox(colorSpace ?? undefined),
  );
}

function sampleTable(options, dataOffset) {
  const { chunks } = options;
  const keys = chunks.flatMap(({ key }, i) => (key ? [i + 1] : []));
  return box(
    'stbl',
    fullBox('stsd', 0, u32(1), sampleEntry(options)),
    fullBox('stts', 0, u32(1, chunks.length, TICKS_PER_FRAME)),
    fullBox('stss', 0, u32(keys.length, ...keys)),
    fullBox('stsc', 0, u32(1, 1, chunks.length, 1)), // um único bloco com tudo
    fullBox('stsz', 0, u32(0, chunks.length, ...chunks.map(({ data }) => data.length))),
    fullBox('stco', 0, u32(1, dataOffset)),
  );
}

function movie(options, dataOffset) {
  const { width, height, fps, chunks } = options;
  const timing = u32(0, 0, fps * TICKS_PER_FRAME, chunks.length * TICKS_PER_FRAME);
  const duration = chunks.length * TICKS_PER_FRAME;
  const trackId = 1;
  return box(
    'moov',
    fullBox(
      'mvhd', 0, timing,
      u32(0x10000), u16(0x100), // velocidade e volume normais
      zeros(10), u32(...IDENTITY_MATRIX), zeros(24),
      u32(trackId + 1),
    ),
    box(
      'trak',
      fullBox(
        'tkhd', 3, // ativa e presente na apresentação
        u32(0, 0, trackId, 0, duration),
        zeros(16), u32(...IDENTITY_MATRIX),
        u32(width * 0x10000, height * 0x10000),
      ),
      box(
        'mdia',
        fullBox('mdhd', 0, timing, u16(0x55c4, 0)), // idioma indefinido
        fullBox('hdlr', 0, u32(0), ascii('vide'), zeros(12), ascii('VideoHandler\0')),
        box(
          'minf',
          fullBox('vmhd', 1, zeros(8)),
          box('dinf', fullBox('dref', 0, u32(1), fullBox('url ', 1))), // dados neste arquivo
          sampleTable(options, dataOffset),
        ),
      ),
    ),
  );
}

/**
 * @param {object} options
 * @param {number} options.width
 * @param {number} options.height
 * @param {number} options.fps inteiro
 * @param {Uint8Array} options.avcC `decoderConfig.description` do codificador
 * @param {VideoColorSpaceInit | null} [options.colorSpace] o que faltar vale BT.709 em faixa limitada
 * @param {{data: Uint8Array, key: boolean}[]} options.chunks na ordem de apresentação
 * @returns {Uint8Array}
 */
export function muxMp4(options) {
  const samples = options.chunks.map(({ data }) => data);
  const dataLength = samples.reduce((sum, { length }) => sum + length, 0);
  const fileType = box('ftyp', ascii('isom'), u32(512), ascii('isomiso2avc1mp41'));
  const dataHeader = boxHeader('mdat', dataLength);

  // O tamanho do índice não depende da posição dos dados, então basta medi-lo antes.
  const indexLength = movie(options, 0).length;
  const dataOffset = fileType.length + indexLength + dataHeader.length;
  return concat(fileType, movie(options, dataOffset), dataHeader, ...samples);
}
