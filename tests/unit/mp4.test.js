import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cropAvcC, hasSps, muxMp4 } from '../../site/src/export/mp4.js';
import { findBoxes, parseBoxes, readUint32s, sampleSizes } from '../support/mp4-boxes.js';

const AVCC = new Uint8Array([1, 100, 0, 40, 255, 225, 0, 0]);
const CHUNKS = [
  { data: new Uint8Array([1, 2, 3, 4, 5]), key: true },
  { data: new Uint8Array([6, 7]), key: false },
  { data: new Uint8Array([8, 9, 10]), key: true },
];
const mux = (options = {}) => muxMp4({
  width: 1620, height: 1080, fps: 30, avcC: AVCC, colorSpace: undefined, chunks: CHUNKS, ...options,
});
const bytesOf = ({ body }) => [...new Uint8Array(body.buffer, body.byteOffset, body.byteLength)];

function only(boxes, type) {
  const found = findBoxes(boxes, type);
  assert.equal(found.length, 1, `quantidade de ${type}`);
  return found[0];
}

test('ordem das caixas permite tocar antes de ler o arquivo todo', () => {
  assert.deepEqual(parseBoxes(mux()).map(({ type }) => type), ['ftyp', 'moov', 'mdat']);
});

test('há uma única faixa, de vídeo', () => {
  const boxes = parseBoxes(mux());
  only(boxes, 'trak');
  assert.equal(String.fromCharCode(...bytesOf(only(boxes, 'hdlr')).slice(8, 12)), 'vide');
});

test('tabelas localizam cada quadro', () => {
  const boxes = parseBoxes(mux());
  const mdat = only(boxes, 'mdat');
  assert.deepEqual(sampleSizes(boxes), [5, 2, 3]);
  assert.deepEqual(readUint32s(only(boxes, 'stss'), 4, 3), [2, 1, 3]);
  assert.deepEqual(readUint32s(only(boxes, 'stsc'), 4, 4), [1, 1, 3, 1]);
  assert.deepEqual(readUint32s(only(boxes, 'stco'), 4, 2), [1, mdat.start]);
  assert.deepEqual(bytesOf(mdat), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test('duração é exata e igual em todos os quadros', () => {
  for (const fps of [24, 25, 30, 60]) {
    const boxes = parseBoxes(mux({ fps }));
    const [timescale, duration] = readUint32s(only(boxes, 'mdhd'), 12, 2);
    assert.equal(duration / timescale, 3 / fps);
    assert.deepEqual(readUint32s(only(boxes, 'stts'), 4, 3), [1, 3, timescale / fps]);
    const [movieTimescale, movieDuration] = readUint32s(only(boxes, 'mvhd'), 12, 2);
    assert.equal(movieDuration / movieTimescale, 3 / fps);
    assert.equal(only(boxes, 'tkhd').body.getUint32(20), movieDuration);
  }
});

test('avc1 traz o tamanho e a configuração do codificador', () => {
  const boxes = parseBoxes(mux());
  const { body } = only(boxes, 'avc1');
  assert.deepEqual([body.getUint16(24), body.getUint16(26)], [1620, 1080]);
  const tkhd = only(boxes, 'tkhd').body;
  assert.deepEqual([tkhd.getUint32(76), tkhd.getUint32(80)], [1620 * 65536, 1080 * 65536]);
  assert.deepEqual(bytesOf(only(boxes, 'avcC')), [...AVCC]);
});

test('colr descreve as cores do codificador', () => {
  const colr = (colorSpace) => {
    const bytes = bytesOf(only(parseBoxes(mux({ colorSpace })), 'colr'));
    assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'nclx');
    return bytes.slice(4);
  };
  assert.deepEqual(
    colr({ primaries: 'smpte170m', transfer: 'iec61966-2-1', matrix: 'bt470bg', fullRange: true }),
    [0, 6, 0, 13, 0, 5, 0x80],
  );
  const bt709 = [0, 1, 0, 1, 0, 1, 0];
  assert.deepEqual(colr(undefined), bt709);
  assert.deepEqual(colr({ primaries: null, transfer: null, matrix: null, fullRange: null }), bt709);
});

test('aceita dados que são parte de um buffer maior', () => {
  const data = new Uint8Array([99, 1, 2, 99]).subarray(1, 3);
  const mdat = only(parseBoxes(mux({ chunks: [{ data, key: true }] })), 'mdat');
  assert.deepEqual(bytesOf(mdat), [1, 2]);
});

/** Monta a configuração a partir dos bits do SPS e a lê de volta. */
function configFrom(bits) {
  const padded = `${bits}1`.padEnd(Math.ceil((bits.length + 1) / 8) * 8, '0');
  const sps = [];
  for (const byte of padded.match(/.{8}/g).map((text) => parseInt(text, 2))) {
    if (byte <= 3 && sps.at(-1) === 0 && sps.at(-2) === 0) sps.push(3);
    sps.push(byte);
  }
  return new Uint8Array([1, 100, 0, 40, 255, 225, 0, sps.length + 1, 0x67, ...sps, 1, 0, 2, 0x68, 0xee]);
}
const ue = (value) => (value + 1).toString(2).padStart(2 * (value + 1).toString(2).length - 1, '0');
const HIGH_LEVEL_4 = '01100100' + '00000000' + '00101000' + ue(0);
const NO_REORDER_120X68 = ue(0) + ue(2) + ue(1) + '0' + ue(119) + ue(67) + '1' + '1';

test('recorte entra no SPS e preserva o resto', () => {
  const vui = '1' + '0'.repeat(40) + '1011'; // os zeros exigem bytes de proteção
  const before = HIGH_LEVEL_4 + ue(1) + ue(0) + ue(0) + '0' + '0' + NO_REORDER_120X68;
  assert.deepEqual(
    [...cropAvcC(configFrom(before + '0' + vui), 12, 8)],
    [...configFrom(before + '1' + ue(0) + ue(6) + ue(0) + ue(4) + vui)],
  );
});

test('recorte soma ao que o codificador já pediu', () => {
  const before = HIGH_LEVEL_4 + ue(1) + ue(0) + ue(0) + '0' + '0' + NO_REORDER_120X68;
  assert.deepEqual(
    [...cropAvcC(configFrom(before + '1' + ue(0) + ue(1) + ue(0) + ue(2) + '0'), 4, 8)],
    [...configFrom(before + '1' + ue(0) + ue(3) + ue(0) + ue(6) + '0')],
  );
});

test('recorte entende perfil Main e listas de escala', () => {
  const main = '01001101' + '00000000' + '00101000' + ue(0) + NO_REORDER_120X68;
  // Primeira lista presente: delta -8 (ue 16) encerra a leitura dela; as outras sete, ausentes.
  const scaled = HIGH_LEVEL_4 + ue(1) + ue(0) + ue(0) + '0' + '1' + '1' + ue(16) + '0000000' + NO_REORDER_120X68;
  for (const before of [main, scaled]) {
    assert.deepEqual(
      [...cropAvcC(configFrom(before + '0' + '0'), 0, 8)],
      [...configFrom(before + '1' + ue(0) + ue(0) + ue(0) + ue(4) + '0')],
    );
  }
});

test('sem recorte a configuração não muda', () => {
  assert.equal(cropAvcC(AVCC, 0, 0), AVCC);
});

test('encontra um SPS em qualquer posição do quadro', () => {
  const slice = [0, 0, 0, 3, 0x65, 0x67, 0x67]; // os dados não contam, só o tipo da unidade
  const sps = [0, 0, 0, 2, 0x27, 9];
  assert.equal(hasSps(new Uint8Array(slice), AVCC), false);
  assert.equal(hasSps(new Uint8Array([...slice, ...sps]), AVCC), true);
  assert.equal(hasSps(new Uint8Array([...sps, ...slice]), AVCC), true);
  const shortLengths = new Uint8Array([1, 100, 0, 40, 253, 225, 0, 0]); // tamanhos de 2 bytes
  assert.equal(hasSps(new Uint8Array([0, 1, 0x65, 0, 1, 0x67]), shortLengths), true);
});
