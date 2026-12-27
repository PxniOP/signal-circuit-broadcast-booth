'use strict';

const $ = id => document.getElementById(id);
const { AudioContext: AudioEngine = window.webkitAudioContext } = window;
const [NORTH, EAST, SOUTH, WEST] = [1, 2, 4, 8];
const ports = [
  { bit: NORTH, back: SOUTH, x: 0, y: -1, name: 'north', end: '50 0' },
  { bit: EAST, back: WEST, x: 1, y: 0, name: 'east', end: '100 50' },
  { bit: SOUTH, back: NORTH, x: 0, y: 1, name: 'south', end: '50 100' },
  { bit: WEST, back: EAST, x: -1, y: 0, name: 'west', end: '0 50' }
];
const keyDirections = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];
const stages = [
  ['Patch in', 'Turn tiles to extend the lit wire from IN to OUT.'],
  ['Light the relay', 'Route through the diamond before reaching OUT.'],
  ['Sync the uplink', 'Light both diamonds. The two A tiles turn together.']
];
const limit = 60_000;
const scoreKey = 'signal-circuit-scores-v1';

let mode = 'timed';
let phase = 'ready';
let pack = 0;
let level = 0;
let moves = 0;
let board;
let masks;
let focusTile;
let coachingTile;
let priorSignal = '';
let timeLeft = limit;
let deadline = 0;
let clockTimer;
let stageTimer;
let audio;
let soundOn = false;

function readScores() {
  try {
    const saved = JSON.parse(localStorage.getItem(scoreKey));
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

const scores = readScores();
const packLabel = () => String(pack + 1).padStart(2, '0');
const stageLabel = () => String(level + 1).padStart(2, '0');
const secondsLabel = tenths => (tenths / 10).toFixed(1) + 's';

function bestRuns() {
  const saved = scores[pack];
  return Array.isArray(saved) ? saved.filter(item => item &&
    Number.isInteger(item.tenths) && item.tenths >= 0 && item.tenths <= 600 &&
    Number.isInteger(item.moves) && item.moves > 0) : [];
}

function showScores() {
  const best = bestRuns();
  $('score-empty').hidden = best.length > 0;
  $('scores').hidden = best.length === 0;
  $('scores').replaceChildren(...best.map(item => {
    const row = document.createElement('li');
    row.textContent = `${secondsLabel(item.tenths)} · ${item.moves} turns`;
    return row;
  }));
}

function saveScore(tenths) {
  const previous = bestRuns();
  const best = previous[0];
  const record = !best || tenths < best.tenths || (tenths === best.tenths && moves < best.moves);
  scores[pack] = [...previous, { tenths, moves }]
    .sort((a, b) => a.tenths - b.tenths || a.moves - b.moves).slice(0, 3);
  try {
    localStorage.setItem(scoreKey, JSON.stringify(scores));
  } catch {
    // The scoreboard remains available for this page session.
  }
  showScores();
  return record;
}

function sound(notes) {
  if (!soundOn || !audio || audio.state !== 'running') return;
  const start = audio.currentTime;
  for (const [index, frequency] of notes.entries()) {
    const playAt = start + index * 0.075;
    const oscillator = audio.createOscillator();
    const envelope = audio.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    envelope.gain.setValueAtTime(0.001, playAt);
    envelope.gain.exponentialRampToValueAtTime(0.075, playAt + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, playAt + 0.13);
    oscillator.connect(envelope);
    envelope.connect(audio.destination);
    oscillator.start(playAt);
    oscillator.stop(playAt + 0.14);
  }
}

$('sound').disabled = !AudioEngine;
$('sound').onclick = async () => {
  if (soundOn) {
    soundOn = false;
  } else {
    try {
      audio ??= new AudioEngine();
      await audio.resume();
      soundOn = audio.state === 'running';
    } catch {
      soundOn = false;
    }
  }
  $('sound').setAttribute('aria-pressed', String(soundOn));
  $('sound-state').textContent = soundOn ? 'on' : 'off';
  sound([440, 660]);
};

function neighbor(index, direction) {
  const x = index % board.size + direction.x;
  const y = Math.floor(index / board.size) + direction.y;
  return x >= 0 && x < board.size && y >= 0 && y < board.size ? y * board.size + x : -1;
}

function liveSignal() {
  const live = new Set();
  if (masks[board.input] & WEST) {
    const pending = [board.input];
    live.add(board.input);
    for (const index of pending) {
      for (const direction of ports) {
        const adjacent = neighbor(index, direction);
        if (adjacent >= 0 && (masks[index] & direction.bit) && (masks[adjacent] & direction.back) && !live.has(adjacent)) {
          live.add(adjacent);
          pending.push(adjacent);
        }
      }
    }
  }
  const output = live.has(board.output) && Boolean(masks[board.output] & EAST);
  const lit = board.beacons.filter(index => live.has(index)).length;
  return { live, output, lit, solved: output && lit === board.beacons.length };
}

function drawTerminal(column, index) {
  const row = Math.floor(index / board.size);
  column.replaceChildren(...Array.from({ length: board.size }, (_, line) => {
    const port = document.createElement('div');
    port.className = line === row ? 'port active' : 'port';
    return port;
  }));
}

function setFocus(index) {
  focusTile = index;
  for (const [position, tile] of Array.from($('board').children).entries()) {
    tile.tabIndex = phase === 'playing' && position === index ? 0 : -1;
  }
}

function paintBoard(signal, rotated = []) {
  const enabled = phase === 'playing';
  Array.from($('board').children).forEach((tile, index) => {
    const energized = signal.live.has(index);
    const beacon = board.beacons.includes(index);
    const linked = board.linked.includes(index);
    const connections = ports.filter(direction => masks[index] & direction.bit);
    tile.disabled = !enabled;
    const suggested = enabled && coachingTile === index;
    tile.className = 'tile' + (energized ? ' live' : '') + (beacon ? ' beacon' : '') +
      (linked ? ' linked' : '') + (suggested ? ' suggested' : '');
    const annotations = [
      index === board.input ? 'input terminal' : '',
      index === board.output ? 'output terminal' : '',
      beacon ? 'relay diamond' : '',
      linked ? 'linked tile A' : '',
      energized ? 'powered' : '',
      suggested ? 'try this tile first' : ''
    ].filter(Boolean);
    tile.setAttribute('aria-label', [
      `Row ${Math.floor(index / board.size) + 1} column ${index % board.size + 1}`,
      ...annotations, `ports ${connections.map(direction => direction.name).join(' and ')}`
    ].join(', '));
    if (tile.dataset.mask !== String(masks[index])) {
      const wire = connections.map(direction => `<path d="M50 50 L${direction.end}"/>`).join('');
      const center = beacon ? '<path class="beacon-shape" d="M50 37 L63 50 L50 63 L37 50 Z"/>' :
        '<circle class="pin" cx="50" cy="50" r="6"/>';
      tile.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true"><g class="wire">${wire}</g>${center}</svg>` +
        (linked ? '<span aria-hidden="true" class="link-mark">A</span>' : '');
      if (rotated.includes(index)) tile.firstElementChild.classList.add('turned');
      tile.dataset.mask = String(masks[index]);
    }
  });
  setFocus(focusTile);
  $('input-ports').querySelector('.active').classList.toggle('live', signal.live.has(board.input));
  const outputPort = $('output-ports').querySelector('.active');
  outputPort.classList.toggle('live', signal.output);
  outputPort.classList.toggle('waiting', signal.output && !signal.solved);
  $('signal').dataset.live = String(signal.solved);
  $('signal').dataset.waiting = String(signal.output && !signal.solved && enabled);
  $('signal-label').textContent = signal.solved ? 'On air' : phase === 'ready' ? 'Standby' :
    phase === 'finished' ? 'Offline' : signal.output ? 'OUT linked' :
      board.beacons.length ? `Relays ${signal.lit}/${board.beacons.length}` : 'Routing';
  $('moves').textContent = String(moves).padStart(2, '0');
}

function loadStage() {
  board = CIRCUIT_PACKS[pack][level];
  masks = [...board.masks];
  const tiles = document.createDocumentFragment();
  for (let index = 0; index < masks.length; index++) {
    const button = document.createElement('button');
    button.type = 'button';
    button.addEventListener('click', () => turn(index));
    button.addEventListener('focus', () => setFocus(index));
    tiles.append(button);
  }
  $('board').replaceChildren(tiles);
  $('machine').style.setProperty('--size', board.size);
  $('machine').classList.remove('online');
  drawTerminal($('input-ports'), board.input);
  drawTerminal($('output-ports'), board.output);
  $('stage-title').textContent = `${stageLabel()} / ${stages[level][0]}`;
  $('level').innerHTML = `${stageLabel()}<span> / 03</span>`;
  const signal = liveSignal();
  coachingTile = board.firstHint?.[0] ?? -1;
  focusTile = coachingTile >= 0 ? coachingTile : board.input;
  $('instruction').textContent = phase === 'playing' && coachingTile >= 0
    ? 'Turn the marked tile to extend the lit wire from IN.'
    : stages[level][1];
  priorSignal = '';
  paintBoard(signal);
}

$('board').addEventListener('keydown', event => {
  if (event.repeat && event.key === 'Enter') event.preventDefault();
  const direction = keyDirections.indexOf(event.key);
  if (phase !== 'playing' || direction < 0) return;
  event.preventDefault();
  const next = neighbor(focusTile, ports[direction]);
  if (next >= 0) $('board').children[next].focus();
});

function setPhase(next) {
  phase = next;
  document.body.classList.toggle('is-playing', phase === 'playing' || phase === 'cleared');
  document.body.classList.toggle('is-finished', phase === 'finished');
  $('lobby').hidden = phase !== 'ready';
  $('session').hidden = phase !== 'playing' && phase !== 'cleared';
  $('result').hidden = phase !== 'finished';
  $('standings').hidden = phase === 'playing' || phase === 'cleared';
}

function showTime() {
  const tenths = Math.ceil(timeLeft / 100);
  if (mode === 'practice' && phase !== 'ready') {
    $('time').textContent = 'Untimed';
  } else {
    $('time').innerHTML = `${(tenths / 10).toFixed(1)}<span>s</span>`;
  }
  $('bar').style.transform = `scaleX(${timeLeft / limit})`;
  $('time').closest('.rig').classList.toggle('is-urgent', mode === 'timed' && timeLeft <= 10_000);
}

function tick() {
  if (phase !== 'playing' || mode === 'practice') return;
  timeLeft = Math.max(0, deadline - performance.now());
  showTime();
  if (!timeLeft) finish(false);
}

function startClock() {
  if (mode === 'practice') return;
  deadline = performance.now() + timeLeft;
  clockTimer = setInterval(tick, 80);
}

function start(nextMode) {
  clearInterval(clockTimer);
  clearTimeout(stageTimer);
  mode = nextMode;
  level = 0;
  moves = 0;
  timeLeft = limit;
  setPhase('playing');
  loadStage();
  showTime();
  $('session-label').textContent = `${mode === 'timed' ? 'Timed run' : 'Practice'} · pack ${packLabel()}`;
  $('message').textContent = coachingTile >= 0 ? 'Turn the marked tile to follow the lit wire.' : 'Follow the lit wire to OUT.';
  $('board').children[focusTile].focus();
  startClock();
}

function turn(index) {
  if (phase !== 'playing') return;
  tick();
  if (phase !== 'playing') return;

  const group = board.linked.includes(index) ? board.linked : [index];
  for (const cell of group) masks[cell] = ((masks[cell] << 1) & 15) | (masks[cell] >> 3);
  moves++;
  const signal = liveSignal();
  if (coachingTile === index && masks[index] === board.firstHint[1]) {
    coachingTile = -1;
    $('instruction').textContent = stages[level][1];
    $('message').textContent = 'Follow the lit wire to OUT.';
  }
  paintBoard(signal, group);

  if (signal.solved) {
    clearInterval(clockTimer);
    $('machine').classList.add('online');
    if (level === stages.length - 1) {
      finish(true);
      return;
    }
    setPhase('cleared');
    paintBoard(signal);
    $('message').textContent = 'Signal through. Switching circuits…';
    sound([480, 650, 860]);
    stageTimer = setTimeout(() => {
      level++;
      setPhase('playing');
      loadStage();
      $('message').textContent = level === 1 ? 'One relay is required.' : 'Two relays and linked tiles are in play.';
      $('board').children[focusTile].focus();
      startClock();
    }, 750);
    return;
  }

  if (board.beacons.length) {
    const status = signal.output ? 'Output reached. Route through every diamond.' :
      `${signal.lit} of ${board.beacons.length} diamonds powered.`;
    if (status !== priorSignal) {
      $('message').textContent = status;
      priorSignal = status;
      if (signal.output) {
        sound([330, 392]);
        return;
      }
    }
  }
  sound(signal.live.has(index) ? [355] : [245]);
}

function finish(won) {
  clearInterval(clockTimer);
  clearTimeout(stageTimer);
  setPhase('finished');
  paintBoard(liveSignal());
  let detail = `${level} of 3 circuits connected. ${moves} turns.`;
  if (won) {
    detail = `Three circuits in ${moves} turns.`;
    if (mode === 'timed') {
      const tenths = 600 - Math.ceil(timeLeft / 100);
      const record = saveScore(tenths);
      detail = `${secondsLabel(tenths)} · ${moves} turns. ${record ? 'New best on this device.' : 'Broadcast restored.'}`;
    }
  }
  $('result-title').textContent = won ? 'You’re on air.' : 'Signal lost.';
  $('result-detail').textContent = detail;
  $('again').textContent = mode === 'practice' ? 'Start timed run' : won ? 'Next player' : 'Try again';
  $('practice-again').hidden = mode !== 'practice';
  $('message').textContent = `${$('result-title').textContent} ${detail}`;
  $('again').focus();
  sound(won ? [392, 523, 659, 784] : [280, 210]);
}

function lobby() {
  clearInterval(clockTimer);
  clearTimeout(stageTimer);
  timeLeft = limit;
  level = 0;
  moves = 0;
  setPhase('ready');
  showTime();
  loadStage();
  showScores();
  $('message').textContent = '';
}

$('pack').onchange = () => {
  pack = Number($('pack').value);
  lobby();
};
$('pack').value = String(pack);
$('start').onclick = () => start('timed');
$('practice').onclick = () => start('practice');
$('again').onclick = () => start('timed');
$('practice-again').onclick = () => start('practice');
$('end').onclick = $('return').onclick = () => {
  lobby();
  $('start').focus();
};
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (phase === 'playing' || phase === 'cleared')) {
    lobby();
    $('start').focus();
  }
});
lobby();
