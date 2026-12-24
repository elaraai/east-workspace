#!/usr/bin/env node
// Holds the hardening of a released Linux binary.
//
// Why this exists
// ---------------
// east-c's build states its hardening on every target (east_c_harden in
// libs/east-c/packages/east-c/CMakeLists.txt): position-independent code, a
// GOT made read-only and bound at load, a stack that is not executable, the
// stack protector and _FORTIFY_SOURCE. Each is a compiler or linker flag that
// a toolchain may also turn on or off by default, a compiler may not take, and
// EAST_HARDENING=OFF leaves out — and a binary built without one runs exactly
// as one built with it. Nothing in the build notices one going missing.
//
// So: assert each property on the built ELF file, naming the one it lacks.
//
//   position-independent   ELF type DYN: a PIE executable, or a shared library
//   RELRO                  a PT_GNU_RELRO segment
//   BIND_NOW               DT_BIND_NOW, DF_BIND_NOW in DT_FLAGS, or DF_1_NOW
//                          in DT_FLAGS_1
//   non-executable stack   a PT_GNU_STACK segment without PF_X (without one,
//                          the kernel maps the stack executable)
//   stack protector        an import of __stack_chk_fail
//   _FORTIFY_SOURCE        an import of at least one other __*_chk function;
//                          where there is none, how its sources were compiled
//
// The compiler makes a call a checked one only where it knows the size of the
// buffer written to. A library that writes to none such (east-c-llm: every
// buffer is a C++ container's) is the same code with the flag and without it,
// and the file cannot say which it was. With --compile-commands, the build's
// compile_commands.json says it instead: each source of the library's target
// was compiled with _FORTIFY_SOURCE and optimised, or the property is missing.
//
// Usage
// -----
//   node scripts/check-hardening.mjs [--compile-commands <json>] <binary> [<binary> ...]
//
// The json is what CMake writes for -DCMAKE_EXPORT_COMPILE_COMMANDS=ON.
// Each file is the east-c CLI, or a shared library built from east-c. Exit 0
// when every file has every property, 1 when one lacks one, 2 when a file
// cannot be checked.

import fs from 'node:fs';
import path from 'node:path';

const files = process.argv.slice(2);
let commandsFile = null;
if (files[0] === '--compile-commands') [, commandsFile = null] = files.splice(0, 2);
if (files.length === 0 || files.some(f => f.startsWith('-'))) {
  console.error('Usage: node scripts/check-hardening.mjs [--compile-commands <json>] <binary> [<binary> ...]');
  process.exit(2);
}
/** Each source's compile command, as CMake wrote them; null when none were given. */
const commands = commandsFile === null ? null : JSON.parse(fs.readFileSync(commandsFile, 'utf8'));

/**
 * Whether a compile command turns _FORTIFY_SOURCE on: defined last at 1 or
 * above, and optimised last at -O1 or above, without which it does nothing.
 */
function fortifies(command) {
  let level = 0, optimised = false;
  for (const flag of command.split(/\s+/)) {
    const defined = /^-D_FORTIFY_SOURCE=(\d+)$/.exec(flag);
    if (defined) level = Number(defined[1]);
    else if (flag === '-U_FORTIFY_SOURCE') level = 0;
    else if (/^-O/.test(flag)) optimised = flag !== '-O0';
  }
  return level >= 1 && optimised;
}

/**
 * What the compile commands say of _FORTIFY_SOURCE for a library: the number
 * of its target's sources, and those compiled without it.
 */
function compiled(file) {
  const target = path.basename(file).replace(/^lib/, '').replace(/\.so$/, '');
  const own = commands.filter(({ command, output }) => (output ?? command).includes(`CMakeFiles/${target}.dir/`));
  return { target, sources: own.length, without: own.filter(({ command }) => !fortifies(command)).map(({ file: source }) => source) };
}

const ET_DYN = 3;
const PT_DYNAMIC = 2;
const PT_GNU_STACK = 0x6474e551;
const PT_GNU_RELRO = 0x6474e552;
const PF_X = 1;
const DT_NULL = 0n;
const DT_BIND_NOW = 24n;
const DT_FLAGS = 30n;
const DT_FLAGS_1 = 0x6ffffffbn;
const DF_BIND_NOW = 0x8n;
const DF_1_NOW = 0x1n;
const SHN_UNDEF = 0;

/** Files whose _FORTIFY_SOURCE the compile commands showed, and how many sources they name. */
const shownByCommands = new Map();

/** What `file` lacks, one line each; a string when it cannot be checked. */
function lacks(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 64 || buf.readUInt32BE(0) !== 0x7f454c46) return `${file}: not an ELF file — nothing to check.`;
  if (buf[4] !== 2 || buf[5] !== 1) {
    return `${file}: only 64-bit little-endian ELF is supported (class ${buf[4]}, data ${buf[5]}).`;
  }

  const type = buf.readUInt16LE(0x10);
  const phoff = Number(buf.readBigUInt64LE(0x20));
  const shoff = Number(buf.readBigUInt64LE(0x28));
  const phentsize = buf.readUInt16LE(0x36);
  const phnum = buf.readUInt16LE(0x38);
  const shentsize = buf.readUInt16LE(0x3a);
  const shnum = buf.readUInt16LE(0x3c);
  const shstrndx = buf.readUInt16LE(0x3e);

  const segments = [];
  for (let i = 0; i < phnum; i++) {
    const o = phoff + i * phentsize;
    segments.push({
      type: buf.readUInt32LE(o),
      flags: buf.readUInt32LE(o + 4),
      offset: Number(buf.readBigUInt64LE(o + 8)),
      filesz: Number(buf.readBigUInt64LE(o + 32)),
    });
  }

  const sections = [];
  for (let i = 0; i < shnum; i++) {
    const o = shoff + i * shentsize;
    sections.push({
      nameOff: buf.readUInt32LE(o),
      offset: Number(buf.readBigUInt64LE(o + 24)),
      size: Number(buf.readBigUInt64LE(o + 32)),
      link: buf.readUInt32LE(o + 40),
      entsize: Number(buf.readBigUInt64LE(o + 56)),
    });
  }
  const str = (sec, off) => {
    const start = sec.offset + off;
    const end = buf.indexOf(0, start);
    return buf.toString('utf8', start, end);
  };
  if (sections[shstrndx]) for (const s of sections) s.name = str(sections[shstrndx], s.nameOff);
  const byName = name => sections.find(s => s.name === name);

  // The dynamic entries, read through PT_DYNAMIC
  const dynamic = new Map();
  const dynSegment = segments.find(s => s.type === PT_DYNAMIC);
  if (dynSegment) {
    for (let o = dynSegment.offset; o + 16 <= dynSegment.offset + dynSegment.filesz; o += 16) {
      const tag = buf.readBigInt64LE(o);
      if (tag === DT_NULL) break;
      dynamic.set(tag, buf.readBigUInt64LE(o + 8));
    }
  }

  // The functions the file imports: its undefined dynamic symbols
  const imports = new Set();
  const dynsym = byName('.dynsym');
  if (dynsym) {
    const dynstr = sections[dynsym.link];
    const entsize = dynsym.entsize || 24;
    for (let i = 1; i < Math.floor(dynsym.size / entsize); i++) {
      const o = dynsym.offset + i * entsize;
      if (buf.readUInt16LE(o + 6) !== SHN_UNDEF) continue;
      const name = str(dynstr, buf.readUInt32LE(o));
      if (name) imports.add(name);
    }
  }

  const missing = [];
  if (type !== ET_DYN) {
    missing.push(`position-independent: the ELF type is ${type === 2 ? 'EXEC' : type}, not DYN (built without -fPIE/-pie)`);
  }
  if (!segments.some(s => s.type === PT_GNU_RELRO)) {
    missing.push('RELRO: no PT_GNU_RELRO segment (linked without -z relro)');
  }
  const bindNow = dynamic.has(DT_BIND_NOW) ||
    ((dynamic.get(DT_FLAGS) ?? 0n) & DF_BIND_NOW) !== 0n ||
    ((dynamic.get(DT_FLAGS_1) ?? 0n) & DF_1_NOW) !== 0n;
  if (!bindNow) missing.push('BIND_NOW: symbols are bound lazily (linked without -z now)');
  const stack = segments.find(s => s.type === PT_GNU_STACK);
  if (!stack) {
    missing.push('non-executable stack: no PT_GNU_STACK segment, so the stack is mapped executable');
  } else if (stack.flags & PF_X) {
    missing.push('non-executable stack: PT_GNU_STACK asks for an executable stack (linked without -z noexecstack, or an object asked for one)');
  }
  if (!dynsym) missing.push('imports: no .dynsym section, so neither the stack protector nor _FORTIFY_SOURCE can be seen');
  else {
    if (!imports.has('__stack_chk_fail')) {
      missing.push('stack protector: no import of __stack_chk_fail (built without -fstack-protector-strong)');
    }
    const fortified = [...imports].filter(n => /^__\w+_chk$/.test(n) && n !== '__stack_chk_fail');
    if (fortified.length === 0 && commands === null) {
      missing.push('_FORTIFY_SOURCE: no import of a __*_chk function (built without -D_FORTIFY_SOURCE at -O1 or above)');
    } else if (fortified.length === 0) {
      const { target, sources, without } = compiled(file);
      if (sources === 0) missing.push(`_FORTIFY_SOURCE: no import of a __*_chk function, and ${commandsFile} compiles no source of a target ${target}`);
      else if (without.length > 0) missing.push(`_FORTIFY_SOURCE: no import of a __*_chk function, and compiled without -D_FORTIFY_SOURCE at -O1 or above: ${without.join(', ')}`);
      else shownByCommands.set(file, sources);
    }
  }
  return missing;
}

let failed = false;
for (const file of files) {
  const result = lacks(file);
  if (typeof result === 'string') {
    console.error(result);
    process.exit(2);
  }
  if (result.length === 0) {
    const sources = shownByCommands.get(file);
    const how = sources === undefined ? '' : ` (as its ${sources} source(s) were compiled: it writes to no buffer whose size the compiler knows)`;
    console.log(`${file}: PIE, RELRO, BIND_NOW, non-executable stack, stack protector, _FORTIFY_SOURCE${how}. OK.`);
    continue;
  }
  failed = true;
  console.error(`${file} lacks hardening east-c is built with:\n`);
  for (const line of result) console.error(`  ${line}`);
  console.error('');
}

if (failed) {
  console.error(`east_c_harden (libs/east-c/packages/east-c/CMakeLists.txt) states each of
these on every east-c target. A build with EAST_HARDENING=OFF, a configure
whose compiler did not take a flag (check_c_compiler_flag), or a target added
outside the directories east_c_harden walks leaves it out.`);
  process.exit(1);
}
