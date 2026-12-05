const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.env.BASE_URL || 'http://localhost:8080';
const launch = () => chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined, headless: true, args: ['--no-sandbox'] });

/**
 * Sits between the page and the game socket. A move the page sends can be held back (the server
 * has not seen it yet) or rewritten into an illegal one (the server will refuse it).
 */
async function interceptMoves(page) {
  const socket = { held: [], hold: true, rewrite: null, server: null };
  await page.routeWebSocket(/\/ws\/.*\/websocket/, ws => {
    const server = ws.connectToServer();
    socket.server = server;
    ws.onMessage(message => {
      if (typeof message === 'string' && message.includes('/move')) {
        const sent = socket.rewrite ? socket.rewrite(message) : message;
        if (socket.hold) { socket.held.push(sent); return; }
        server.send(sent);
        return;
      }
      server.send(message);
    });
    server.onMessage(message => ws.send(message));
  });
  socket.release = () => {
    socket.hold = false;
    socket.held.splice(0).forEach(message => socket.server.send(message));
  };
  return socket;
}

async function startBotGame(page) {
  await page.goto(base + '/play?lang=en');
  await page.locator('[data-bot-diff]').selectOption('EASY');
  await page.locator('[data-bot-think]').selectOption('100');
  await page.locator('[data-start-bot]').click();
  await page.waitForURL('**/play?id=*');
  // Count every board sound the game asks for.
  await page.evaluate(() => {
    window.boardSounds = [];
    const play = Checkers.Sound.play;
    Checkers.Sound.play = kind => { window.boardSounds.push(kind); play(kind); };
  });
  return new URL(page.url()).searchParams.get('id');
}

async function quietMove(page, id) {
  await page.waitForFunction(() => document.querySelector('[data-board] .can-move') && !document.querySelector('.piece-motion'));
  const paths = await page.evaluate(id => Checkers.api('/api/games/' + id + '/legal-moves'), id);
  const path = paths.find(candidate => candidate.length === 2);
  assert(path, 'no quiet move available');
  return path;
}

async function drag(page, from, to) {
  const start = await page.locator('[data-square=' + from + ']').boundingBox();
  const end = await page.locator('[data-square=' + to + ']').boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 10 });
  await page.mouse.up();
}

// Read in one task right after release, before any socket frame can be handled.
function snapshot(page, path) {
  return page.evaluate(([from, to]) => ({
    target: document.querySelector('[data-square=' + to + '] .piece')?.dataset.code || null,
    source: document.querySelector('[data-square=' + from + '] .piece')?.dataset.code || null,
    flying: !!document.querySelector('.piece-motion'),
    moves: Number(document.querySelector('[data-move-count]').textContent),
    sounds: window.boardSounds.slice()
  }), path);
}

test('own moves land, update the log and sound on release, before the server answers', { timeout: 60000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const socket = await interceptMoves(page);
    const id = await startBotGame(page);

    const path = await quietMove(page, id);
    await drag(page, path[0], path[1]);
    const released = await snapshot(page, path);
    assert.equal(socket.held.length, 1, 'the server must not have the move yet');
    assert.deepEqual(released, { target: 'WM', source: null, flying: false, moves: 1, sounds: ['move'] });
    assert.equal(await page.locator('[data-you-card].is-active-turn').count(), 0, 'turn must pass at once');

    socket.release();
    await page.waitForFunction(() => Number(document.querySelector('[data-move-count]').textContent) >= 2 && !document.querySelector('.piece-motion'));
    const game = await page.evaluate(id => Checkers.api('/api/games/' + id), id);
    assert.equal(game.moves[0].path, path.join(','));
    // One sound for the player's move (not replayed on confirmation) and one for the bot's reply.
    assert.deepEqual(await page.evaluate(() => window.boardSounds), ['move', 'move']);
    assert.equal(await page.locator('[data-move-log] .move-log-row').count(), 1);

    // A click move is just as immediate.
    const next = await quietMove(page, id);
    await page.locator('[data-square=' + next[0] + ']').click();
    await page.locator('[data-square=' + next[1] + ']').click();
    const clicked = await snapshot(page, next);
    assert.equal(clicked.moves, 3);
    assert.equal(socket.held.length, 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('a move the server refuses is rolled back with an error', { timeout: 60000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const socket = await interceptMoves(page);
    const id = await startBotGame(page);

    const path = await quietMove(page, id);
    // The server receives from→from instead, which it rejects.
    socket.rewrite = message => message.split(path[1]).join(path[0]);
    socket.hold = false;
    await drag(page, path[0], path[1]);
    const released = await snapshot(page, path);
    assert.equal(released.target, 'WM');
    assert.equal(released.moves, 1);

    await page.locator('.toast.error').first().waitFor();
    await page.waitForFunction(([from, to]) =>
      document.querySelector('[data-square=' + from + '] .piece')
      && !document.querySelector('[data-square=' + to + '] .piece')
      && document.querySelector('[data-move-count]').textContent === '0'
      && document.querySelector('[data-board] .can-move'), path);
    assert.equal(await page.locator('[data-move-log] .move-log-row').count(), 0);
    assert.equal(await page.locator('[data-you-card].is-active-turn').count(), 1);
    const game = await page.evaluate(id => Checkers.api('/api/games/' + id), id);
    assert.equal(game.moves.length, 0);

    // The same move, sent unchanged, is then accepted.
    socket.rewrite = null;
    await drag(page, path[0], path[1]);
    await page.waitForFunction(() => Number(document.querySelector('[data-move-count]').textContent) >= 2);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
