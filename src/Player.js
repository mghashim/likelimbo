import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// Corner-based AABB overlap
function overlap(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

export class Player {
  constructor(scene) {
    this.scene = scene;

    // collision box (centered origin)
    this.w = 0.56;
    this.h = 1.4;
    this.hw = this.w / 2;
    this.hh = this.h / 2;

    // state
    this.x = 0; this.y = 0;
    this.vx = 0; this.vy = 0;
    this.grounded = false;
    this.standingOn = null;
    this.facing = 1;
    this.dead = false;
    this.deathT = 0;

    // tuning
    this.GRAVITY = 40;
    this.MOVE = 6.4;
    this.ACCEL_G = 65;
    this.ACCEL_A = 30;
    this.FRICTION = 55;
    this.JUMP_VY = 15.2;        // peak height ≈ v²/2g ≈ 2.9
    this.MAX_FALL = 26;
    this.COYOTE = 0.10;
    this.BUFFER = 0.12;

    this._coyote = 0;
    this._buffer = 0;
    this._walk = 0;
    this._airBlend = 0;
    this.stepEmitted = false;   // Game reads/clears this to play a footstep

    this._build();
  }

  _build() {
    this.mesh = new THREE.Group();
    const black = new THREE.MeshBasicMaterial({ color: 0x000000, fog: true });

    // torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.52, 0.24), black);
    torso.position.y = 0.2;
    this._torso = torso;
    this.mesh.add(torso);

    // head
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.185, 16, 12), black);
    head.position.y = 0.56;
    head.scale.set(0.92, 1, 0.92);
    this._head = head;
    this.mesh.add(head);

    // glowing eyes
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
    const eyeGeo = new THREE.SphereGeometry(0.038, 8, 8);
    const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
    const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
    eyeL.position.set(0.055, 0.575, 0.16);
    eyeR.position.set(0.125, 0.575, 0.15);
    head.add(eyeL); head.add(eyeR);

    // soft additive glow behind the eyes
    const glowTex = this._eyeGlowTexture();
    const glowMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const glow = new THREE.Sprite(glowMat);
    glow.scale.set(0.5, 0.5, 0.5);
    glow.position.set(0.09, 0.575, 0.1);
    head.add(glow);
    this._eyeGlow = glow;

    // limbs on pivots so they can swing
    this._legF = this._limb(0.16, 0.6, 0.07, -0.06);
    this._legB = this._limb(0.16, 0.6, -0.07, -0.06);
    this._armF = this._limb(0.12, 0.46, 0.05, 0.4);
    this._armB = this._limb(0.12, 0.46, -0.05, 0.4);
    [this._legF, this._legB, this._armF, this._armB].forEach((p) => this.mesh.add(p.pivot));

    this.scene.add(this.mesh);
  }

  _limb(w, len, x, y) {
    const pivot = new THREE.Object3D();
    pivot.position.set(x, y, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0x000000, fog: true });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, len, w), mat);
    mesh.position.y = -len / 2;
    pivot.add(mesh);
    return { pivot, len };
  }

  _eyeGlowTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 1, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(0.5, 'rgba(220,235,255,0.35)');
    grad.addColorStop(1, 'rgba(220,235,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }

  get feetY() { return this.y - this.hh; }

  reset(x, feetY) {
    this.x = x;
    this.y = feetY + this.hh;
    this.vx = 0; this.vy = 0;
    this.grounded = false;
    this.dead = false;
    this.deathT = 0;
    this.facing = 1;
    this.mesh.rotation.z = 0;
    this.mesh.scale.set(1, 1, 1);
    this._coyote = this._buffer = 0;
    this._sync();
  }

  kill() {
    if (this.dead) return;
    this.dead = true;
    this.deathT = 0;
    this.vx = 0;
  }

  // ---- main physics step ----
  update(dt, input, solids, boxes) {
    if (this.dead) { this._deathAnim(dt); return; }

    const left = input.left, right = input.right;
    const dir = (right ? 1 : 0) - (left ? 1 : 0);

    // horizontal acceleration / friction
    const accel = this.grounded ? this.ACCEL_G : this.ACCEL_A;
    if (dir !== 0) {
      this.vx += dir * accel * dt;
      this.vx = clamp(this.vx, -this.MOVE, this.MOVE);
      this.facing = dir;
    } else {
      const f = this.FRICTION * dt;
      if (this.vx > 0) this.vx = Math.max(0, this.vx - f);
      else if (this.vx < 0) this.vx = Math.min(0, this.vx + f);
    }

    // timers
    this._coyote = this.grounded ? this.COYOTE : Math.max(0, this._coyote - dt);
    if (input.consumeJump()) this._buffer = this.BUFFER;
    else this._buffer = Math.max(0, this._buffer - dt);

    // jump
    if (this._buffer > 0 && this._coyote > 0) {
      this.vy = this.JUMP_VY;
      this.grounded = false;
      this._buffer = 0;
      this._coyote = 0;
      this.jumpEmitted = true;          // Game plays jump sfx
    }

    // gravity (lower gravity while rising and holding jump → floatier control)
    let g = this.GRAVITY;
    if (this.vy > 0 && input.jumpHeld) g *= 0.78;
    if (this.vy < 0) g *= 1.18;          // snappier fall
    this.vy -= g * dt;
    this.vy = Math.max(this.vy, -this.MAX_FALL);

    // ---- integrate + resolve X ----
    const wasGrounded = this.grounded;
    this.x += this.vx * dt;
    this._resolveX(solids);
    if (boxes) this._pushBoxes(boxes, solids);

    // ---- integrate + resolve Y ----
    const prevY = this.y;
    this.y += this.vy * dt;
    this.grounded = false;
    this.standingOn = null;
    this._resolveY(solids, prevY);
    if (boxes) this._resolveY(boxes, prevY);

    if (!wasGrounded && this.grounded && this.vy <= 0) this.landEmitted = -this.lastFallVy || 0;
    this.lastFallVy = this.vy;

    this._animate(dt, dir);
    this._sync();
  }

  _resolveX(solids) {
    for (const s of solids) {
      const px = this.x - this.hw, py = this.y - this.hh;
      if (!overlap(px, py, this.w, this.h, s.x, s.y, s.w, s.h)) continue;
      const solidCx = s.x + s.w / 2;
      if (this.vx > 0 || (this.vx === 0 && this.x < solidCx)) this.x = s.x - this.hw;
      else this.x = s.x + s.w + this.hw;
      this.vx = 0;
    }
  }

  _resolveY(solids, prevY) {
    for (const s of solids) {
      const px = this.x - this.hw, py = this.y - this.hh;
      if (!overlap(px, py, this.w, this.h, s.x, s.y, s.w, s.h)) continue;
      const top = s.y + s.h;
      const prevFeet = prevY - this.hh;
      const prevHead = prevY + this.hh;
      if (this.vy <= 0 && prevFeet >= top - 0.35) {
        // land on top
        this.y = top + this.hh;
        this.vy = 0;
        this.grounded = true;
        this.standingOn = s;
      } else if (this.vy > 0 && prevHead <= s.y + 0.35) {
        // bonk head
        this.y = s.y - this.hh;
        this.vy = 0;
      }
    }
  }

  // Push crates horizontally; if a crate is blocked, the player is blocked too.
  _pushBoxes(boxes, solids) {
    const px = this.x - this.hw, py = this.y - this.hh;
    for (const b of boxes) {
      if (!overlap(px, py, this.w, this.h, b.x, b.y, b.w, b.h)) continue;
      if (this.vx > 0) {
        if (this.grounded) {
          const want = (this.x + this.hw) - b.x;
          this._moveBox(b, want, solids, boxes);
        }
        this.x = b.x - this.hw;
        this.vx = 0;
      } else if (this.vx < 0) {
        if (this.grounded) {
          const want = (this.x - this.hw) - (b.x + b.w);
          this._moveBox(b, want, solids, boxes);
        }
        this.x = b.x + b.w + this.hw;
        this.vx = 0;
      }
    }
  }

  _moveBox(box, delta, solids, boxes) {
    box.x += delta;
    if (delta > 0) {
      for (const s of solids)
        if (overlap(box.x, box.y, box.w, box.h, s.x, s.y, s.w, s.h)) box.x = Math.min(box.x, s.x - box.w);
      for (const o of boxes)
        if (o !== box && overlap(box.x, box.y, box.w, box.h, o.x, o.y, o.w, o.h)) box.x = Math.min(box.x, o.x - box.w);
    } else {
      for (const s of solids)
        if (overlap(box.x, box.y, box.w, box.h, s.x, s.y, s.w, s.h)) box.x = Math.max(box.x, s.x + s.w);
      for (const o of boxes)
        if (o !== box && overlap(box.x, box.y, box.w, box.h, o.x, o.y, o.w, o.h)) box.x = Math.max(box.x, o.x + o.w);
    }
    if (box.mesh) box.mesh.position.x = box.x + box.w / 2;
  }

  _animate(dt, dir) {
    const speed = Math.abs(this.vx) / this.MOVE;
    this._airBlend = lerp(this._airBlend, this.grounded ? 0 : 1, clamp(dt * 10, 0, 1));

    if (this.grounded && speed > 0.05) {
      this._walk += dt * (6 + speed * 9);
      const sw = speed * 0.7;
      const s = Math.sin(this._walk);
      const s2 = Math.sin(this._walk + Math.PI);
      this._legF.pivot.rotation.z = s * sw;
      this._legB.pivot.rotation.z = s2 * sw;
      this._armF.pivot.rotation.z = s2 * sw * 0.8;
      this._armB.pivot.rotation.z = s * sw * 0.8;
      this._torso.position.y = 0.2 + Math.abs(Math.sin(this._walk)) * 0.02;
      // footstep on each stride extreme
      const phase = ((this._walk % Math.PI) + Math.PI) % Math.PI;
      if (phase < 0.35 && !this.stepEmitted) this.stepEmitted = true;
      if (phase > 0.5) this.stepEmitted = false;
    } else {
      // idle / air pose blending
      const air = this._airBlend;
      const idleLegF = lerp(0.05 * Math.sin(this._walk * 0.5), 0.45, air);
      const idleLegB = lerp(-0.05 * Math.sin(this._walk * 0.5), -0.55, air);
      this._legF.pivot.rotation.z = lerp(this._legF.pivot.rotation.z, idleLegF, 0.2);
      this._legB.pivot.rotation.z = lerp(this._legB.pivot.rotation.z, idleLegB, 0.2);
      this._armF.pivot.rotation.z = lerp(this._armF.pivot.rotation.z, lerp(0, -0.5, air), 0.2);
      this._armB.pivot.rotation.z = lerp(this._armB.pivot.rotation.z, lerp(0, 0.5, air), 0.2);
      this._torso.position.y = lerp(this._torso.position.y, 0.2, 0.2);
      if (!this.grounded) this.stepEmitted = false;
    }

    // lean slightly into movement
    this.mesh.rotation.z = lerp(this.mesh.rotation.z, -this.vx * 0.02, 0.15);
    // eye glow flicker
    this._eyeGlow.material.opacity = 0.55 + 0.2 * Math.sin(performance.now() * 0.004);

    this.mesh.scale.x = this.facing;
  }

  _deathAnim(dt) {
    this.deathT += dt;
    // crumple to the ground
    const t = clamp(this.deathT * 2.4, 0, 1);
    this.mesh.scale.y = lerp(1, 0.35, t);
    this.mesh.scale.x = this.facing * lerp(1, 1.25, t);
    this.mesh.rotation.z = lerp(this.mesh.rotation.z, this.facing * -0.5, 0.1);
    this._eyeGlow.material.opacity = lerp(0.6, 0, t);
    this._sync();
  }

  _sync() {
    this.mesh.position.set(this.x, this.y, 0);
  }
}
