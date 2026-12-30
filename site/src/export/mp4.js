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

const SPS_TYPE = 7;

/**
 * @param {Uint8Array} sample quadro no formato do avcC: tamanho e conteúdo de cada unidade
 * @param {Uint8Array} avcC
 * @returns {boolean} se o quadro traz a própria configuração (SPS)
 */
export function hasSps(sample, avcC) {
  const lengthSize = (avcC[4] & 3) + 1;
  let at = 0;
  while (at + lengthSize < sample.length) {
    const length = sample.subarray(at, at + lengthSize).reduce((sum, byte) => sum * 256 + byte, 0);
    at += lengthSize;
    if ((sample[at] & 31) === SPS_TYPE) return true;
    at += length;
  }
  return false;
}

/** Perfis cujo SPS descreve também o formato de cor. */
const HIGH_PROFILES = [100, 110, 122, 244];

/** Lê os campos de um SPS a partir de um texto de bits. */
function bitReader(bits) {
  let at = 0;
  const u = (count) => {
    at += count;
    return parseInt(bits.slice(at - count, at), 2);
  };
  /** Inteiro sem sinal em código Exp-Golomb. */
  const ue = () => {
    const zeroCount = bits.indexOf('1', at) - at;
    at += zeroCount;
    return u(zeroCount + 1) - 1;
  };
  const se = () => {
    const code = ue();
    return code % 2 ? (code + 1) / 2 : -code / 2;
  };
  return { u, ue, se, position: () => at };
}

function writeUe(value) {
  const code = (value + 1).toString(2);
  return code.padStart(2 * code.length - 1, '0');
}

function skipScalingList({ se }, size) {
  let last = 8;
  for (let i = 0; i < size; i += 1) {
    last = (last + se() + 256) % 256;
    if (last === 0) return;
  }
}

/** Avança até o recorte, conforme a ordem dos campos na ITU-T H.264, 7.3.2.1.1. */
function skipToCropping(reader) {
  const { u, ue, se } = reader;
  const profile = u(8);
  u(16); // restrições e nível
  ue(); // identificador
  if (HIGH_PROFILES.includes(profile)) {
    if (ue() !== 1) throw new Error('O navegador gerou um formato de cor inesperado. O vídeo não foi gerado.');
    ue(); // bits de luma
    ue(); // bits de croma
    u(1);
    if (u(1)) {
      for (let list = 0; list < 8; list += 1) {
        if (u(1)) skipScalingList(reader, list < 6 ? 16 : 64);
      }
    }
  }
  ue(); // numeração dos quadros
  const orderType = ue();
  if (orderType === 0) {
    ue();
  } else if (orderType === 1) {
    u(1);
    se();
    se();
    for (let count = ue(); count > 0; count -= 1) se();
  }
  ue(); // quadros de referência
  u(1);
  ue(); // largura
  ue(); // altura
  if (!u(1)) throw new Error('O navegador gerou vídeo entrelaçado. O vídeo não foi gerado.');
  u(1);
}

/**
 * Esconde colunas à direita e linhas embaixo, alterando só o recorte do SPS.
 *
 * @param {Uint8Array} avcC
 * @param {number} right pixels, par
 * @param {number} bottom pixels, par
 * @returns {Uint8Array}
 */
export function cropAvcC(avcC, right, bottom) {
  if (right === 0 && bottom === 0) return avcC;
  const start = 8; // 6 bytes de cabeçalho e 2 com o tamanho do SPS
  const end = start + avcC[6] * 256 + avcC[7];

  const [unitHeader, ...escaped] = avcC.subarray(start, end);
  // Um 3 depois de dois zeros é só proteção contra códigos de início falsos.
  const plain = escaped.filter((byte, i) => !(byte === 3 && escaped[i - 1] === 0 && escaped[i - 2] === 0));
  const bits = plain.map((byte) => byte.toString(2).padStart(8, '0')).join('');

  const reader = bitReader(bits);
  skipToCropping(reader);
  const flagAt = reader.position();
  const crop = reader.u(1) ? [reader.ue(), reader.ue(), reader.ue(), reader.ue()] : [0, 0, 0, 0];
  crop[1] += right / 2; // em 4:2:0 a unidade são 2 pixels
  crop[3] += bottom / 2;

  const content = `${bits.slice(0, flagAt)}1${crop.map(writeUe).join('')}${bits.slice(reader.position(), bits.lastIndexOf('1') + 1)}`;
  const sps = [unitHeader];
  for (let i = 0; i < content.length; i += 8) {
    const byte = parseInt(content.slice(i, i + 8).padEnd(8, '0'), 2);
    if (byte <= 3 && sps.at(-1) === 0 && sps.at(-2) === 0) sps.push(3);
    sps.push(byte);
  }
  return concat(avcC.subarray(0, 6), u16(sps.length), sps, avcC.subarray(end));
}
