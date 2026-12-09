import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../check-hardening.mjs', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-hardening-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const PT_DYNAMIC = 2;
const PT_GNU_STACK = 0x6474e551;
const PT_GNU_RELRO = 0x6474e552;
const PF_R = 4, PF_W = 2, PF_X = 1;
const DT_FLAGS = 30n, DT_FLAGS_1 = 0x6ffffffbn;

/**
 * A 64-bit little-endian ELF file holding only what the check reads: its
 * type, its program headers (each segment named by type and flags, with a
 * PT_DYNAMIC over `dynamic`), and section headers for .dynstr, .dynsym (one
 * undefined symbol per name in `imports`) and .shstrtab.
 */
function elf({ type = 3, segments = [], dynamic = [], imports = [] }) {
  const dynstr = Buffer.from(['', ...imports, ''].join('\0'));
  const dynsym = Buffer.alloc(24 * (imports.length + 1));
  let nameOff = 1;
  imports.forEach((name, i) => {
    dynsym.writeUInt32LE(nameOff, 24 * (i + 1));
    dynsym[24 * (i + 1) + 4] = 0x12; // global function, st_shndx 0: undefined
    nameOff += Buffer.byteLength(name) + 1;
  });
  const dyn = Buffer.alloc(16 * (dynamic.length + 1));
  dynamic.forEach(([tag, value], i) => {
    dyn.writeBigInt64LE(tag, 16 * i);
    dyn.writeBigUInt64LE(value, 16 * i + 8);
  });
  const shstrtab = Buffer.from('\0.shstrtab\0.dynstr\0.dynsym\0');

  const phdrs = [...segments, { type: PT_DYNAMIC, flags: PF_R | PF_W }];
  const phoff = 64;
  let at = phoff + 56 * phdrs.length;
  const place = b => { const o = at; at += b.length; return o; };
  const dynOff = place(dyn), dynstrOff = place(dynstr), dynsymOff = place(dynsym), shstrOff = place(shstrtab);
  const shoff = at;
  const out = Buffer.alloc(shoff + 64 * 4);

  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]).copy(out, 0);
  out.writeUInt16LE(type, 0x10);
  out.writeUInt16LE(0x3e, 0x12);
  out.writeUInt32LE(1, 0x14);
  out.writeBigUInt64LE(BigInt(phoff), 0x20);
  out.writeBigUInt64LE(BigInt(shoff), 0x28);
  out.writeUInt16LE(64, 0x34);
  out.writeUInt16LE(56, 0x36);
  out.writeUInt16LE(phdrs.length, 0x38);
  out.writeUInt16LE(64, 0x3a);
  out.writeUInt16LE(4, 0x3c);
  out.writeUInt16LE(1, 0x3e);

  phdrs.forEach(({ type: t, flags }, i) => {
    const o = phoff + 56 * i;
    out.writeUInt32LE(t, o);
    out.writeUInt32LE(flags, o + 4);
    if (t === PT_DYNAMIC) {
      out.writeBigUInt64LE(BigInt(dynOff), o + 8);
      out.writeBigUInt64LE(BigInt(dyn.length), o + 32);
    }
  });
  dyn.copy(out, dynOff);
  dynstr.copy(out, dynstrOff);
  dynsym.copy(out, dynsymOff);
  shstrtab.copy(out, shstrOff);

  // [null, .shstrtab, .dynstr, .dynsym]
  const section = (i, name, kind, offset, size, link, entsize) => {
    const o = shoff + 64 * i;
    out.writeUInt32LE(name, o);
    out.writeUInt32LE(kind, o + 4);
    out.writeBigUInt64LE(BigInt(offset), o + 24);
    out.writeBigUInt64LE(BigInt(size), o + 32);
    out.writeUInt32LE(link, o + 40);
    out.writeBigUInt64LE(BigInt(entsize), o + 56);
  };
  section(1, 1, 3, shstrOff, shstrtab.length, 0, 0);
  section(2, 11, 3, dynstrOff, dynstr.length, 0, 0);
  section(3, 19, 11, dynsymOff, dynsym.length, 2, 24);
  return out;
}

const HARDENED = {
  type: 3,
  segments: [{ type: PT_GNU_RELRO, flags: PF_R }, { type: PT_GNU_STACK, flags: PF_R | PF_W }],
  dynamic: [[DT_FLAGS, 0x8n], [DT_FLAGS_1, 0x08000001n]],
  imports: ['__stack_chk_fail', '__memcpy_chk', 'malloc'],
};

let n = 0;
function check(spec) {
  const file = path.join(dir, `elf-${n++}`);
  fs.writeFileSync(file, elf(spec));
  const r = spawnSync(process.execPath, [SCRIPT, file], { encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr };
}

describe('check-hardening', () => {
  it('passes a binary with every property', () => {
    const r = check(HARDENED);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /OK\./);
  });

  it('takes BIND_NOW from DT_FLAGS_1 alone', () => {
    const r = check({ ...HARDENED, dynamic: [[DT_FLAGS_1, 0x1n]] });
    assert.equal(r.status, 0, r.out);
  });

  const cases = [
    ['a non-PIE executable', { type: 2 }, /position-independent: the ELF type is EXEC, not DYN/],
    ['no RELRO', { segments: [HARDENED.segments[1]] }, /RELRO: no PT_GNU_RELRO segment/],
    ['lazy binding', { dynamic: [] }, /BIND_NOW: symbols are bound lazily/],
    ['no PT_GNU_STACK', { segments: [HARDENED.segments[0]] },
      /non-executable stack: no PT_GNU_STACK segment/],
    ['an executable stack', { segments: [HARDENED.segments[0], { type: PT_GNU_STACK, flags: PF_R | PF_W | PF_X }] },
      /non-executable stack: PT_GNU_STACK asks for an executable stack/],
    ['no stack protector', { imports: ['__memcpy_chk'] }, /stack protector: no import of __stack_chk_fail/],
    ['no fortified call', { imports: ['__stack_chk_fail', 'memcpy'] },
      /_FORTIFY_SOURCE: no import of a __\*_chk function/],
  ];
  for (const [what, change, message] of cases) {
    it(`fails on ${what}, naming that property alone`, () => {
      const r = check({ ...HARDENED, ...change });
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, message);
      const named = r.out.split('\n').filter(l => /^ {2}\S/.test(l));
      assert.equal(named.length, 1, r.out);
    });
  }

  it('names every property a binary lacks', () => {
    const r = check({ type: 2, segments: [], dynamic: [], imports: ['memcpy'] });
    assert.equal(r.status, 1, r.out);
    for (const p of ['position-independent', 'RELRO', 'BIND_NOW', 'non-executable stack', 'stack protector', '_FORTIFY_SOURCE']) {
      assert.match(r.out, new RegExp(`^  ${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`, 'm'), r.out);
    }
  });

  it('refuses a file that is not ELF', () => {
    const file = path.join(dir, 'not-elf');
    fs.writeFileSync(file, 'not an ELF file at all, but long enough to have a header of sixty-four bytes');
    const r = spawnSync(process.execPath, [SCRIPT, file], { encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /not an ELF file/);
  });
});
