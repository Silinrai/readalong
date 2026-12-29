// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import { HlcGenerator, hlcCompare, hlcPack, hlcParse, mergeFields, setField } from '@/libs/crdt';
import type { FieldsObject, Hlc } from '@/types/replica';

const DEV_A = 'dev-a';
const DEV_B = 'dev-b';

const hlc = (ms: number, counter = 0, dev = DEV_A): Hlc => hlcPack(ms, counter, dev);

describe('HLC pack/parse', () => {
  test('roundtrips physicalMs + counter + deviceId', () => {
    const packed = hlcPack(1700000000000, 7, 'device-xyz');
    const parsed = hlcParse(packed);
    expect(parsed.physicalMs).toBe(1700000000000);
    expect(parsed.counter).toBe(7);
    expect(parsed.deviceId).toBe('device-xyz');
  });

  test('format is 13-hex-ms - 8-hex-counter - deviceId', () => {
    const packed = hlcPack(0, 0, 'd');
    expect(packed).toBe('0000000000000-00000000-d');
    const max = hlcPack(0xfffffffffffff, 0xffffffff, 'd');
    expect(max).toBe('fffffffffffff-ffffffff-d');
  });

  test('lexicographic order matches temporal order across 1000 random HLCs', () => {
    const samples: { ms: number; counter: number; packed: Hlc }[] = [];
    for (let i = 0; i < 1000; i++) {
      const ms = Math.floor(Math.random() * 0x100000000);
      const counter = Math.floor(Math.random() * 0x10000);
      samples.push({ ms, counter, packed: hlcPack(ms, counter, DEV_A) });
    }
    const lex = [...samples].sort((a, b) =>
      a.packed < b.packed ? -1 : a.packed > b.packed ? 1 : 0,
    );
    const temporal = [...samples].sort((a, b) => a.ms - b.ms || a.counter - b.counter);
    expect(lex.map((s) => s.packed)).toEqual(temporal.map((s) => s.packed));
  });

  test('compare returns -1, 0, 1', () => {
    expect(hlcCompare(hlc(1), hlc(2))).toBe(-1);
    expect(hlcCompare(hlc(2), hlc(2))).toBe(0);
    expect(hlcCompare(hlc(3), hlc(2))).toBe(1);
  });
});

describe('HlcGenerator', () => {
  test('strictly monotonic across calls in the same ms', () => {
    const now = vi.fn(() => 1000);
    const gen = new HlcGenerator(DEV_A, now);
    const a = gen.next();
    const b = gen.next();
    const c = gen.next();
    expect(hlcCompare(a, b)).toBe(-1);
    expect(hlcCompare(b, c)).toBe(-1);
    expect(hlcParse(a).counter).toBe(0);
    expect(hlcParse(b).counter).toBe(1);
    expect(hlcParse(c).counter).toBe(2);
  });

  test('counter resets when physical clock advances', () => {
    let t = 1000;
    const now = () => t;
    const gen = new HlcGenerator(DEV_A, now);
    gen.next();
    gen.next();
    expect(hlcParse(gen.next()).counter).toBe(2);
    t = 2000;
    expect(hlcParse(gen.next()).counter).toBe(0);
  });

  test('absorbs remote HLC: next() > any observed remote', () => {
    const t = 1000;
    const gen = new HlcGenerator(DEV_A, () => t);
    const remote = hlcPack(5000, 0, DEV_B);
    gen.observe(remote);
    const next = gen.next();
    expect(hlcCompare(remote, next)).toBe(-1);
  });

  test('survives clock regression by holding the higher physical time', () => {
    let t = 5000;
    const gen = new HlcGenerator(DEV_A, () => t);
    const a = gen.next();
    t = 3000;
    const b = gen.next();
    expect(hlcCompare(a, b)).toBe(-1);
  });

  test('serialize/restore preserves state', () => {
    const t = 1000;
    const gen = new HlcGenerator(DEV_A, () => t);
    gen.next();
    gen.next();
    const snapshot = gen.serialize();
    const gen2 = HlcGenerator.restore(snapshot, DEV_A, () => t);
    expect(hlcParse(gen2.next()).counter).toBe(2);
  });
});

describe('setField', () => {
  test('writes envelope with v, t, s', () => {
    const fields = setField({}, 'name', 'Foo', hlc(100), DEV_A);
    expect(fields['name']).toEqual({ v: 'Foo', t: hlc(100), s: DEV_A });
  });

  test('replaces an existing field with a newer HLC', () => {
    const old = setField({}, 'name', 'Old', hlc(100), DEV_A);
    const next = setField(old, 'name', 'New', hlc(200), DEV_A);
    expect(next['name']).toEqual({ v: 'New', t: hlc(200), s: DEV_A });
  });

  test('returns a new object (immutable)', () => {
    const a: FieldsObject = {};
    const b = setField(a, 'x', 1, hlc(1), DEV_A);
    expect(a).not.toBe(b);
    expect(a).toEqual({});
  });
});

describe('mergeFields (CRDT properties)', () => {
  test('commutativity: merge(a, b) === merge(b, a)', () => {
    const a = setField({}, 'name', 'Foo', hlc(100), DEV_A);
    const b = setField({}, 'enabled', true, hlc(150), DEV_B);
    expect(mergeFields(a, b)).toEqual(mergeFields(b, a));
  });

  test('associativity: merge(merge(a, b), c) === merge(a, merge(b, c))', () => {
    const a = setField({}, 'x', 1, hlc(100), DEV_A);
    const b = setField({}, 'y', 2, hlc(150), DEV_B);
    const c = setField({}, 'z', 3, hlc(200), DEV_A);
    expect(mergeFields(mergeFields(a, b), c)).toEqual(mergeFields(a, mergeFields(b, c)));
  });

  test('idempotence: merge(a, a) === a', () => {
    const a = setField({}, 'name', 'Foo', hlc(100), DEV_A);
    expect(mergeFields(a, a)).toEqual(a);
  });

  test('preserves fields unique to each side', () => {
    const a = setField({}, 'name', 'Foo', hlc(100), DEV_A);
    const b = setField({}, 'enabled', true, hlc(150), DEV_B);
    const merged = mergeFields(a, b);
    expect(merged['name']?.v).toBe('Foo');
    expect(merged['enabled']?.v).toBe(true);
  });

  test('larger HLC wins on same-field collision', () => {
    const a = setField({}, 'name', 'Foo', hlc(100), DEV_A);
    const b = setField({}, 'name', 'Bar', hlc(200), DEV_B);
    expect(mergeFields(a, b)['name']?.v).toBe('Bar');
    expect(mergeFields(b, a)['name']?.v).toBe('Bar');
  });

  test('ties on HLC: deterministic deviceId tiebreak', () => {
    const a = setField({}, 'name', 'Foo', hlcPack(100, 0, 'aaa'), 'aaa');
    const b = setField({}, 'name', 'Bar', hlcPack(100, 0, 'bbb'), 'bbb');
    expect(mergeFields(a, b)).toEqual(mergeFields(b, a));
  });
});
