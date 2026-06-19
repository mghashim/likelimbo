import * as THREE from 'three';
import { Input } from './Input.js';
import { AudioEngine } from './Audio.js';
import { Environment } from './Environment.js';
import { Level } from './Level.js';
import { Player } from './Player.js';
import { createComposer } from './postfx.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

function aabb(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

export class Game {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.cb = callbacks;
    this.state = 'title';            // title | playing | dead | won
    this.deaths = 0;
    this.deadTimer = 0;
    this.fade = 1;
    this.elapsed = 0;
    this.currentSpawn = null;
    this._hint = null;

    this._initRenderer();
    this._initScene();

    this.input = new Input();
    this.audio = new AudioEngine();
    this.environment = new Environment(this.scene, this.level.maxX);

    // place the boy at the spawn
    this.currentSpawn = { ...this.level.spawn };
    this.player.reset(this.level.spawn.x, this.level.spawn.y);

    this._activated = this.level.checkpoints.map(() => false);

    window.addEventListener('resize', () => this._onResize());
    this._clock = new THREE.Clock();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);

    if (this.cb.onReady) this.cb.onReady();
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.1, 240);
    this.camera.position.set(0, 1.8, 18);

    this.level = new Level(this.scene);
    this.player = new Player(this.scene);

    const { composer, fxPass } = createComposer(this.renderer, this.scene, this.camera);
    this.composer = composer;
    this.fxPass = fxPass;

    this._onResize();
  }

  // called from a user gesture
  begin() {
    if (this.state !== 'title') return;
    this.audio.start();
    // clear any stale sfx flags from the idle title-screen settle
    this.player.landEmitted = 0;
    this.player.jumpEmitted = false;
    this.player.stepEmitted = false;
    this.state = 'playing';
  }

  restartFromCheckpoint() {
    this.player.reset(this.currentSpawn.x, this.currentSpawn.y);
    this.state = 'playing';
    this.fade = 1;
  }

  restartGame() {
    this.deaths = 0;
    this._activated = this._activated.map(() => false);
    this.currentSpawn = { ...this.level.spawn };
    this.player.reset(this.level.spawn.x, this.level.spawn.y);
    this.level.goal.reached = false;
    this.state = 'playing';
    this.fade = 1;
    if (this.cb.onDeaths) this.cb.onDeaths(0);
  }

  _onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.composer) this.composer.setSize(w, h);
    if (this.fxPass) this.fxPass.uniforms.resolution.value = [this.renderer.domElement.width, this.renderer.domElement.height];
    // visible half-width at the gameplay plane (z=0) for camera clamping
    const distance = this.camera.position.z;
    const vh = 2 * Math.tan((this.camera.fov * Math.PI) / 180 / 2) * distance;
    this._halfView = (vh * this.camera.aspect) / 2;
  }

  _loop() {
    requestAnimationFrame(this._loop);
    const dt = Math.min(this._clock.getDelta(), 1 / 30);
    this.elapsed += dt;
    this._update(dt);
    this._render();
  }

  _update(dt) {
    this.level.update(dt, this.elapsed);

    if (this.state === 'title') {
      // idle the boy and breathe the world behind the menu
      this.player.update(dt, this._noInput(), this._solids(), this.level.boxes);
      this._updateBoxes(dt);
      this._followCamera(dt, true);
      this.environment.update(dt, this.camera.position.x);
      if (this.input.restart) {/* ignore */}
      return;
    }

    if (this.state === 'won') {
      this.player.update(dt, this._noInput(), this._solids(), this.level.boxes);
      this._followCamera(dt, false);
      this.environment.update(dt, this.camera.position.x);
      return;
    }

    if (this.state === 'dead') {
      this.deadTimer += dt;
      this.player.update(dt, this._noInput(), this._solids(), this.level.boxes);
      // hold, then fade out, then respawn
      if (this.deadTimer > 0.55) this.fade = clamp(this.fade - dt * 2.6, 0, 1);
      if (this.deadTimer > 1.25) {
        this.player.reset(this.currentSpawn.x, this.currentSpawn.y);
        this.camera.position.x = this.currentSpawn.x;
        this.state = 'playing';
      }
      this._followCamera(dt, true);
      this.environment.update(dt, this.camera.position.x);
      return;
    }

    // ---- PLAYING ----
    this.fade = clamp(this.fade + dt * 2.2, 0, 1);

    if (this.input.restart) {
      this.input.restart = false;
      this.restartFromCheckpoint();
    }

    // carry the player on a moving platform (uses last frame's contact)
    const on = this.player.standingOn;
    if (on && on.type === 'mover') {
      this.player.x += on.dx;
      this.player.y += on.dy;
    }

    this._updateBoxes(dt);
    this.player.update(dt, this.input, this._solids(), this.level.boxes);

    this._sfx();
    this._hazards();
    this._checkpoints();
    this._goal();

    this._followCamera(dt, false);
    this.environment.update(dt, this.camera.position.x);
    this._updateHint();
  }

  _noInput() {
    return { left: false, right: false, jumpHeld: false, consumeJump: () => false };
  }

  // static solids + moving platforms (NOT crates — those are handled separately)
  _solids() {
    return this.level.solids.concat(this.level.movers);
  }

  _updateBoxes(dt) {
    const supports = this.level.solids.concat(this.level.movers);
    for (const b of this.level.boxes) {
      b.vy = (b.vy || 0) - 40 * dt;
      b.vy = Math.max(b.vy, -26);
      const prevBottom = b.y;
      b.y += b.vy * dt;
      b.grounded = false;
      const checkAgainst = supports.concat(this.level.boxes.filter((o) => o !== b));
      for (const s of checkAgainst) {
        if (!aabb(b.x, b.y, b.w, b.h, s.x, s.y, s.w, s.h)) continue;
        const top = s.y + s.h;
        if (b.vy <= 0 && prevBottom >= top - 0.35) {
          b.y = top;
          b.vy = 0;
          b.grounded = true;
        }
      }
      if (b.mesh) b.mesh.position.set(b.x + b.w / 2, b.y + b.h / 2, 0);
    }
  }

  _sfx() {
    const p = this.player;
    if (p.jumpEmitted) { this.audio.jump(); p.jumpEmitted = false; }
    if (p.landEmitted) { this.audio.land(clamp(p.landEmitted / 12, 0.2, 1)); p.landEmitted = 0; }
    if (p.stepEmitted && p.grounded) { this.audio.footstep(); }
  }

  _hazards() {
    const p = this.player;
    if (p.dead) return;
    // forgiving hitbox
    const pad = 0.12;
    const px = p.x - p.hw + pad, py = p.y - p.hh + pad, pw = p.w - pad * 2, ph = p.h - pad * 2;

    // fell out of the world
    if (p.feetY < this.level.killY) { this.kill(false); return; }

    for (const h of this.level.hazards) {
      if (aabb(px, py, pw, ph, h.x, h.y, h.w, h.h)) {
        this.kill(h.type === 'water');
        return;
      }
    }

    // swinging blades — treat the bob as a circle
    const pr = 0.42;
    for (const pen of this.level.pendulums) {
      const dx = p.x - pen.bx;
      const dy = (p.y + 0.1) - pen.by;
      if (dx * dx + dy * dy < (pen.r + pr) * (pen.r + pr)) {
        this.kill(false);
        return;
      }
    }
  }

  kill(splash) {
    if (this.player.dead) return;
    this.player.kill();
    this.state = 'dead';
    this.deadTimer = 0;
    this.deaths++;
    if (splash) this.audio.splash();
    this.audio.die();
    if (this.cb.onDeaths) this.cb.onDeaths(this.deaths);
  }

  _checkpoints() {
    const cps = this.level.checkpoints;
    for (let i = 0; i < cps.length; i++) {
      if (!this._activated[i] && this.player.x > cps[i].x) {
        this._activated[i] = true;
        this.currentSpawn = { ...cps[i] };
        if (i > 0) this.audio.checkpoint();
      }
    }
  }

  _goal() {
    const g = this.level.goal;
    if (!g || g.reached) return;
    if (this.player.x > g.x - 0.5) {
      g.reached = true;
      this.state = 'won';
      this.audio.win();
      if (this.cb.onWin) this.cb.onWin({ deaths: this.deaths });
    }
  }

  _followCamera(dt, snap) {
    const p = this.player;
    let tx = p.x + this.facingLook(p) ;
    let ty = clamp(p.y * 0.45 + 1.4, -1.2, 6.5);

    // clamp to level bounds
    const minX = this.level.minX + this._halfView * 0.7;
    const maxX = this.level.maxX - this._halfView * 0.7;
    tx = clamp(tx, minX, maxX);

    const k = snap ? 1 : clamp(dt * 3.4, 0, 1);
    this.camera.position.x = lerp(this.camera.position.x, tx, snap ? 1 : k);
    this.camera.position.y = lerp(this.camera.position.y, ty, snap ? 1 : clamp(dt * 2.2, 0, 1));
    this.camera.lookAt(this.camera.position.x, this.camera.position.y - 0.3, 0);
  }

  facingLook(p) {
    return clamp(p.vx * 0.35, -2.2, 2.2);
  }

  _updateHint() {
    const x = this.player.x;
    let h = '';
    if (x < 8) h = '→  move';
    else if (x > 10 && x < 16.5) h = 'space  ·  jump the gap';
    else if (x > 49 && x < 57) h = 'push the crate to climb';
    else if (x > 75 && x < 82) h = 'ride the platform across';
    if (h !== this._hint) {
      this._hint = h;
      if (this.cb.onHint) this.cb.onHint(h);
    }
  }

  _render() {
    if (this.fxPass) {
      this.fxPass.uniforms.time.value = this.elapsed;
      this.fxPass.uniforms.fade.value = this.fade;
    }
    this.composer.render();
  }
}
