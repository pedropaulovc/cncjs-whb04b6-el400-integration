const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { GrblSimulator } = require('../simulator/grbl.cjs');

function machine() {
  const lines = [];
  const sim = new GrblSimulator(line => lines.push(line));
  return { sim, lines, command: line => sim.input(Buffer.from(line + '\n')) };
}

test('G10 applies modal words without queuing a move', () => {
  const { sim, command, lines } = machine();
  command('G20');
  command('G21 G10 L20 P1 X0');
  command('$G');
  assert.match(lines.at(-2), / G21 /);
  assert.equal(sim.motion, null);
  command('G91 G1 X1 F60');
  sim.tick(1);
  assert.equal(sim.position[0], 1);
});

test('fragmented jog stream reports intermediate and completed machine coordinates', () => {
  const { sim, lines } = machine();
  sim.input('$J=G91 G21 X');
  sim.input('10 F600\n?');
  assert.equal(lines.at(-2), 'ok');
  assert.match(lines.at(-1), /^<Jog\|MPos:0.000,0.000,0.000/);
  sim.tick(0.5);
  sim.input('?');
  assert.match(lines.at(-1), /^<Jog\|MPos:5.000,0.000,0.000/);
  sim.tick(0.5);
  sim.input('?');
  assert.match(lines.at(-1), /^<Idle\|MPos:10.000,0.000,0.000/);
});

test('feed hold pauses programmed motion and cycle start resumes it', () => {
  const { sim, command } = machine();
  command('G91 G1 X10 F60');
  sim.tick(1);
  sim.input('!'); sim.tick(20);
  assert.equal(sim.position[0], 1);
  sim.input('~'); sim.tick(1);
  assert.equal(sim.position[0], 2);
  assert.equal(sim.state, 'Run');
});

test('realtime overrides interleave with fragmented G-code without acknowledgments or parser changes', () => {
  const { sim, lines, command } = machine();
  sim.input('G1 X10 F');
  sim.input(Buffer.from([0x91, 0x93, 0x9b, 0x9d]));
  assert.equal(lines.length, 1);
  sim.input('600 M3 S500\n?');
  assert.equal(lines.at(-2), 'ok');
  assert.match(lines.at(-1), /\|FS:666,445\|Ov:111,100,89\|A:S>/);
  command('$G');
  assert.match(lines.at(-2), / M3 .* F600 S500\]/);
  sim.tick(0.5);
  assert.equal(sim.position[0], 5.55);
});

test('feed overrides change active and queued program timing and preserve hold', () => {
  const { sim, command, lines } = machine();
  command('G91 G1 X3 F60'); command('G1 X3');
  sim.tick(1);
  sim.input('!');
  sim.input(Buffer.from(Array(10).fill(0x91)));
  sim.tick(10); sim.input('?');
  assert.equal(sim.position[0], 1);
  assert.match(lines.at(-1), /^<Hold:0.*\|FS:0,0\|Ov:200,100,100>/);
  sim.input('~'); sim.tick(2);
  assert.equal(sim.position[0], 5);
  sim.input(Buffer.from([0x90])); sim.tick(1);
  assert.equal(sim.position[0], 6);
  assert.equal(sim.state, 'Idle');
});

for (const [name, increase, decrease, reset, field] of [
  ['feed', 0x91, 0x92, 0x90, 'feedOverride'],
  ['spindle', 0x9a, 0x9b, 0x99, 'spindleOverride'],
]) test(`${name} overrides clamp at stock GRBL limits and reset independently`, () => {
  const { sim, lines } = machine();
  sim.input(Buffer.from(Array(30).fill(increase)));
  assert.equal(sim[field], 200);
  sim.input(Buffer.from(Array(30).fill(decrease)));
  assert.equal(sim[field], 10);
  sim.input(Buffer.from([reset]));
  assert.equal(sim[field], 100);
  assert.equal(lines.length, 1);
});

test('fine override bytes adjust by one percentage point', () => {
  const { sim } = machine();
  sim.input(Buffer.from([0x93, 0x9c]));
  assert.equal(sim.feedOverride, 101);
  assert.equal(sim.spindleOverride, 101);
  sim.input(Buffer.from([0x94, 0x9d]));
  assert.equal(sim.feedOverride, 100);
  assert.equal(sim.spindleOverride, 100);
});

test('jogging ignores feed and rapid overrides while respecting axis maximum rates', () => {
  const { sim, command, lines } = machine();
  sim.input(Buffer.from([0x92, 0x97]));
  command('$J=G91 X100 F600');
  sim.tick(1); sim.input('?');
  assert.equal(sim.position[0], 10);
  assert.match(lines.at(-1), /\|FS:600,0\|Ov:90,25,100>/);
  sim.input(Buffer.from([0x85]));
  command('$J=G91 Z100 F6000'); sim.tick(3);
  assert.equal(sim.position[2], 50);
});

test('rapid override affects G0 independently of feed override', () => {
  const { sim, command, lines } = machine();
  sim.input(Buffer.from([0x92, 0x97]));
  command('G0 X100'); sim.tick(1); sim.input('?');
  assert.equal(sim.position[0], 12.5);
  assert.match(lines.at(-1), /\|FS:750,0\|Ov:90,25,100>/);
  sim.input(Buffer.from([0x96])); sim.tick(1);
  assert.equal(sim.position[0], 37.5);
  sim.input(Buffer.from([0x95])); sim.tick(1);
  assert.equal(sim.position[0], 87.5);
});

test('feed override cannot exceed the maximum rate of a participating axis', () => {
  const { sim, command, lines } = machine();
  command('G1 Z100 F900');
  sim.input(Buffer.from(Array(10).fill(0x91))); sim.tick(3); sim.input('?');
  assert.equal(sim.position[2], 50);
  assert.match(lines.at(-1), /\|FS:1000,0\|Ov:200,100,100>/);
});

test('diagonal motion caps each participating axis and zero-length moves finish', () => {
  const { sim, command, lines } = machine();
  command('G0 X100 Z100'); sim.tick(3);
  assert.equal(sim.position[0], 50);
  assert.equal(sim.position[2], 50);
  sim.tick(3);
  command('G0 X100 Z100'); sim.input('?');
  assert.doesNotMatch(lines.at(-1), /Infinity|NaN/);
  sim.tick(0);
  assert.equal(sim.state, 'Idle');
});

test('spindle status follows overrides and M3/M4/M5 without changing programmed RPM', () => {
  const { sim, command, lines } = machine();
  command('M3 S600');
  sim.input(Buffer.from([0x9a])); sim.input('?');
  assert.match(lines.at(-1), /\|FS:0,660\|Ov:100,100,110\|A:S>/);
  command('M4'); sim.input('?');
  assert.match(lines.at(-1), /\|FS:0,660\|.*\|A:C>/);
  sim.input(Buffer.from(Array(10).fill(0x9a))); sim.input('?');
  assert.match(lines.at(-1), /\|FS:0,1000\|Ov:100,100,200\|A:C>/);
  command('$G');
  assert.match(lines.at(-2), / M4 .* S600\]/);
  command('M5'); sim.input('?');
  assert.match(lines.at(-1), /\|FS:0,0\|Ov:100,100,200>/);
  command('M3 S0'); sim.input('?');
  assert.match(lines.at(-1), /\|FS:0,0\|/);
});

test('soft reset restores all overrides and stops the spindle', () => {
  const { sim, command, lines } = machine();
  command('M3 S500');
  sim.input(Buffer.from([0x91, 0x97, 0x9a, 0x18])); sim.input('?');
  assert.match(lines.at(-2), /^Grbl 1.1h/);
  assert.match(lines.at(-1), /\|FS:0,0\|Ov:100,100,100>/);
});

test('mist and flood coexist across blocks and M9 clears both', () => {
  const { sim, command, lines } = machine();
  command('$I');
  assert.ok(lines.includes('[OPT:VM,15,128]'));
  command('M7'); command('$G');
  assert.match(lines.at(-2), / M5 M7 T0 /);
  command('M8'); command('$G');
  assert.match(lines.at(-2), / M5 M7 M8 T0 /);
  const Parser = require('cncjs/dist/cncjs/server/controllers/Grbl/GrblLineParserResultParserState').default;
  assert.deepEqual(Parser.parse(lines.at(-2)).payload.modal.coolant, ['M7', 'M8']);
  command('M3 S500'); sim.input('?');
  assert.match(lines.at(-1), /\|A:SFM>/);
  command('M9'); sim.input('?');
  assert.match(lines.at(-1), /\|A:S>/);
  command('M8'); command('M7'); command('$G');
  assert.match(lines.at(-2), / M3 M7 M8 T0 /);
  command('M9'); command('M5'); sim.input('?');
  assert.doesNotMatch(lines.at(-1), /\|A:/);
});

test('realtime coolant toggles update modal state independently and emit no ACK', () => {
  const { sim, command, lines } = machine();
  sim.input(Buffer.from([0xa0, 0xa1]));
  assert.equal(lines.length, 1);
  sim.input('?');
  assert.match(lines.at(-1), /\|A:FM>/);
  sim.input(Buffer.from([0xa0])); command('$G');
  assert.match(lines.at(-2), / M5 M7 T0 /);
  sim.input(Buffer.from([0xa1])); command('$G');
  assert.match(lines.at(-2), / M5 M9 T0 /);
  sim.state = 'Alarm';
  sim.input(Buffer.from([0xa0, 0xa1]));
  assert.equal(sim.coolantMode, 'off');
});

test('conflicting coolant words fail and soft reset turns all accessories off', () => {
  const { sim, command, lines } = machine();
  for (const line of ['M7 M8', 'M7 M9', 'M8 M9']) {
    command(line);
    assert.equal(lines.at(-1), 'error:21');
    assert.equal(sim.coolantMode, 'off');
  }
  command('M4 S500'); command('M8'); command('M7');
  sim.input(Buffer.from([0x18])); command('$G');
  assert.match(lines.at(-2), / M5 M9 T0 /);
  sim.input('?');
  assert.doesNotMatch(lines.at(-1), /\|A:/);
});

for (const byte of [0x21, 0x85]) test(`realtime byte 0x${byte.toString(16)} cancels jogging and discards queued jogs`, () => {
  const { sim, command } = machine();
  command('$J=G91 X10 F60');
  command('$J=G91 X10 F60');
  sim.tick(1);
  sim.input(Buffer.from([byte])); sim.tick(30);
  assert.equal(sim.state, 'Idle');
  assert.equal(sim.position[0], 1);
  assert.equal(sim.queue.length, 0);
});

test('feed hold at Idle enters Hold and cycle start clears it', () => {
  const { sim } = machine();
  sim.input('!');
  assert.equal(sim.state, 'Hold:0');
  sim.input('~');
  assert.equal(sim.state, 'Idle');
});

test('normal G-code queues while held and resumes in order', () => {
  const { sim, command, lines } = machine();
  command('G91 G1 X2 F60'); sim.tick(1);
  sim.input('!');
  command('G1 X3');
  assert.equal(lines.at(-1), 'ok');
  sim.tick(20);
  assert.equal(sim.position[0], 1);
  assert.equal(sim.state, 'Hold:0');
  sim.input('~'); sim.tick(4);
  assert.equal(sim.position[0], 5);
  assert.equal(sim.state, 'Idle');
});

test('a move accepted during idle hold waits for cycle start', () => {
  const { sim, command, lines } = machine();
  sim.input('!'); command('G91 G1 X1 F60');
  assert.equal(lines.at(-1), 'ok');
  assert.equal(sim.state, 'Hold:0');
  sim.tick(10);
  assert.equal(sim.position[0], 0);
  sim.input('~'); sim.tick(1);
  assert.equal(sim.position[0], 1);
});

test('jogs outside Idle and Jog return error:8 without changing the held program', () => {
  const { sim, command, lines } = machine();
  command('G91 G1 X2 F60');
  command('$J=G91 X10 F60');
  assert.equal(lines.at(-1), 'error:8');
  sim.input('!'); command('$J=G91 X10 F60');
  assert.equal(lines.at(-1), 'error:8');
  sim.input('~'); sim.tick(2);
  assert.equal(sim.position[0], 2);
});

test('standalone G4 delays its ACK until preceding motion and the dwell complete', () => {
  const { sim, command, lines } = machine();
  command('G91 G1 X1 F60'); command('G4 P0.5');
  assert.equal(lines.filter(line => line === 'ok').length, 1);
  sim.tick(1.25);
  assert.equal(sim.position[0], 1);
  sim.input('?');
  assert.match(lines.at(-1), /^<Idle\|/);
  assert.equal(lines.filter(line => line === 'ok').length, 1);
  sim.tick(0.25);
  assert.equal(lines.filter(line => line === 'ok').length, 2);
  assert.equal(sim.state, 'Idle');
});

test('a numbered dwell is accepted and reports Idle while waiting', () => {
  const { sim, command, lines } = machine();
  command('N10 G4 P0.5'); sim.input('?');
  assert.match(lines.at(-1), /^<Idle\|/);
  assert.equal(lines.includes('ok'), false);
  sim.tick(0.5);
  assert.equal(lines.at(-1), 'ok');
});

test('a full planner defers commands and acknowledgments until space is available', () => {
  const { sim, command, lines } = machine();
  for (let index = 0; index < 20; index++) command('G91 G1 X1 F60');
  assert.equal(lines.filter(line => line === 'ok').length, 16);
  assert.equal(lines.some(line => line.startsWith('error:')), false);
  sim.tick(1);
  assert.equal(lines.filter(line => line === 'ok').length, 17);
  sim.tick(19);
  assert.equal(lines.filter(line => line === 'ok').length, 20);
  assert.equal(sim.position[0], 20);
  assert.equal(sim.state, 'Idle');
});

test('G10 waits for queued motion and subsequent moves use the resulting work offset', () => {
  const { sim, command, lines } = machine();
  command('G91 G1 X2 F60'); command('G1 X3');
  command('G10 L20 P1 X0'); command('G90 G1 X2');
  assert.equal(lines.filter(line => line === 'ok').length, 2);
  sim.tick(4);
  assert.equal(sim.position[0], 4);
  assert.equal(sim.offset[0], 0);
  assert.equal(lines.filter(line => line === 'ok').length, 2);
  sim.tick(1);
  assert.equal(sim.offset[0], 5);
  assert.equal(lines.filter(line => line === 'ok').length, 4);
  sim.tick(2);
  assert.equal(sim.position[0], 7);
  assert.equal(sim.state, 'Idle');
});

test('jog cancel discards commands deferred by a full planner', () => {
  const { sim, command, lines } = machine();
  for (let index = 0; index < 20; index++) command('$J=G91 X1 F60');
  sim.tick(0.5); sim.input(Buffer.from([0x85])); sim.tick(30);
  assert.equal(sim.position[0], 0.5);
  assert.equal(sim.state, 'Idle');
  assert.equal(sim.pendingCommands.length, 0);
  const ackCount = lines.filter(line => line === 'ok').length;
  sim.tick(30);
  assert.equal(lines.filter(line => line === 'ok').length, ackCount);
  command('$J=G91 X1 F60'); sim.tick(1);
  assert.equal(sim.position[0], 1.5);
});

test('dwell preserves response order and realtime hold/reset remain available', () => {
  const { sim, command, lines } = machine();
  command('G4 P1'); command('$I');
  assert.equal(lines.some(line => line.startsWith('[VER:')), false);
  sim.tick(0.5); sim.input('!'); sim.tick(5);
  assert.equal(lines.includes('ok'), false);
  sim.input('~'); sim.tick(0.5);
  assert.equal(lines.at(-4), 'ok');
  assert.match(lines.at(-3), /^\[VER:/);
  assert.match(lines.at(-2), /^\[OPT:/);
  assert.equal(lines.at(-1), 'ok');
  command('G4 P10'); command('G1 X100');
  sim.input(Buffer.from([0x18])); sim.tick(20);
  assert.equal(sim.position[0], 0);
  assert.equal(sim.commandState, 'ready');
  assert.deepEqual(sim.pendingCommands, []);
});

test('unsupported dwell combinations and invalid durations fail without motion', () => {
  const { sim, command, lines } = machine();
  for (const line of ['G4', 'G4 P-1', 'G4 P1 X1', 'G4 G1 P1', '$J=G4 P1 F60']) {
    command(line);
    assert.match(lines.at(-1), /^error:/);
    assert.equal(sim.motion, null);
  }
  command('G4 P0'); sim.tick(0);
  assert.equal(lines.at(-1), 'ok');
});

test('soft reset cancels motion and restores modes without teleporting position', () => {
  const { sim, command, lines } = machine();
  command('G20 G91 G1 X1 F60');
  sim.tick(0.5);
  sim.input(Buffer.from([0x18])); sim.tick(10);
  assert.equal(sim.position[0], 12.7);
  assert.equal(sim.units, 'G21');
  assert.equal(sim.distance, 'G90');
  assert.match(lines.at(-1), /^Grbl 1.1h/);
});

test('work offsets change the work frame and G53 uses machine coordinates', () => {
  const { sim, command, lines } = machine();
  command('G0 X10'); sim.tick(1);
  command('G10 L20 P1 X0');
  assert.equal(sim.offset[0], 10);
  command('G90 G0 X5'); sim.tick(1);
  assert.equal(sim.position[0], 15);
  command('G53 G0 X0'); sim.tick(1);
  assert.equal(sim.position[0], 0);
  // gSender's tool length wizard sends G53 moves while in G91.
  command('G91 G53 G0 X20'); sim.tick(1);
  assert.equal(sim.position[0], 20);
  assert.equal(sim.distance, 'G91');
  command('G53 G0 X0'); sim.tick(1);
  assert.equal(sim.position[0], 0);
  command('$#');
  assert.ok(lines.includes('[G54:10.000,0.000,0.000]'));
});

test('unsupported commands and malformed jogs fail without motion', () => {
  const { sim, command, lines } = machine();
  for (const text of ['G28', 'G2 X10 I5', 'G1 A10', '$J=G91 X10', 'G1 Xoops', '$13=1', 'G90 G91 X10', 'G1 X10 X20', 'G53 G38.2 X10 F100', '$J=M3 X1 F100', '$J=G38.2 Z-1 F100']) {
    command(text);
    assert.match(lines.at(-1), /^error:/, text);
    assert.deepEqual(sim.position, [0, 0, 0]);
    assert.equal(sim.motion, null);
  }
});

test('overflow discards the entire line, including a valid-looking suffix', () => {
  const { sim, lines } = machine();
  sim.input(' '.repeat(257) + 'G0X10\n');
  sim.tick(10);
  assert.deepEqual(sim.position, [0, 0, 0]);
  assert.equal(lines.filter(line => line === 'error:11').length, 1);
  sim.input('G0X1\n'); sim.tick(1);
  assert.equal(sim.position[0], 1);
});

test('G38.2 stops on the virtual probe surface and reports FluidNC PRB and Pn', () => {
  const { sim, command, lines } = machine();
  command('$SIM/probe=-50,50,-40,40,-20');
  assert.deepEqual(lines.slice(-2), ['[SIM/PROBE:-50.000,50.000,-40.000,40.000,-20.000]', 'ok']);
  command('G21 G91');
  command('G38.2 Z-30 F600');
  const acks = lines.filter(line => line === 'ok').length;
  sim.tick(1); sim.input('?');
  assert.match(lines.at(-1), /^<Run\|MPos:0.000,0.000,-10.000\|WCO:0.000,0.000,0.000\|FS:600,0\|Ov:/);
  assert.equal(lines.filter(line => line === 'ok').length, acks, 'G38.2 holds its ACK until the cycle ends');
  sim.tick(5);
  assert.deepEqual(lines.slice(-2), ['[PRB:0.000,0.000,-20.000:1]', 'ok']);
  sim.input('?');
  assert.match(lines.at(-1), /^<Idle\|MPos:0.000,0.000,-20.000\|WCO:0.000,0.000,0.000\|FS:0,0\|Pn:P\|Ov:100,100,100>$/);
  command('$G');
  assert.match(lines.at(-2), /^\[GC:G38.2 G54 /);
  command('G10 L20 P0 Z10');
  command('G91 G0 Z2'); sim.tick(1); sim.input('?');
  assert.doesNotMatch(lines.at(-1), /Pn:/);
  command('$#');
  assert.ok(lines.includes('[G54:0.000,0.000,-30.000]'));
  assert.ok(lines.includes('[PRB:0.000,0.000,-20.000:1]'));
});

test('a probe cycle waits for queued motion and probes sideways into the box', () => {
  const { sim, command, lines } = machine();
  command('$SIM/probe=10,60,0,40,-5');
  command('G90 G1 Y20 Z-10 F600'); command('G38.2 X30 F600');
  assert.equal(lines.filter(line => line === 'ok').length, 2);
  sim.tick(5);
  assert.deepEqual(sim.position.map(n => +n.toFixed(6)), [10, 20, -10]);
  assert.deepEqual(lines.slice(-2), ['[PRB:10.000,20.000,-10.000:1]', 'ok']);
});

test('a missed G38.2 raises ALARM:5 and G38.3 reports the miss without alarm', () => {
  const { sim, command, lines } = machine();
  command('G38.2 Z-5 F600'); sim.tick(1);
  assert.deepEqual(lines.slice(-4), ['[MSG:INFO: ALARM: Probe Fail Contact]', 'ALARM:5', '[PRB:0.000,0.000,0.000:0]', 'ok']);
  assert.equal(sim.state, 'Alarm');
  assert.equal(sim.position[2], -5);
  command('G0 Z0');
  assert.equal(lines.at(-1), 'error:9');
  command('$X');
  command('G38.3 Z-10 F600'); sim.tick(1);
  assert.deepEqual(lines.slice(-2), ['[PRB:0.000,0.000,-10.000:0]', 'ok']);
  assert.equal(sim.state, 'Idle');
});

test('probing from contact raises ALARM:4 and G38.4 stops when contact opens', () => {
  const { sim, command, lines } = machine();
  command('$SIM/probe=-10,10,-10,10,0');
  for (const text of ['G38.2 Z-1 F600', 'G38.3 Z-1 F600']) {
    command('$X'); command(text);
    assert.deepEqual(lines.slice(-3), ['[MSG:INFO: ALARM: Probe Fail Initial]', 'ALARM:4', 'ok'], text);
    assert.equal(sim.motion, null);
  }
  command('$X');
  command('G38.4 Z5 F600'); sim.tick(1);
  assert.deepEqual(lines.slice(-2), ['[PRB:0.000,0.000,0.000:1]', 'ok']);
  assert.equal(sim.inputs(), '');
  command('G38.5 Z5 F600');
  assert.deepEqual(lines.slice(-3), ['[MSG:INFO: ALARM: Probe Fail Initial]', 'ALARM:4', 'ok']);
  command('$X');
  command('G38.2 Z-1 F600'); sim.tick(1);
  assert.deepEqual(lines.slice(-2), ['[PRB:0.000,0.000,0.000:1]', 'ok']);
  command('$SIM/probe=off');
  command('$X'); command('G38.4 Z1 F600'); sim.tick(1);
  assert.equal(lines.at(-2), 'ALARM:4');
});

test('the toolsetter reports Pn:T and stops G38.2 like the probe input', () => {
  const { sim, command, lines } = machine();
  command('$SIM/toolsetter=100,50,-10');
  assert.equal(lines.at(-2), '[SIM/TOOLSETTER:100.000,50.000,-10.000,10.000]');
  command('$SIM/probe=0,200,0,100,-15');
  command('G53 G0 X104 Y46'); command('G38.2 Z-30 F600'); sim.tick(5);
  assert.deepEqual(lines.slice(-2), ['[PRB:104.000,46.000,-10.000:1]', 'ok']);
  sim.input('?');
  assert.match(lines.at(-1), /\|FS:0,0\|Pn:T\|Ov:/);
  command('G38.2 Z-30 F600');
  assert.equal(lines.at(-2), 'ALARM:4', 'Touching the toolsetter counts as a triggered probe');
  command('$X'); command('G91 G0 Z-5'); sim.tick(1); sim.input('?');
  assert.match(lines.at(-1), /\|Pn:PT\|/);
  command('$SIM/toolsetter');
  assert.equal(lines.at(-2), '[SIM/TOOLSETTER:100.000,50.000,-10.000,10.000]');
  for (const text of ['$SIM/toolsetter=1,2', '$SIM/probe=1,0,0,1,0', '$SIM/probe=a,b,c,d,e', '$SIM/spindle=1']) {
    command(text);
    assert.equal(lines.at(-1), 'error:3', text);
  }
});

test('feed hold pauses a probe cycle and soft reset abandons it', () => {
  const { sim, command, lines } = machine();
  command('$SIM/probe=-10,10,-10,10,-20');
  command('G38.2 Z-30 F600'); sim.tick(1);
  sim.input('!'); sim.tick(10);
  assert.equal(sim.position[2], -10);
  sim.input('~'); sim.tick(2);
  assert.deepEqual(lines.slice(-2), ['[PRB:0.000,0.000,-20.000:1]', 'ok']);
  command('G91 G0 Z5'); sim.tick(1);
  command('G38.2 Z-30 F600'); sim.tick(0.1);
  sim.input(Buffer.from([0x18])); sim.tick(10);
  assert.equal(sim.commandState, 'ready');
  assert.equal(sim.motion, null);
  assert.ok(sim.position[2] > -20);
});

test('G10 L20 P0-P6, G54-G59 selection, G43.1 and G49 shape the work frame', () => {
  const { sim, command, lines } = machine();
  command('G0 X10 Y20 Z-5'); sim.tick(1);
  command('G10 L20 P2 X1 Y2 Z3');
  assert.deepEqual(sim.offset, [0, 0, 0], 'P2 writes G55 without selecting it');
  command('G55');
  assert.deepEqual(sim.offset, [9, 18, -8]);
  command('G10 L20 P0 X0');
  assert.equal(sim.offsets[1][0], 10, 'P0 writes the active system');
  command('G43.1 Z2.5');
  assert.deepEqual(sim.offset, [10, 18, -5.5]);
  command('G10 L20 P0 Z0');
  assert.deepEqual(sim.offsets[1], [10, 18, -7.5], 'L20 accounts for the tool length offset');
  assert.deepEqual(sim.offset, [10, 18, -5]);
  command('$#');
  assert.ok(lines.includes('[G55:10.000,18.000,-7.500]'));
  assert.ok(lines.includes('[TLO:0.000,0.000,2.500]'));
  command('$G');
  assert.match(lines.at(-2), /^\[GC:G0 G55 /);
  sim.input('?');
  assert.match(lines.at(-1), /\|WCO:10.000,18.000,-5.000\|/);
  command('G90 G0 Z0'); sim.tick(1);
  assert.equal(sim.position[2], -5);
  command('G49');
  assert.deepEqual(sim.offset, [10, 18, -7.5]);
  command('G53 G0 Z0'); sim.tick(1);
  assert.equal(sim.position[2], 0);
  for (const [text, code] of [['G10 L20 P10 X0', 29], ['G10 L20 X0', 28], ['G10 L3 P1 X0', 20], ['G10 L2 P1', 26], ['G43.1 X1', 37], ['G43.1', 37], ['G53 G38.2 Z-1 F100', 30], ['G54 G55', 21], ['G91 G38.2 Z0 F100', 33]]) {
    command(text);
    assert.equal(lines.at(-1), `error:${code}`, text);
  }
  assert.equal(sim.distance, 'G90', 'A rejected line leaves modal state unchanged');
  sim.input(Buffer.from([0x18]));
  assert.equal(sim.wcs, 0);
  assert.equal(sim.toolLengthOffset, 0);
  assert.deepEqual(sim.offsets[1], [10, 18, -7.5], 'Work offsets persist across soft reset');
});

test('G38.4 at a shallow exit angle stops outside the contact tolerance', () => {
  const { sim, command, lines } = machine();
  command('$SIM/probe=-500,500,-500,500,0');
  command('G53 G0 Z-0.5'); sim.tick(1);
  command('G91 G38.4 X100 Z1 F600'); sim.tick(20);
  assert.deepEqual(lines.slice(-2), ['[PRB:50.000,0.000,0.000:1]', 'ok']);
  assert.equal(sim.inputs(), '', 'A reported release must leave the input open');
  command('G38.2 Z-1 F600'); sim.tick(1);
  assert.deepEqual(lines.slice(-2), ['[PRB:50.000,0.000,0.000:1]', 'ok'], 'The next probe must not raise ALARM:4');
});

test('G38.4 keeps moving while an adjacent toolsetter is still closed', () => {
  const { sim, command, lines } = machine();
  command('$SIM/probe=-10,10,-10,10,0');
  command('$SIM/toolsetter=15,0,0,10');
  command('G0 Z-1'); sim.tick(1);
  command('G38.4 X30 F600'); sim.tick(5);
  assert.deepEqual(lines.slice(-2), ['[PRB:20.000,0.000,-1.000:1]', 'ok']);
  assert.equal(sim.inputs(), '');
});

test('ALARM:4 marks the stored probe result as failed', () => {
  const { sim, command, lines } = machine();
  command('$SIM/probe=-10,10,-10,10,-5');
  command('G38.2 Z-10 F600'); sim.tick(1);
  assert.deepEqual(lines.slice(-2), ['[PRB:0.000,0.000,-5.000:1]', 'ok']);
  command('G38.2 Z-10 F600');
  assert.equal(lines.at(-2), 'ALARM:4');
  command('$X'); command('$#');
  assert.ok(lines.includes('[PRB:0.000,0.000,-5.000:0]'));
});

test('$SIM inputs reject empty or non-decimal fields', () => {
  const { sim, command, lines } = machine();
  for (const text of ['$SIM/toolsetter=1,2,', '$SIM/probe=,,,,', '$SIM/probe=0,1,0,1,0x5', '$SIM/toolsetter=1,2,3,', '$SIM/toolsetter=1,2,1e3']) {
    command(text);
    assert.equal(lines.at(-1), 'error:3', text);
  }
  assert.deepEqual(sim.inputBoxes, { PROBE: null, TOOLSETTER: null });
  command('$SIM/toolsetter=-1.5,+2,.5');
  assert.equal(lines.at(-2), '[SIM/TOOLSETTER:-1.500,2.000,0.500,10.000]');
});

test('two axis-word commands in one block raise error:24 without side effects', () => {
  const { sim, command, lines } = machine();
  for (const text of ['G10 L20 P1 G43.1 Z5', 'G38.2 G10 L20 P1 Z0', 'G0 G43.1 Z5', 'G1 G49 X1 F100', 'G10 L20 P1 G49 X1']) {
    command(text);
    assert.equal(lines.at(-1), 'error:24', text);
  }
  sim.tick(5);
  assert.deepEqual(sim.position, [0, 0, 0]);
  assert.deepEqual(sim.offsets[0], [0, 0, 0]);
  assert.equal(sim.toolLengthOffset, 0);
  assert.equal(sim.mode, 'G0');
});

test('G10 L2 stores machine coordinates in G54-G59.3 and $# lists all nine', () => {
  const { sim, command, lines } = machine();
  command('G0 X10 Z-3'); sim.tick(1);
  command('G10 L2 P9 X-30 Y1 Z-40');
  command('G10 L2 P1 Z-25.5');
  command('G20 G10 L2 P2 X1');
  command('G21 G55 G10 L2 P0 Y2');
  assert.deepEqual(sim.offsets[8], [-30, 1, -40]);
  assert.deepEqual(sim.offsets[0], [0, 0, -25.5], 'L2 ignores the current position');
  assert.deepEqual(sim.offsets[1], [25.4, 2, 0], 'L2 values are in the block units; P0 is the active system');
  command('G59.3');
  assert.deepEqual(sim.offset, [-30, 1, -40]);
  command('$G');
  assert.match(lines.at(-2), /^\[GC:G0 G59\.3 /);
  command('G54');
  const start = lines.length;
  command('$#');
  assert.deepEqual(lines.slice(start), [
    '[G54:0.000,0.000,-25.500]', '[G55:25.400,2.000,0.000]', '[G56:0.000,0.000,0.000]',
    '[G57:0.000,0.000,0.000]', '[G58:0.000,0.000,0.000]', '[G59:0.000,0.000,0.000]',
    '[G59.1:0.000,0.000,0.000]', '[G59.2:0.000,0.000,0.000]', '[G59.3:-30.000,1.000,-40.000]',
    '[G28:0.000,0.000,0.000]', '[G30:0.000,0.000,0.000]', '[G92:0.000,0.000,0.000]',
    '[TLO:0.000,0.000,0.000]', '[PRB:0.000,0.000,0.000:0]', 'ok',
  ]);
});

test('# parameters and [ ] expressions evaluate in word values as on FluidNC', () => {
  const { sim, command, lines } = machine();
  const round = values => values.map(n => +n.toFixed(6));
  command('$SIM/probe=20,60,-50,50,-30');
  command('G53 G0 Z-35');
  // cncjs-probe 0.2.0 Zero X from the bottom left corner
  for (const text of ['G21 G94 G54', 'G91 G38.2 X30 F600', 'G91 G0 X-2', 'G91 G38.2 X3 F30', 'G90', 'G10 L2 P1 X[#5061 + 1.4515]', 'G91 G0 X-2', 'G90 G0']) command(text);
  sim.tick(20);
  assert.ok(lines.includes('[PRB:20.000,0.000,-35.000:1]'));
  assert.deepEqual(round(sim.offsets[0]), [21.4515, 0, 0], 'G54 X = latched trigger X + tip radius');
  assert.deepEqual(round(sim.position), [18, 0, -35]);
  command('G10 L2 P2 X[10 - 4 - 3] Y[[1 + 2] * 3 - 4 / 2] Z[2 ** 3 MOD 5]');
  assert.deepEqual(sim.offsets[1], [3, 7, 3], 'left-associative, * / MOD above + -, ** above both');
  command('G10 L2 P3 X-#5221 Y#[5000 + 63] Z[#5063 - #5222]');
  assert.deepEqual(round(sim.offsets[2]), [-21.4515, -35, -35]);
  // Read during the parse, so in the units before the block: inches after G20.
  command('G20');
  command('G10 L2 P4 X[#5061] Y#5420 Z[#5220 + 0.5]');
  assert.deepEqual(round(sim.offsets[3]), [20, -3.4515, 38.1]);
  command('G21');
  for (const [text, code] of [['G0 X#1', 2], ['G0 X#9999', 2], ['G10 L2 P1 Z[#5223 + #31]', 2], ['G0 X[1 / 0]', 170], ['G0 X[1 & 2]', 173], ['G0 X[#5061 + 1', 173], ['G0 X[]', 2]]) {
    command(text);
    assert.equal(lines.at(-1), `error:${code}`, text);
  }
  sim.tick(5);
  assert.deepEqual(round(sim.position), [18, 0, -35]);
  assert.deepEqual(round(sim.offsets[0]), [21.4515, 0, 0]);
});

test('o-word if/elseif/else/endif runs one branch and still ACKs skipped lines', () => {
  const { sim, command, lines } = machine();
  const acks = () => lines.filter(line => line === 'ok').length;
  command('G10 L2 P1 Z-30');
  command('G10 L2 P9 X[#5223] Y1 Z-40');
  const before = acks();
  // cncjs-probe 0.2.0 Measure's interlock, with the reference current
  for (const text of ['o100 if [[#5381 NE #5223] OR [#5382 NE 1]]', 'G53 G0 X5', 'o100 else', 'G53 G0 Y5', 'o100 endif']) command(text);
  assert.equal(acks() - before, 5);
  sim.tick(1);
  assert.deepEqual(sim.position, [0, 5, 0]);
  for (const text of ['o1 if [1 EQ 2]', 'o2 if [1]', 'G53 G0 X9', 'o2 else', 'G53 G0 X8', 'o2 endif', 'o1 elseif [2 GT 1]', 'G53 G0 Z-1', 'o1 else', 'G53 G0 Z-2', 'o1 endif']) command(text);
  sim.tick(1);
  assert.deepEqual(sim.position, [0, 5, -1], 'a block nested in a skipped one is skipped whole');
  for (const [text, code] of [['o100 endif', 176], ['o100 if 1', 176], ['o100 while [1]', 176], ['o100 if [1] X', 176], ['o100 if [#1]', 2]]) {
    command(text);
    assert.equal(lines.at(-1), `error:${code}`, text);
  }
  // A stale reference: the interlock's creep runs and, touching nothing, alarms.
  command('G10 L2 P1 Z-29');
  for (const text of ['o100 if [[#5381 NE #5223] OR [#5382 NE 1]]', 'G91 G38.2 Z0.1 F10', 'o100 endif']) command(text);
  sim.tick(5);
  assert.ok(lines.includes('ALARM:5'));
  assert.equal(sim.flow.length, 1, 'the endif after the alarm is refused');
  sim.input(Buffer.from([0x18]));
  assert.deepEqual(sim.flow, [], 'soft reset closes open blocks');
  command('G90 G0 X1'); sim.tick(1);
  assert.equal(sim.position[0], 1);
});

test('MOD by zero and non-finite results fail before reaching offsets, TLO, spindle or flow', () => {
  const { sim, command, lines } = machine();
  for (const [text, code] of [['G10 L2 P1 X[5 MOD 0]', 170], ['G10 L2 P1 X[5 MOD [2 - 2]]', 170],
    ['G43.1 Z[0 ** -1]', 172], ['M3 S[-1 ** 0.5]', 172], ['G10 L2 P1 Y[10 ** 200 * 10 ** 200]', 172],
    ['o100 if [5 MOD 0]', 170], ['o100 if [[0 ** -1] GT 1]', 172]]) {
    command(text);
    assert.equal(lines.at(-1), `error:${code}`, text);
  }
  assert.deepEqual(sim.offsets[0], [0, 0, 0]);
  assert.equal(sim.toolLengthOffset, 0);
  assert.equal(sim.spindle, 0);
  assert.deepEqual(sim.flow, []);
  command('G10 L2 P1 X[7 MOD 4]');
  assert.deepEqual(sim.offsets[0], [3, 0, 0]);
});

test('#5420-#5422 read the planned position, not the position mid-move', () => {
  const { sim, command, lines } = machine();
  command('G54 G0 X10');
  command('G1 X[#5420 + 5] F600');
  sim.tick(0.1);
  assert.ok(sim.position[0] > 0 && sim.position[0] < 10, 'the rapid is still running');
  command('G1 Y[#5420] F600');
  sim.tick(10);
  assert.deepEqual(sim.position, [15, 15, 0]);
  assert.ok(!lines.some(line => line.startsWith('error:')));
});

test('a condition that is not evaluated is still checked for syntax', () => {
  const { sim, command, lines } = machine();
  command('o1 if [1]');
  // The if branch ran, so these elseifs are not evaluated: an unknown parameter is fine.
  for (const [text, reply] of [['o1 elseif', 'error:176'], ['o1 elseif garbage', 'error:176'], ['o1 elseif [1', 'error:173'],
    ['o1 elseif [#9999]', 'ok'], ['G53 G0 X5', 'ok'], ['o1 else', 'ok'], ['G53 G0 X6', 'ok'], ['o1 endif', 'ok']]) {
    command(text);
    assert.equal(lines.at(-1), reply, text);
  }
  command('o2 if [0]');
  // Inside a skipped branch, a nested if is checked but not evaluated.
  for (const [text, reply] of [['o3 if', 'error:176'], ['o3 if [1 & 2]', 'error:173'], ['o3 if [1 / 0]', 'ok'],
    ['o3 elseif x', 'error:176'], ['o3 endif', 'ok'], ['o2 elseif [1 EQ 1]', 'ok'], ['G53 G0 Y4', 'ok'], ['o2 endif', 'ok']]) {
    command(text);
    assert.equal(lines.at(-1), reply, text);
  }
  sim.tick(1);
  assert.deepEqual(sim.position, [0, 4, 0], 'only the o2 elseif branch moved');
  assert.deepEqual(sim.flow, []);
});

test('G10 evaluates its expressions once, after queued motion completes', () => {
  const { sim, command, lines } = machine();
  const parameter = sim.parameter.bind(sim);
  let reads = 0;
  sim.parameter = number => { reads++; return parameter(number); };
  command('G0 X10');
  command('G10 L2 P1 X[1 / [#5420 - 10]]');
  command('G10 L2 P1 X[#5420 + 1]');
  assert.equal(reads, 0, 'not read while the rapid runs');
  assert.deepEqual(lines.slice(-1), ['ok']);
  sim.tick(1);
  // Both read #5420 = 10, once each; the first divides by zero after the sync.
  assert.equal(reads, 2);
  assert.deepEqual(lines.slice(-2), ['error:170', 'ok']);
  assert.deepEqual(sim.offsets[0], [11, 0, 0]);
});

test('$SIM acts at once during a held ACK and answers without ok or error', () => {
  const { sim, command, lines } = machine();
  const acks = () => lines.filter(line => line === 'ok').length;
  command('G21 G91 G38.2 Z5 F10'); sim.tick(1);
  const before = acks();
  // a toolsetter plunger pressed into the creeping tip
  command('$SIM/toolsetter=0,0,10');
  assert.equal(lines.at(-1), '[SIM/TOOLSETTER:0.000,0.000,10.000,10.000]');
  assert.equal(acks(), before);
  sim.tick(0.1);
  assert.deepEqual(lines.slice(-2), ['[PRB:0.000,0.000,0.167:1]', 'ok']);
  command('G4 P1');
  command('$SIM/probe=1');
  assert.equal(lines.at(-1), '[MSG:$SIM/PROBE=1 rejected]');
  command('$SIM/toolsetter=off');
  assert.equal(lines.at(-1), '[SIM/TOOLSETTER:OFF]');
  assert.equal(acks(), before + 1);
  sim.tick(2);
  assert.equal(lines.at(-1), 'ok');
  assert.ok(!lines.some(line => line.startsWith('error:')));
});

test('$/probe answers with the FluidNC probe section', () => {
  const { command, lines } = machine();
  command('$/probe');
  assert.deepEqual(lines.slice(-7), ['/probe:', "  pin: 'gpio.5:low:pu'", "  toolsetter_pin: 'gpio.21:pu'",
    '  check_mode_start: true', '  hard_stop: false', '  probe_hard_limit: false', 'ok']);
});

test('named parameters, EXISTS and D debug output model FluidNC 4.x', () => {
  const { sim, command, lines } = machine();
  // Save/restore G20 via #<_metric> -> #<_probe_metric> -> G[20 + #<_probe_metric>]
  command('G20');
  command('#<_probe_metric>=#<_metric>');
  assert.equal(lines.at(-1), 'ok');
  command('G21');
  assert.equal(sim.units, 'G21');
  command('G[20 + #<_probe_metric>]');
  assert.equal(lines.at(-1), 'ok');
  assert.equal(sim.units, 'G20');
  // Same sequence from G21 restores G21
  command('G21');
  command('#<_probe_metric>=#<_metric>');
  command('G20');
  command('G[20 + #<_probe_metric>]');
  assert.equal(sim.units, 'G21');

  // EXISTS[#<name>] and D<expr> for the volatile setter marker
  const beforeMissing = lines.length;
  for (const text of ['o100 if [EXISTS[#<_cncjs_setter_ok>]]', 'D#<_cncjs_setter_ok>', 'o100 endif']) command(text);
  assert.deepEqual(lines.slice(beforeMissing), ['ok', 'ok', 'ok'], 'unset marker skips D without error');

  command('#<_cncjs_setter_ok>=424242');
  command('#<local_tmp>=7');
  const beforePresent = lines.length;
  for (const text of ['o100 if [EXISTS[#<_cncjs_setter_ok>]]', 'D#<_cncjs_setter_ok>', 'o100 endif']) command(text);
  assert.deepEqual(lines.slice(beforePresent), ['ok', '[MSG:INFO: Value is 424242.000]', 'ok', 'ok']);

  // Global named params survive soft reset (0x18), local named params do not.
  sim.input(Buffer.from([0x18]));
  const afterReset = lines.length;
  command('D#<_cncjs_setter_ok>');
  assert.deepEqual(lines.slice(afterReset), ['[MSG:INFO: Value is 424242.000]', 'ok']);
  command('D#<local_tmp>');
  assert.equal(lines.at(-1), 'error:2');

  // Validation failures leave named params unchanged and emit no debug output.
  const beforeErrors = lines.length;
  for (const [text, code] of [
    ['D#<_missing>', 2],
    ['#<_metric>=0', 2],
    ['#<_imperial>=1', 2],
    ['#<_bad>=', 2],
    ['#<> = 1', 2],
    ['o100 if [EXISTS[1]]', 2],
    ['o100 if [EXISTS[#5220]]', 2],
    ['$J=G91 G21 X1 F100 #<_probe_metric>=0', 20],
    ['$J=G91 G21 X1 F100 D5', 20],
    ['G4 P0.1 #<_probe_metric>=0', 20],
    ['G4 P0.1 D5', 20],
    ['#<_cncjs_setter_ok>=1 G999', 20],
    ['D99 G999', 20],
  ]) {
    command(text);
    assert.equal(lines.at(-1), `error:${code}`, text);
  }
  assert.ok(!lines.slice(beforeErrors).some(l => l.startsWith('[MSG:INFO: Value is')), 'failed lines emit no D output');
  command('D#<_cncjs_setter_ok>');
  assert.equal(lines.at(-2), '[MSG:INFO: Value is 424242.000]');
});

test('active WCS #[5203 + #5220 * 20] and #5220 bounds guard work on G55 and alarm on G59.3', () => {
  const { sim, command, lines } = machine();
  command('G55');
  command('G10 L2 P0 Z-30');
  command('G10 L2 P9 X#[5203 + #5220 * 20] Y#5220 Z-40');
  assert.deepEqual(sim.offsets[1], [0, 0, -30], 'G55 Z updated via P0');
  assert.deepEqual(sim.offsets[8], [-30, 2, -40], 'G59.3 stores G55 Z copy and #5220=2');
  for (const text of [
    'o100 if [[#5220 LT 1] OR [#5220 GT 6]]',
    'G91 G38.2 Z0.1 F10',
    'o100 endif',
    'o100 if [[#5381 NE #[5203 + #5220 * 20]] OR [#5382 NE #5220]]',
    'G91 G38.2 Z0.1 F10',
    'o100 endif',
  ]) command(text);
  sim.tick(2);
  assert.equal(sim.state, 'Idle', 'G55 passes both guards');

  // Switching to G59.3 (#5220=9) trips the #5220 bounds guard with ALARM:5.
  command('G59.3');
  for (const text of ['o100 if [[#5220 LT 1] OR [#5220 GT 6]]', 'G91 G38.2 Z0.1 F10', 'o100 endif']) command(text);
  sim.tick(5);
  assert.equal(sim.state, 'Alarm');
  assert.ok(lines.includes('ALARM:5'));
});

// The installed cncjs-probe's Tool change blocks (its published web/ directory).
async function probeBlocks() {
  const lib = path.join(path.dirname(require.resolve('cncjs-probe/package.json')), 'web', 'lib', 'setter-reference.js');
  const { toolChangeBlocks, DEFAULT_TOOL_CHANGE } = await import(pathToFileURL(lib).href);
  const { blocks, reason } = toolChangeBlocks(DEFAULT_TOOL_CHANGE);
  assert.equal(reason, undefined);
  return { blocks, setter: DEFAULT_TOOL_CHANGE };
}

// Streams a block one line per ACK, as CNCjs's feeder does, stopping at an error
// or alarm, then lets the motion finish. -> 'ok', 'error:n', 'ALARM:n' or 'timeout'.
function runBlock(sim, lines, block) {
  for (const text of block) {
    const before = lines.length;
    sim.input(Buffer.from(text + '\n'));
    const reply = () => {
      for (let i = before; i < lines.length; i++) if (/^(ok|error:\d+|ALARM:\d+)$/.test(lines[i])) return lines[i];
    };
    let answer = reply();
    for (let t = 0; t < 3000 && !answer; t++) { sim.tick(0.1); answer = reply(); }
    if (!answer) return 'timeout';
    // the simulator sends ALARM:n before a probe cycle's ok, so an alarm is the first reply
    if (answer !== 'ok') return answer;
  }
  for (let t = 0; t < 3000 && sim.state !== 'Idle'; t++) sim.tick(0.1);
  return sim.state === 'Idle' ? 'ok' : sim.state;
}

test('cncjs-probe Measure tool shifts the Z of every WCS G54-G59 by the tool length difference', async () => {
  const { sim, command, lines } = machine();
  const { blocks, setter } = await probeBlocks();
  const z = system => +sim.offsets[system][2].toFixed(3) || 0;
  const reference = () => sim.offsets[8].map(n => +n.toFixed(3) || 0);
  const toolsetter = top => command(`$SIM/toolsetter=${setter.setterX},${setter.setterY},${top}`);
  // Tool A: G54 Z0 and G55 Z0 set on their stock tops; the setter triggers at -200.
  command('G21 G10 L2 P1 X10 Y20 Z-180');
  command('G10 L2 P2 X30 Y40 Z-120');
  command('G20 G55');
  toolsetter(-200);
  assert.equal(runBlock(sim, lines, blocks.reference), 'ok');
  assert.deepEqual(reference(), [-120, 2, -80], 'G59.3: G55 Z copy, G55, R = -200 - -120');

  // Tool B sticks out 3 mm further: the setter triggers at -197.
  toolsetter(-197);
  assert.equal(runBlock(sim, lines, blocks.measure), 'ok');
  assert.equal(z(1), -117, 'active G55 Z = trigger - R');
  assert.equal(z(0), -177, 'G54 Z moved by the same 3 mm');
  assert.deepEqual([2, 3, 4, 5].map(z), [3, 3, 3, 3], 'never-set G56-G59 move by 3 mm too');
  assert.deepEqual(sim.offsets[0].slice(0, 2), [10, 20], 'X and Y stay');
  assert.deepEqual(sim.offsets[1].slice(0, 2), [30, 40]);
  assert.deepEqual(reference(), [-117, 2, -80], 'the copy follows G55 Z; R and its WCS stay');
  assert.equal(sim.units, 'G20', 'G20 restored');
  assert.equal(sim.wcs, 1, 'still in G55');

  // Back in G54 the reference belongs to G55: Measure stops at its interlock, before any write.
  command('G54');
  const offsets = JSON.stringify(sim.offsets);
  assert.equal(runBlock(sim, lines, blocks.measure), 'ALARM:5');
  assert.equal(JSON.stringify(sim.offsets), offsets, 'the interlock writes nothing');
  sim.input(Buffer.from([0x18]));
  command('$X');
  command('G20 G54');

  // Setter reference with tool B in G54 needs no Z touch-off: G54 Z already matches it.
  assert.equal(runBlock(sim, lines, blocks.reference), 'ok');
  assert.equal(z(0), -177);
  assert.deepEqual(reference(), [-177, 1, -20]);

  // Tool C is 2 mm shorter than B: Measure in G54 runs without ALARM 5 and moves every WCS down 2 mm.
  toolsetter(-199);
  const before = lines.length;
  assert.equal(runBlock(sim, lines, blocks.measure), 'ok');
  assert.ok(!lines.slice(before).some(line => line.startsWith('ALARM:')));
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(z), [-179, -119, 1, 1, 1, 1]);
  assert.deepEqual(reference(), [-179, 1, -20]);
  assert.equal(sim.units, 'G20');
});

test('fallback macro 5 sets G54 Z and moves G55-G59 Z by the tool length difference', () => {
  const { sim, command, lines } = machine();
  // CNCjs strips ( ) comments before sending a macro's lines.
  const macro = file => fs.readFileSync(path.join(__dirname, '..', 'docs', 'probing', 'macros', file), 'utf8')
    .split(/\r?\n/).map(line => line.replace(/\([^)]*\)/g, '').trim()).filter(Boolean);
  const round = offsets => offsets.map(offset => offset.map(n => +n.toFixed(3) || 0));
  command('G10 L2 P1 X10 Y20 Z-180');
  command('G10 L2 P2 X30 Y40 Z-120');
  command('G10 L2 P7 X1 Y2 Z3');
  command('G10 L2 P8 X4 Y5 Z6');
  command('$SIM/toolsetter=-531.006,-150.781,-200');
  assert.equal(runBlock(sim, lines, macro('3-setter-reference.nc')), 'ok');
  assert.deepEqual(round([sim.offsets[8]]), [[-180, 1, -20]]);
  // a tool 3 mm longer: G54 Z = trigger - R, G55-G59 Z by the same 3 mm, X/Y and G59.1/G59.2 stay
  command('$SIM/toolsetter=-531.006,-150.781,-197');
  const measure = macro('5-tool-change-measure.nc');
  assert.equal(runBlock(sim, lines, measure), 'ok');
  assert.deepEqual(round(sim.offsets), [
    [10, 20, -177], [30, 40, -117], [0, 0, 3], [0, 0, 3], [0, 0, 3], [0, 0, 3],
    [1, 2, 3], [4, 5, 6], [-177, 1, -20],
  ]);

  // Stopped right after it wrote G54 Z (tool 2 mm shorter): a rerun stops at the
  // interlock instead of moving G55-G59 a second time.
  command('$SIM/toolsetter=-531.006,-150.781,-199');
  const delta = measure.indexOf('#<_probe_tool_delta>=[#5063 - #5383 - #5223]');
  const g54Write = measure.indexOf('G10 L2 P1 Z[#5063 - #5383]');
  assert.ok(delta >= 0 && g54Write > delta && g54Write < measure.indexOf('G10 L2 P2 Z[#5243 + #<_probe_tool_delta>]'));
  assert.equal(runBlock(sim, lines, measure.slice(0, g54Write + 1)), 'ok');
  const stopped = round(sim.offsets);
  assert.deepEqual(stopped.slice(0, 2).map(offset => offset[2]), [-179, -117]);
  assert.equal(runBlock(sim, lines, measure), 'ALARM:5');
  assert.deepEqual(round(sim.offsets), stopped);
});

test('CNCjs serial binding enumerates only simulator and rejects physical ports', async () => {
  const { install } = require('../simulator/register.cjs');
  const { SerialPort } = install();
  assert.deepEqual((await SerialPort.list()).map(p => p.path), ['SIMULATOR']);
  const port = new SerialPort({ path: 'SIMULATOR', baudRate: 115200 });
  await once(port, 'open');
  let received = '';
  port.on('data', data => { received += data.toString(); });
  port.write('$I\n?');
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.match(received, /MANUAL-MILL-SIMULATOR/);
  assert.match(received, /<Idle\|MPos:/);
  await new Promise((resolve, reject) => port.close(err => err ? reject(err) : resolve()));
  const physical = new SerialPort({ path: 'COM1', baudRate: 115200, autoOpen: false });
  await assert.rejects(new Promise((resolve, reject) => physical.open(err => err ? reject(err) : resolve())), /cannot open physical/);
});
