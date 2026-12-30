import { test } from 'node:test';
import assert from 'node:assert/strict';
import { muxMp4 } from '../../site/src/export/mp4.js';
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
