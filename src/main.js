// Entry point: wires the DOM overlays to the Game and boots it. Three.js is
// dynamically imported so that a CDN/network failure can be caught and shown
// to the player instead of failing silently.

const $ = (id) => document.getElementById(id);

const overlay = $('overlay');
const winScreen = $('win');
const loader = $('loader');
const fatal = $('fatal');
const hint = $('hint');
const deathsEl = $('deaths');
const winStats = $('win-stats');

let booted = false;

function showFatal(message) {
  if (loader) loader.classList.add('hidden');
  if (fatal) {
    fatal.classList.remove('hidden');
    fatal.innerHTML =
      `<div><strong>the forest would not load</strong><br><br>` +
      `${message}<br><br>` +
      `LIKELIMBO loads three.js from a CDN, so it needs an internet connection.<br>` +
      `Serve the folder over http (not file://) and check your network, then reload.</div>`;
  }
}

window.addEventListener('error', (e) => {
  // a failed module/script (e.g. the three.js CDN) surfaces here
  if (!booted && e && (e.message || e.filename)) {
    showFatal(e.message || ('failed to load ' + e.filename));
  }
});
window.addEventListener('unhandledrejection', (e) => {
  if (!booted) showFatal((e.reason && e.reason.message) || String(e.reason || 'unknown error'));
});

// Safety net: if nothing has booted in 15s, the CDN is probably unreachable.
const watchdog = setTimeout(() => {
  if (!booted) showFatal('Timed out while loading three.js.');
}, 15000);

async function boot() {
  loader.classList.remove('hidden');
  try {
    const { Game } = await import('./Game.js');
    const canvas = $('scene');

    const game = new Game(canvas, {
      onReady() {
        booted = true;
        clearTimeout(watchdog);
        loader.classList.add('hidden');
      },
      onHint(text) {
        if (!text) { hint.classList.remove('show'); return; }
        hint.textContent = text;
        hint.classList.add('show');
      },
      onDeaths(n) {
        deathsEl.textContent = 'deaths: ' + n;
      },
      onWin({ deaths }) {
        winStats.textContent = deaths === 0
          ? 'not once did you fall'
          : `you fell ${deaths} time${deaths === 1 ? '' : 's'} on the way`;
        winScreen.classList.remove('hidden');
      },
    });

    const start = () => {
      if (game.state !== 'title') return;
      overlay.classList.add('hidden');
      game.begin();
      game.audio.resume();
    };

    $('start-btn').addEventListener('click', start);
    // also let the keyboard / a tap start the game from the title screen
    window.addEventListener('keydown', (e) => {
      if (game.state === 'title' && (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyW' || e.code === 'ArrowUp')) {
        start();
      }
    });
    overlay.addEventListener('touchstart', start, { passive: true });

    $('restart-btn').addEventListener('click', () => {
      winScreen.classList.add('hidden');
      game.restartGame();
    });
  } catch (err) {
    console.error(err);
    showFatal((err && err.message) || String(err));
  }
}

boot();
