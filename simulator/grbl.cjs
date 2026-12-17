'use strict';

const MAX_AXIS_RATES = [3000, 3000, 1000];
const MAX_SPINDLE_RPM = 1000;
const COOLANT_CODES = { off: 'M9', mist: 'M7', flood: 'M8', both: 'M7 M8' };
const COOLANT_ACCESSORIES = { off: '', mist: 'M', flood: 'F', both: 'FM' };
// Stock GRBL 1.1 byte assignments and override limits:
// https://github.com/gnea/grbl/blob/bfb67f0c7963fe3ce4aaf8a97f9009ea5a8db36e/grbl/config.h
const OVERRIDE_COMMANDS = new Map([
  [0x90, ['feedOverride', 'set', 100]], [0x91, ['feedOverride', 'add', 10]],
  [0x92, ['feedOverride', 'add', -10]], [0x93, ['feedOverride', 'add', 1]],
  [0x94, ['feedOverride', 'add', -1]],
  [0x95, ['rapidOverride', 'set', 100]], [0x96, ['rapidOverride', 'set', 50]],
  [0x97, ['rapidOverride', 'set', 25]],
  [0x99, ['spindleOverride', 'set', 100]], [0x9a, ['spindleOverride', 'add', 10]],
  [0x9b, ['spindleOverride', 'add', -10]], [0x9c, ['spindleOverride', 'add', 1]],
  [0x9d, ['spindleOverride', 'add', -1]],
]);
// G10 L2/L20 P1..P9 address these in order (P0 is the active one).
const WORK_COORDINATE_SYSTEMS = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59', 'G59.1', 'G59.2', 'G59.3'];
// FluidNC 4.1.1 MotionControl.cpp mc_probe_cycle: G38.2/.4 alarm on a miss,
// G38.3/.5 report it; .4/.5 stop when contact is lost instead of made.
// https://github.com/bdring/FluidNC/blob/v4.1.1/FluidNC/src/MotionControl.cpp#L333-L422
const PROBE_CYCLES = {
  'G38.2': { direction: 'toward', miss: 'alarm' },
  'G38.3': { direction: 'toward', miss: 'report' },
  'G38.4': { direction: 'away', miss: 'alarm' },
  'G38.5': { direction: 'away', miss: 'report' },
};
const MOTION_MODES = ['G0', 'G1', 'G80', ...Object.keys(PROBE_CYCLES)];
// FluidNC 4.1.1 Protocol.cpp alarm names, reported as "[MSG:INFO: ALARM: name]" then "ALARM:n".
const ALARMS = { 4: 'Probe Fail Initial', 5: 'Probe Fail Contact' };
// Contact tolerance, in mm, absorbs floating-point error at a computed contact point.
const CONTACT_TOLERANCE = 1e-7;
// An away cycle stops where the tip clears every input by this much, measured
// along each face normal, so the stop point is outside CONTACT_TOLERANCE.
const RELEASE_CLEARANCE = 1e-6;
const DEFAULT_TOOLSETTER_SIZE = 10;
const format = position => position.map(n => n.toFixed(3)).join(',');
const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const LITERAL = /[-+]?(?:\d+(?:\.\d*)?|\.\d+)/y;
// Grbl gcode.c: these commands all claim the block's axis words (error:24 when combined).
const AXIS_COMMANDS = ['G0', 'G1', ...Object.keys(PROBE_CYCLES), 'G10', 'G43.1', 'G49'];
// FluidNC 4.1.1 Expression.cpp binary operators and their precedence, all left-associative.
// https://github.com/bdring/FluidNC/blob/v4.1.1/FluidNC/src/Expression.cpp#L306-L365
const OPERATOR = /\*\*|[-+*/\]]|MOD|AND|XOR|OR|EQ|NE|GE|GT|LE|LT/y;
const PRECEDENCE = { AND: 2, OR: 2, XOR: 2, EQ: 3, NE: 3, GE: 3, GT: 3, LE: 3, LT: 3, '+': 4, '-': 4, '*': 5, '/': 5, MOD: 5, '**': 6 };
// EQ and NE compare within FluidNC's TOLERANCE_EQUAL.
const TOLERANCE_EQUAL = 0.00001;
const OPERATIONS = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b,
  MOD: (a, b) => { const r = a % b; return r < 0 ? r + Math.abs(b) : r; }, '**': (a, b) => a ** b,
  AND: (a, b) => Number(a !== 0 && b !== 0), OR: (a, b) => Number(a !== 0 || b !== 0), XOR: (a, b) => Number((a !== 0) !== (b !== 0)),
  EQ: (a, b) => Number(Math.abs(a - b) < TOLERANCE_EQUAL), NE: (a, b) => Number(Math.abs(a - b) >= TOLERANCE_EQUAL),
  GE: (a, b) => Number(a >= b), GT: (a, b) => Number(a > b), LE: (a, b) => Number(a <= b), LT: (a, b) => Number(a < b),
};
// FluidNC Error.h codes for parameters, expressions and flow control.
const BAD_NUMBER = 2;
const NO_AXIS_WORDS = 26;
const DIVIDE_BY_ZERO = 170;
const INVALID_RESULT = 172;
const UNKNOWN_OPERATOR = 173;
const FLOW_SYNTAX = 176;
// FluidNC Parameters.cpp numbered parameters: first of three (X, Y, Z) per coordinate system.
const COORDINATE_PARAMETERS = WORK_COORDINATE_SYSTEMS.map((_, i) => 5221 + 20 * i);
// FluidNC Parameters.cpp predefined read-only named parameters.
const PREDEFINED_NAMED_PARAMS = new Map([
  ['_METRIC', sim => (sim.units === 'G21' ? 1 : 0)],
  ['_IMPERIAL', sim => (sim.units === 'G20' ? 1 : 0)],
]);
const NAMED_PARAM_NAME = /^[A-Z0-9_]+$/;
// `$/probe` on the user's FluidNC 4.1.1 (Configuration/RuntimeSetting.cpp dumps the section;
// Generator.h quotes values that contain a colon).
const PROBE_CONFIG = ['/probe:', "  pin: 'gpio.5:low:pu'", "  toolsetter_pin: 'gpio.21:pu'",
  '  check_mode_start: true', '  hard_stop: false', '  probe_hard_limit: false'];

// Inputs are boxes in machine coordinates with an unbounded bottom: the probe
// tip touches one when it is inside or on the box. `null` disables an input.
function inside(box, point) {
  return point.every((n, i) => n >= box.min[i] - CONTACT_TOLERANCE && n <= box.max[i] + CONTACT_TOLERANCE);
}

function grow(box, margin) {
  return { min: box.min.map(n => n - margin), max: box.max.map(n => n + margin) };
}

// The parameter interval [enter, exit] where start + t * delta is in the box, t >= 0.
function crossing(box, start, delta) {
  let enter = 0;
  let exit = Infinity;
  for (let i = 0; i < 3; i++) {
    if (delta[i] === 0) {
      if (start[i] < box.min[i] - CONTACT_TOLERANCE || start[i] > box.max[i] + CONTACT_TOLERANCE) return null;
      continue;
    }
    const a = (box.min[i] - start[i]) / delta[i];
    const b = (box.max[i] - start[i]) / delta[i];
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
  }
  if (enter > exit) return null;
  return { enter, exit };
}

// "$SIM/probe=xmin,xmax,ymin,ymax,ztop" or "$SIM/toolsetter=x,y,ztop[,size]"; "off" disables.
function parseInput(name, text) {
  if (text === 'OFF') return null;
  const fields = text.split(',');
  if (!fields.every(field => NUMBER.test(field))) return undefined;
  const numbers = fields.map(Number);
  if (name === 'PROBE') {
    if (numbers.length !== 5) return undefined;
    const [xMin, xMax, yMin, yMax, top] = numbers;
    if (xMin > xMax || yMin > yMax) return undefined;
    return { min: [xMin, yMin, -Infinity], max: [xMax, yMax, top] };
  }
  if (numbers.length !== 3 && numbers.length !== 4) return undefined;
  const [x, y, top, size = DEFAULT_TOOLSETTER_SIZE] = numbers;
  if (size <= 0) return undefined;
  return { min: [x - size / 2, y - size / 2, -Infinity], max: [x + size / 2, y + size / 2, top] };
}

function describeInput(name, box) {
  if (!box) return 'OFF';
  if (name === 'PROBE') return format([box.min[0], box.max[0], box.min[1], box.max[1], box.max[2]]);
  return format([(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, box.max[2], box.max[0] - box.min[0]]);
}

// A block's G and M codes, e.g. 'G38.2', from its parsed words.
function gcodes(words) {
  return words.filter(([letter]) => 'GM'.includes(letter)).map(([letter, value]) => letter + value);
}

// A deliberately limited GRBL 1.1 protocol simulator, not a machining verifier.
class GrblSimulator {
  constructor(send) {
    this.send = send;
    this.position = [0, 0, 0];
    this.offsets = WORK_COORDINATE_SYSTEMS.map(() => [0, 0, 0]);
    this.probeReport = { position: [0, 0, 0], result: 'missed' };
    // Virtual inputs, reported as FluidNC's Pn:P (probe) and Pn:T (toolsetter).
    this.inputBoxes = { PROBE: null, TOOLSETTER: null };
    // FluidNC Parameters.cpp global_named_params: volatile RAM, persists across soft reset.
    this.globalParams = new Map();
    this.buffer = '';
    this.inputState = 'collecting';
    this.reset();
  }

  reset() {
    this.motion = null;
    this.queue = [];
    this.pendingCommands = [];
    this.commandState = 'ready';
    this.state = 'Idle';
    this.units = 'G21';
    this.distance = 'G90';
    this.mode = 'G0';
    this.wcs = 0;
    this.toolLengthOffset = 0;
    this.feed = 100;
    this.spindle = 0;
    this.spindleMode = 'M5';
    this.coolantMode = 'off';
    this.feedOverride = 100;
    this.rapidOverride = 100;
    this.spindleOverride = 100;
    this.buffer = '';
    this.inputState = 'collecting';
    this.localParams = new Map();
    // Open o-word if blocks, innermost last (FluidNC flowcontrol_init on reset).
    this.flow = [];
    this.send("Grbl 1.1h ['$' for help]");
  }

  // The active work coordinate offset, including the Z tool length offset.
  get offset() {
    return this.offsets[this.wcs].map((n, i) => i === 2 ? n + this.toolLengthOffset : n);
  }

  // FluidNC Report.cpp order: probe 'P' first, then toolsetter 'T'.
  inputs() {
    return (this.inputBoxes.PROBE && inside(this.inputBoxes.PROBE, this.position) ? 'P' : '')
      + (this.inputBoxes.TOOLSETTER && inside(this.inputBoxes.TOOLSETTER, this.position) ? 'T' : '');
  }

  status() {
    const feed = this.state === 'Run' || this.state === 'Jog' ? this.motionFeed() : 0;
    const spindle = this.spindleMode === 'M5' ? 0 : Math.min(MAX_SPINDLE_RPM, this.spindle * this.spindleOverride / 100);
    const spindleAccessory = spindle === 0 ? '' : this.spindleMode === 'M3' ? 'S' : 'C';
    const accessories = spindleAccessory + COOLANT_ACCESSORIES[this.coolantMode];
    const pins = this.inputs();
    this.send(`<${this.state}|MPos:${format(this.position)}|WCO:${format(this.offset)}|FS:${feed},${spindle}${pins ? '|Pn:' + pins : ''}|Ov:${this.feedOverride},${this.rapidOverride},${this.spindleOverride}${accessories ? '|A:' + accessories : ''}>`);
  }

  alarm(code) {
    this.send(`[MSG:INFO: ALARM: ${ALARMS[code]}]`);
    this.send(`ALARM:${code}`);
    this.state = 'Alarm';
  }

  // `$SIM/` lines change the simulated world, so they act on arrival, even while
  // a line's ACK is held (a probe cycle, dwell or synchronization), like pressing
  // a real plunger. Then they answer with their report only: an extra `ok` or
  // `error` would be counted as the held line's by a sender such as CNCjs.
  // `acknowledgment` is 'send' for a line that owns its ACK, 'none' otherwise.
  simulatorCommand(line, acknowledgment) {
    const reject = () => this.send(acknowledgment === 'send' ? 'error:3' : `[MSG:${line} rejected]`);
    const match = /^\$SIM\/(PROBE|TOOLSETTER)(?:=(.+))?$/.exec(line);
    if (!match) return reject();
    const [, name, value] = match;
    if (value !== undefined) {
      const box = parseInput(name, value);
      if (box === undefined) return reject();
      this.inputBoxes[name] = box;
    }
    this.send(`[SIM/${name}:${describeInput(name, this.inputBoxes[name])}]`);
    if (acknowledgment === 'send') this.send('ok');
  }

  // The machine position the parser has planned up to: the end of the last
  // queued or running move, as FluidNC's gc_state.position.
  get plannedPosition() {
    return this.queue.at(-1)?.target || this.motion?.target || this.position;
  }

  // FluidNC Parameters.cpp get_numbered_param, in the current units; undefined
  // when FluidNC would not find it. The probe trigger (#5061-5063) and
  // coordinate systems are machine coordinates.
  parameter(number) {
    // FluidNC truncates a computed parameter number to an integer.
    const id = Math.trunc(number);
    const scale = this.units === 'G20' ? 25.4 : 1;
    const axis = base => (id >= base && id < base + 3 ? id - base : -1);
    if (axis(5061) >= 0) return this.probeReport.position[axis(5061)] / scale;
    const system = COORDINATE_PARAMETERS.findIndex(base => axis(base) >= 0);
    if (system >= 0) return this.offsets[system][id - COORDINATE_PARAMETERS[system]] / scale;
    // G28, G30 and G92 are always zero here, as $# reports them.
    if ([5161, 5181, 5211].some(base => axis(base) >= 0)) return 0;
    if (id === 5220) return this.wcs + 1;
    if (axis(5401) === 2) return this.toolLengthOffset / scale;
    if (axis(5401) >= 0) return 0;
    if (axis(5420) >= 0) return (this.plannedPosition[axis(5420)] - this.offset[axis(5420)]) / scale;
    return undefined;
  }

  namedParameter(name) {
    const predefined = PREDEFINED_NAMED_PARAMS.get(name);
    if (predefined) return predefined(this);
    return name.startsWith('_') ? this.globalParams.get(name) : this.localParams.get(name);
  }

  setNamedParameter(name, value) {
    if (name.startsWith('_')) this.globalParams.set(name, value);
    else this.localParams.set(name, value);
  }

  // FluidNC `<name>` inside `#<name>`, at `text[at] === '<'`.
  readNamedParam(text, at) {
    if (text[at] !== '<') return { error: BAD_NUMBER };
    const close = text.indexOf('>', at + 1);
    if (close <= at + 1) return { error: BAD_NUMBER };
    const name = text.slice(at + 1, close);
    if (!NAMED_PARAM_NAME.test(name)) return { error: BAD_NUMBER };
    return { name, at: close + 1 };
  }

  // FluidNC read_number at text[at]: a literal, a #parameter (#5063, ##n, #[expr],
  // #<name>), EXISTS[#<name>], or a [bracket expression], optionally negated.
  // -> { value, at } or { error }.
  // `mode` 'check' parses the syntax only: parameters read as 0 and arithmetic
  // errors yield 0, so the result depends on no machine state.
  readValue(text, at, mode = 'evaluate') {
    const c = text[at];
    if (text.startsWith('EXISTS[', at)) {
      if (text[at + 7] !== '#') return { error: BAD_NUMBER };
      const parsed = this.readNamedParam(text, at + 8);
      if (parsed.error || text[parsed.at] !== ']') return { error: BAD_NUMBER };
      const value = mode === 'check' ? 0 : Number(this.namedParameter(parsed.name) !== undefined);
      return { value, at: parsed.at + 1 };
    }
    if (c === '#') {
      if (text[at + 1] === '<') {
        const parsed = this.readNamedParam(text, at + 1);
        if (parsed.error) return parsed;
        const value = mode === 'check' ? 0 : this.namedParameter(parsed.name);
        return value === undefined ? { error: BAD_NUMBER } : { value, at: parsed.at };
      }
      const id = text[at + 1] === '#' || text[at + 1] === '[' ? this.readValue(text, at + 1, mode) : this.readLiteral(text, at + 1);
      if (id.error) return id;
      const value = mode === 'check' ? 0 : this.parameter(id.value);
      return value === undefined ? { error: BAD_NUMBER } : { value, at: id.at };
    }
    if (c === '[') return this.expression(text, at, mode);
    if ((c === '-' || c === '+') && (text[at + 1] === '#' || text[at + 1] === '[' || text.startsWith('EXISTS[', at + 1))) {
      const operand = this.readValue(text, at + 1, mode);
      return operand.error || c === '+' ? operand : { value: -operand.value, at: operand.at };
    }
    return this.readLiteral(text, at);
  }

  readLiteral(text, at) {
    LITERAL.lastIndex = at;
    const match = LITERAL.exec(text);
    return match ? { value: Number(match[0]), at: at + match[0].length } : { error: BAD_NUMBER };
  }

  // FluidNC Expression.cpp expression: `[` operand (operator operand)* `]`.
  // Division and MOD by zero are error:170; any other result that is not a
  // finite number (overflow, a negative base to a fractional power) is
  // error:172, so no NaN or Infinity reaches an offset, feed or condition.
  expression(text, at, mode = 'evaluate') {
    const values = [];
    const operators = [];
    const apply = () => {
      const operator = operators.pop();
      const right = values.pop();
      const left = values.pop();
      const result = OPERATIONS[operator](left, right);
      const failed = (operator === '/' || operator === 'MOD') && right === 0 ? DIVIDE_BY_ZERO
        : Number.isFinite(result) ? 0 : INVALID_RESULT;
      values.push(failed ? 0 : result);
      return mode === 'check' ? 0 : failed;
    };
    for (at++; ;) {
      const operand = this.readValue(text, at, mode);
      if (operand.error) return operand;
      values.push(operand.value);
      OPERATOR.lastIndex = operand.at;
      const match = OPERATOR.exec(text);
      if (!match) return { error: UNKNOWN_OPERATOR };
      at = operand.at + match[0].length;
      const operator = match[0];
      while (operators.length && (operator === ']' || PRECEDENCE[operators.at(-1)] >= PRECEDENCE[operator])) {
        const failed = apply();
        if (failed) return { error: failed };
      }
      if (operator === ']') return { value: values[0], at };
      operators.push(operator);
    }
  }

  // The block's words and `#<name>=<value>` assignments in order, values evaluated.
  // -> { words: [[letter, value], ...], assignments: [[name, value], ...] } or an error code.
  parseBlock(source, mode = 'evaluate') {
    const words = [];
    const assignments = [];
    for (let at = 0; at < source.length;) {
      const letter = source[at];
      if (letter === '#') {
        const parsed = this.readNamedParam(source, at + 1);
        if (parsed.error) return parsed.error;
        if (source[parsed.at] !== '=' || PREDEFINED_NAMED_PARAMS.has(parsed.name)) return BAD_NUMBER;
        const rhs = this.readValue(source, parsed.at + 1, mode);
        if (rhs.error) return rhs.error;
        if (mode !== 'check' && !Number.isFinite(rhs.value)) return INVALID_RESULT;
        assignments.push([parsed.name, rhs.value]);
        at = rhs.at;
        continue;
      }
      if (letter < 'A' || letter > 'Z') return BAD_NUMBER;
      const read = this.readValue(source, at + 1, mode);
      if (read.error) return read.error;
      words.push([letter, read.value]);
      at = read.at;
    }
    return { words, assignments };
  }

  // Whether a block is a G10 or a probe cycle, which run only once queued motion
  // has completed. Parsed in 'check' mode: their # parameters and expressions
  // are evaluated once, after that synchronization, against the final position.
  synchronizes(source, kind) {
    if (kind !== 'Run') return false;
    const parsed = this.parseBlock(source, 'check');
    if (typeof parsed === 'number') return false;
    const { words } = parsed;
    const codes = gcodes(words);
    if (codes.includes('G10')) return true;
    const mode = codes.find(c => MOTION_MODES.includes(c)) || this.mode;
    return mode in PROBE_CYCLES && !codes.includes('G43.1') && words.some(([letter]) => 'XYZ'.includes(letter));
  }

  get skipping() {
    const top = this.flow.at(-1);
    return top !== undefined && top.branch !== 'active';
  }

  // FluidNC Flowcontrol.cpp: if/elseif/else/endif outside a file job. A block
  // inside a skipped one is skipped whole. Loops and subroutines are not modeled.
  // Each open if is in one branch state: 'active' runs its lines, 'pending'
  // skips them until a condition holds, 'done' skips the rest after a branch ran.
  // A condition that is not evaluated is still checked for syntax.
  flowControl(line) {
    const match = /^O(\d+)(IF|ELSEIF|ELSE|ENDIF)(.*)$/.exec(line);
    if (!match) return FLOW_SYNTAX;
    const [, label, operation, rest] = match;
    const top = this.flow.at(-1);
    const condition = mode => {
      if (rest[0] !== '[') return { error: FLOW_SYNTAX };
      const result = this.expression(rest, 0, mode);
      return result.error || result.at === rest.length ? result : { error: FLOW_SYNTAX };
    };
    if (operation === 'IF') {
      const skipping = this.skipping;
      const result = condition(skipping ? 'check' : 'evaluate');
      if (result.error) return result.error;
      this.flow.push({ label, operation, branch: skipping ? 'done' : result.value !== 0 ? 'active' : 'pending' });
      return 0;
    }
    if (top?.label !== label || rest && operation !== 'ELSEIF') return FLOW_SYNTAX;
    if (operation === 'ENDIF') { this.flow.pop(); return 0; }
    if (top.operation === 'ELSE') return FLOW_SYNTAX;
    if (operation === 'ELSE') {
      top.operation = operation;
      top.branch = top.branch === 'pending' ? 'active' : 'done';
      return 0;
    }
    const pending = top.branch === 'pending';
    const result = condition(pending ? 'evaluate' : 'check');
    if (result.error) return result.error;
    top.operation = operation;
    top.branch = !pending ? 'done' : result.value !== 0 ? 'active' : 'pending';
    return 0;
  }

  motionFeed() {
    if (!this.motion || this.motion.kind === 'Idle') return 0;
    if (this.motion.rateMode === 'rapid') return this.motion.rapidRate * this.rapidOverride / 100;
    // GRBL jog.c sets PL_COND_FLAG_NO_FEED_OVERRIDE for every jog block.
    // https://github.com/gnea/grbl/blob/bfb67f0c7963fe3ce4aaf8a97f9009ea5a8db36e/grbl/jog.c#L30
    const override = this.motion.kind === 'Jog' ? 100 : this.feedOverride;
    return Math.min(this.motion.rapidRate, this.motion.feed * override / 100);
  }

  input(data) {
    for (const byte of Buffer.from(data)) this.byte(byte);
  }

  cancelJog() {
    if (this.motion?.kind !== 'Jog') return;
    this.motion = null;
    this.queue = [];
    this.pendingCommands = [];
    this.commandState = 'ready';
    this.state = 'Idle';
  }

  byte(byte) {
    if (byte === 0x18) return this.reset();
    if (byte === 0x3f) return this.status();
    // GRBL protocol.c: a hold cancels jogging, but Idle enters Hold:0.
    // https://github.com/gnea/grbl/blob/bfb67f0c7963fe3ce4aaf8a97f9009ea5a8db36e/grbl/protocol.c#L257-L288
    if (byte === 0x21) {
      if (this.state === 'Alarm') return;
      if (this.motion?.kind === 'Jog') return this.cancelJog();
      this.state = 'Hold:0';
      return;
    }
    if (byte === 0x7e) { if (this.state.startsWith('Hold')) this.state = this.motion?.kind || 'Idle'; return; }
    if (byte === 0x85) return this.cancelJog();
    if (byte === 0xa0 || byte === 0xa1) {
      if (!['Idle', 'Run', 'Jog'].includes(this.state) && !this.state.startsWith('Hold')) return;
      const transitions = byte === 0xa0
        ? { off: 'flood', flood: 'off', mist: 'both', both: 'mist' }
        : { off: 'mist', mist: 'off', flood: 'both', both: 'flood' };
      this.coolantMode = transitions[this.coolantMode];
      return;
    }
    const override = OVERRIDE_COMMANDS.get(byte);
    if (override) {
      const [field, operation, value] = override;
      this[field] = operation === 'set' ? value : Math.min(200, Math.max(10, this[field] + value));
      return;
    }
    if (byte >= 0x80) return; // Other extended realtime commands are not modeled.
    if (byte === 10 || byte === 13) {
      if (this.inputState === 'overflow') { this.inputState = 'collecting'; return; }
      if (!this.buffer) return;
      const line = this.buffer;
      this.buffer = '';
      return this.command(line);
    }
    if (this.inputState === 'overflow') return;
    if (this.buffer.length >= 256) { this.buffer = ''; this.inputState = 'overflow'; this.send('error:11'); return; }
    this.buffer += String.fromCharCode(byte);
  }

  command(raw) {
    const line = raw.replace(/\([^)]*\)/g, '').replace(/;.*$/, '').replace(/\s/g, '').toUpperCase();
    if (line.startsWith('$SIM/')) return this.simulatorCommand(line, this.commandState === 'ready' ? 'send' : 'none');
    if (this.commandState !== 'ready') { this.pendingCommands.push(raw); return; }
    const ok = () => this.send('ok');
    const error = code => this.send(`error:${code}`);
    if (!line) return ok();
    if (line === '$') { this.send('[HLP:$$ $# $G $I $H $X $J= ~ ! ? ctrl-x]'); return ok(); }
    if (line === '$I') { this.send('[VER:1.1h:MANUAL-MILL-SIMULATOR]'); this.send('[OPT:VM,15,128]'); return ok(); }
    if (line === '$$') {
      for (const [key, value] of Object.entries({ 0: 10, 1: 25, 10: 1, 13: 0, 20: 0, 21: 0, 22: 0, 30: MAX_SPINDLE_RPM, 31: 0, 32: 0, 100: 250, 101: 250, 102: 250, 110: MAX_AXIS_RATES[0], 111: MAX_AXIS_RATES[1], 112: MAX_AXIS_RATES[2], 120: 100, 121: 100, 122: 100, 130: 300, 131: 300, 132: 100 })) this.send(`$${key}=${value}`);
      return ok();
    }
    if (line === '$G') { this.send(`[GC:${this.mode} ${WORK_COORDINATE_SYSTEMS[this.wcs]} G17 ${this.units} ${this.distance} G94 ${this.spindleMode} ${COOLANT_CODES[this.coolantMode]} T0 F${this.feed} S${this.spindle}]`); return ok(); }
    if (line === '$#') {
      // FluidNC Report.cpp report_ngc_parameters: G54-G59.3, G28, G30, G92, then TLO per axis.
      WORK_COORDINATE_SYSTEMS.forEach((name, i) => this.send(`[${name}:${format(this.offsets[i])}]`));
      for (const name of ['G28', 'G30', 'G92']) this.send(`[${name}:0.000,0.000,0.000]`);
      this.send(`[TLO:${format([0, 0, this.toolLengthOffset])}]`);
      this.send(`[PRB:${format(this.probeReport.position)}:${this.probeReport.result === 'contact' ? 1 : 0}]`);
      return ok();
    }
    if (line === '$/PROBE') { PROBE_CONFIG.forEach(text => this.send(text)); return ok(); }
    if (line === '$X') { if (this.state === 'Alarm') this.state = 'Idle'; return ok(); }
    if (line === '$H') {
      if (this.motion) return error(8);
      this.position = [0, 0, 0]; return ok();
    }
    const kind = line.startsWith('$J=') ? 'Jog' : 'Run';
    if (line.startsWith('$') && kind !== 'Jog') return error(3);
    // protocol.c allows normal G-code while held; system.c restricts $J to Idle/Jog.
    if (kind === 'Jog' && !['Idle', 'Jog'].includes(this.state)) return error(8);
    if (kind === 'Run' && ['Alarm', 'Jog'].includes(this.state)) return error(9);
    // FluidNC GCode.cpp: o-words go to flow control; a skipped line is still ACKed.
    if (line[0] === 'O') { const failed = this.flowControl(line); return failed ? error(failed) : ok(); }
    if (this.skipping) return ok();
    if (this.queue.length >= 15) return this.defer(raw, 'planner-full');
    const source = kind === 'Jog' ? line.slice(3) : line;
    if ((this.motion || this.queue.length) && this.synchronizes(source, kind)) return this.defer(raw, 'synchronizing');
    const parsed = this.parseBlock(source);
    if (typeof parsed === 'number') return error(parsed);
    const { words, assignments } = parsed;
    if (kind === 'Jog' && assignments.length) return error(20);
    const codes = gcodes(words);
    if (codes.some(c => ![...MOTION_MODES, ...WORK_COORDINATE_SYSTEMS, 'G4', 'G10', 'G17', 'G20', 'G21', 'G40', 'G43.1', 'G49', 'G53', 'G90', 'G91', 'G94', 'M3', 'M4', 'M5', 'M7', 'M8', 'M9'].includes(c))) return error(20);
    const allowedLetters = kind === 'Jog' ? 'GMXYZFSLPN' : 'GMXYZFSLPND';
    if (words.some(([letter]) => !allowedLetters.includes(letter))) return error(20);
    if (kind === 'Jog' && codes.some(c => !['G20', 'G21', 'G90', 'G91', 'G53'].includes(c))) return error(20);
    const letters = words.filter(([letter]) => !'GM'.includes(letter)).map(([letter]) => letter);
    if (new Set(letters).size !== letters.length) return error(25);
    for (const group of [MOTION_MODES, WORK_COORDINATE_SYSTEMS, ['G43.1', 'G49'], ['G20', 'G21'], ['G90', 'G91'], ['M3', 'M4', 'M5'], ['M7', 'M8', 'M9']]) {
      if (codes.filter(c => group.includes(c)).length > 1) return error(21);
    }
    const values = Object.fromEntries(words);
    const previous = this.plannedPosition;
    if (codes.includes('G4')) {
      // Limited standalone dwell, including CNCjs's trailing G4P0.5 barrier.
      // GRBL mc_dwell synchronizes the planner and completes before its line ACK.
      if (codes.length !== 1 || assignments.length || words.some(([letter]) => !'GPN'.includes(letter))) return error(20);
      if (values.P === undefined) return error(28);
      if (!Number.isFinite(values.P) || values.P < 0) return error(4);
      this.queue.push({ target: previous, dwellSeconds: values.P, kind: 'Idle' });
      this.commandState = 'dwelling';
      this.next();
      return;
    }
    const units = codes.find(c => c === 'G20' || c === 'G21') || this.units;
    const distance = codes.find(c => c === 'G90' || c === 'G91') || this.distance;
    const scale = units === 'G20' ? 25.4 : 1;
    const feed = values.F === undefined ? this.feed : values.F * scale;
    if (!Number.isFinite(feed) || feed <= 0) return error(22);
    if (kind === 'Jog' && values.F === undefined) return error(22);
    const axes = ['X', 'Y', 'Z'];
    const mode = codes.find(c => MOTION_MODES.includes(c)) || this.mode;
    if (codes.includes('G53') && kind === 'Run' && !['G0', 'G1'].includes(mode)) return error(30);
    if (codes.includes('G80') && axes.some(axis => values[axis] !== undefined)) return error(31);
    if (this.motion && this.motion.kind !== kind) return error(8);
    if (values.S !== undefined && values.S < 0) return error(4);
    const wcs = WORK_COORDINATE_SYSTEMS.indexOf(codes.find(c => WORK_COORDINATE_SYSTEMS.includes(c)) || WORK_COORDINATE_SYSTEMS[this.wcs]);
    if (codes.filter(c => AXIS_COMMANDS.includes(c)).length > 1) return error(24);
    const lengthOffset = codes.find(c => c === 'G43.1' || c === 'G49');
    // Grbl gcode.c: G43.1 takes exactly the tool length (Z) axis word.
    if (lengthOffset === 'G43.1' && (values.Z === undefined || values.X !== undefined || values.Y !== undefined)) return error(37);
    const toolLengthOffset = lengthOffset === 'G43.1' ? values.Z * scale : lengthOffset === 'G49' ? 0 : this.toolLengthOffset;
    const moves = !codes.includes('G10') && lengthOffset !== 'G43.1' && axes.some(axis => values[axis] !== undefined);
    const target = axes.map((axis, i) => {
      if (values[axis] === undefined) return previous[i];
      // Grbl gcode.c: G53 targets are absolute machine coordinates even in G91.
      if (codes.includes('G53')) return values[axis] * scale;
      if (distance === 'G91') return previous[i] + values[axis] * scale;
      return values[axis] * scale + this.offsets[wcs][i] + (i === 2 ? toolLengthOffset : 0);
    });
    if (moves && target.some(n => !Number.isFinite(n))) return error(2);
    const delta = target.map((n, i) => n - previous[i]);
    const length = Math.hypot(...delta);
    const probe = kind === 'Run' && moves ? PROBE_CYCLES[mode] : undefined;
    if (probe && length === 0) return error(33);
    // G10 and probe cycles reach here only with the planner empty (synchronizes()).
    if (codes.includes('G10')) {
      if (!axes.some(axis => values[axis] !== undefined)) return error(NO_AXIS_WORDS);
      if (values.L !== 2 && values.L !== 20) return error(20);
      if (values.P === undefined) return error(28);
      if (!Number.isInteger(values.P) || values.P < 0 || values.P > WORK_COORDINATE_SYSTEMS.length) return error(29);
      // P0 is the active system. L2 stores the given machine coordinate; L20 makes
      // the current position the given work coordinate.
      const system = values.P === 0 ? wcs : values.P - 1;
      axes.forEach((axis, i) => {
        if (values[axis] === undefined) return;
        this.offsets[system][i] = values.L === 2 ? values[axis] * scale
          : this.position[i] - values[axis] * scale - (i === 2 ? this.toolLengthOffset : 0);
      });
    }
    if (kind === 'Run') {
      this.units = units; this.distance = distance; this.mode = mode; this.feed = feed;
      this.wcs = wcs; this.toolLengthOffset = toolLengthOffset;
      this.spindleMode = codes.find(c => c === 'M3' || c === 'M4' || c === 'M5') || this.spindleMode;
      if (values.S !== undefined) this.spindle = values.S;
      if (codes.includes('M7')) this.coolantMode = ['flood', 'both'].includes(this.coolantMode) ? 'both' : 'mist';
      if (codes.includes('M8')) this.coolantMode = ['mist', 'both'].includes(this.coolantMode) ? 'both' : 'flood';
      if (codes.includes('M9')) this.coolantMode = 'off';
      for (const [name, value] of assignments) this.setNamedParameter(name, value);
      if (values.D !== undefined) this.send(`[MSG:INFO: Value is ${values.D.toFixed(3)}]`);
    }
    if (!moves) return ok();
    const rapidRate = length === 0 ? Math.max(...MAX_AXIS_RATES)
      : Math.min(...delta.map((n, i) => n === 0 ? Infinity : MAX_AXIS_RATES[i] * length / Math.abs(n)));
    const motion = { target, feed, rapidRate, rateMode: kind === 'Run' && mode === 'G0' ? 'rapid' : 'feed', kind };
    if (probe) return this.startProbe(motion, probe);
    this.queue.push(motion);
    this.next();
    ok();
  }

  // The planner is empty here. The line's ACK waits for the cycle to finish.
  startProbe(motion, probe) {
    const touching = this.inputs() !== '';
    if (touching === (probe.direction === 'toward')) {
      // mc_probe_cycle clears probe_succeeded before this check.
      this.probeReport = { ...this.probeReport, result: 'missed' };
      this.alarm(4);
      this.send('ok');
      return;
    }
    this.queue.push({ ...motion, probe });
    this.commandState = 'probing';
    this.next();
  }

  // The fraction of the remaining move at which the probe cycle's trigger fires, if any.
  probeTrigger(delta, fraction) {
    const boxes = Object.values(this.inputBoxes).filter(Boolean);
    if (this.motion.probe.direction === 'toward') {
      const enters = boxes.map(box => crossing(box, this.position, delta)).filter(Boolean).map(span => span.enter);
      const enter = Math.min(...enters);
      return enter <= fraction ? enter : undefined;
    }
    // FluidNC trips on probe OR toolsetter, so an away cycle releases only where
    // the path has left every input: walk the union of the (grown) boxes.
    const spans = boxes.map(box => crossing(grow(box, RELEASE_CLEARANCE), this.position, delta))
      .filter(Boolean).sort((a, b) => a.enter - b.enter);
    let release = 0;
    for (const span of spans) {
      if (span.enter > release) break;
      release = Math.max(release, span.exit);
    }
    return release <= fraction ? release : undefined;
  }

  finishProbe(outcome) {
    const { miss } = this.motion.probe;
    this.motion = null;
    this.state = 'Idle';
    if (outcome === 'contact' || miss === 'report') this.probeReport = { position: [...this.position], result: outcome };
    if (outcome === 'missed' && miss === 'alarm') {
      this.probeReport = { ...this.probeReport, result: 'missed' };
      this.alarm(5);
    }
    this.send(`[PRB:${format(this.probeReport.position)}:${this.probeReport.result === 'contact' ? 1 : 0}]`);
    this.commandState = 'ready';
    this.send('ok');
    this.resumeCommands();
  }

  next() {
    if (this.motion || !this.queue.length) return;
    this.motion = this.queue.shift();
    if (!this.state.startsWith('Hold')) this.state = this.motion.kind;
  }

  defer(raw, reason) {
    this.commandState = reason;
    this.pendingCommands.unshift(raw);
  }

  resumeCommands() {
    if (this.commandState === 'planner-full' && this.queue.length < 15) this.commandState = 'ready';
    if (this.commandState === 'synchronizing' && !this.motion && !this.queue.length) this.commandState = 'ready';
    while (this.pendingCommands.length && this.commandState === 'ready') this.command(this.pendingCommands.shift());
  }

  completeMotion(acknowledgment = 'none') {
    this.motion = null;
    this.state = 'Idle';
    if (acknowledgment === 'send') { this.commandState = 'ready'; this.send('ok'); }
    this.next();
    this.resumeCommands();
  }

  advanceDwell(seconds) {
    if (seconds < this.motion.dwellSeconds) { this.motion.dwellSeconds -= seconds; return null; }
    const remaining = seconds - this.motion.dwellSeconds;
    this.completeMotion('send');
    return remaining;
  }

  advanceLinear(seconds) {
    const delta = this.motion.target.map((n, i) => n - this.position[i]);
    const duration = Math.hypot(...delta) / (this.motionFeed() / 60);
    const fraction = duration === 0 ? 1 : Math.min(1, seconds / duration);
    const trigger = this.motion.probe ? this.probeTrigger(delta, fraction) : undefined;
    if (trigger !== undefined) {
      this.position = this.position.map((n, i) => n + delta[i] * trigger);
      this.finishProbe('contact');
      return seconds - duration * trigger;
    }
    if (seconds < duration) {
      this.position = this.position.map((n, i) => n + delta[i] * seconds / duration);
      return null;
    }
    this.position = this.motion.target;
    if (this.motion.probe) this.finishProbe('missed');
    else this.completeMotion();
    return seconds - duration;
  }

  tick(seconds) {
    while (this.motion && !this.state.startsWith('Hold')) {
      seconds = this.motion.dwellSeconds !== undefined ? this.advanceDwell(seconds) : this.advanceLinear(seconds);
      if (seconds === null) return;
    }
  }
}

module.exports = { GrblSimulator };
