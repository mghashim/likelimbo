import * as THREE from 'three';

// All collision shapes are axis-aligned boxes described by their bottom-left
// corner {x, y} and size {w, h}. Meshes are centered, so we convert on build.
//
// The level is authored left-to-right with a gentle difficulty ramp:
//   jump a gap → clear spikes → push a crate to climb → dodge a blade →
//   ride a moving platform over water → final spike gap → walk into the light.

const SOLID_DEPTH = 3.4;          // z-thickness of platforms
const BLACK = 0x000000;

export class Level {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.solids = [];       // static collision boxes {x,y,w,h}
    this.hazards = [];       // {type:'spike'|'water', x,y,w,h}
    this.movers = [];        // moving platforms (dynamic solids)
    this.boxes = [];         // pushable crates (dynamic solids)
    this.pendulums = [];     // swinging blade hazards
    this.checkpoints = [];   // {x, y} feet positions
    this.decorMats = [];

    this.spawn = { x: -8, y: 0 };
    this.minX = -16;
    this.maxX = 150;
    this.killY = -10;        // fall below this = death

    this._matBlack = new THREE.MeshBasicMaterial({ color: BLACK, fog: true });
    this._time = 0;

    this._build();
  }

  // ---------- authoring helpers ----------
  _solid(x, y, w, h, { decorate = true } = {}) {
    this.solids.push({ x, y, w, h });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, SOLID_DEPTH), this._matBlack);
    mesh.position.set(x + w / 2, y + h / 2, 0);
    this.group.add(mesh);
    if (decorate && h > 1) this._grassTop(x, x + w, y + h);
    return mesh;
  }

  _grassTop(x0, x1, top) {
    // little black grass blades sprouting from the silhouette edge
    const mat = new THREE.MeshBasicMaterial({ color: BLACK, fog: true });
    const n = Math.floor((x1 - x0) * 1.4);
    for (let i = 0; i < n; i++) {
      const h = 0.18 + Math.random() * 0.5;
      const blade = new THREE.Mesh(new THREE.ConeGeometry(0.05, h, 3), mat);
      blade.position.set(x0 + Math.random() * (x1 - x0), top + h / 2 - 0.02, (Math.random() - 0.5) * SOLID_DEPTH * 0.6);
      blade.rotation.z = (Math.random() - 0.5) * 0.4;
      this.group.add(blade);
    }
  }

  _spikes(x, y, w) {
    // visual row of blades; the lethal box is inset and shorter than the spikes
    // so clipping the very tip or outer edge isn't a cheap death
    const h = 0.95;
    this.hazards.push({ type: 'spike', x: x + 0.18, y, w: Math.max(0.2, w - 0.36), h: h * 0.6 });
    const mat = new THREE.MeshBasicMaterial({ color: 0x070708, fog: true });
    const count = Math.max(2, Math.round(w / 0.55));
    const step = w / count;
    for (let i = 0; i < count; i++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(step * 0.5, h, 4), mat);
      spike.position.set(x + step * (i + 0.5), y + h / 2, 0);
      this.group.add(spike);
    }
  }

  _water(x, y, w, depth = 6) {
    this.hazards.push({ type: 'water', x, y: y - depth, w, h: depth });
    // dark water surface
    const surfMat = new THREE.MeshBasicMaterial({ color: 0x0c1316, transparent: true, opacity: 0.9, fog: true });
    const surf = new THREE.Mesh(new THREE.PlaneGeometry(w, depth), surfMat);
    surf.position.set(x + w / 2, y - depth / 2, 0.2);
    this.group.add(surf);
    // a faint moving sheen on the surface
    const sheenMat = new THREE.MeshBasicMaterial({ color: 0x9fb0b6, transparent: true, opacity: 0.12, fog: false, blending: THREE.AdditiveBlending, depthWrite: false });
    const sheen = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.18), sheenMat);
    sheen.position.set(x + w / 2, y - 0.05, 0.3);
    sheen.userData.baseY = y - 0.05;
    this.group.add(sheen);
    this._sheen = this._sheen || [];
    this._sheen.push(sheen);
    // pit walls (so it reads as a chasm)
    this._matBlackWall(x - 0.2, y - depth, 0.2, depth);
    this._matBlackWall(x + w, y - depth, 0.2, depth);
  }

  _matBlackWall(x, y, w, h) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, SOLID_DEPTH), this._matBlack);
    mesh.position.set(x + w / 2, y + h / 2, 0);
    this.group.add(mesh);
  }

  _crate(x, y, size = 1.2) {
    const body = { x, y, w: size, h: size, vx: 0, vy: 0, grounded: false, type: 'box' };
    const grp = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0x0b0a09, fog: true });
    const cube = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mat);
    grp.add(cube);
    // faint plank edges so the crate reads as a separate, movable object
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(size, size, size)),
      new THREE.LineBasicMaterial({ color: 0x2c2722, transparent: true, opacity: 0.7, fog: true })
    );
    grp.add(edges);
    grp.position.set(x + size / 2, y + size / 2, 0);
    this.group.add(grp);
    body.mesh = grp;
    this.boxes.push(body);
    return body;
  }

  _mover(ax, ay, bx, by, w, h, speed, phase = 0) {
    const m = {
      ax, ay, bx, by, w, h, speed, phase,
      x: ax, y: ay, px: ax, py: ay, dx: 0, dy: 0, type: 'mover',
    };
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, SOLID_DEPTH * 0.9), this._matBlack);
    this.group.add(mesh);
    m.mesh = mesh;
    // a thin support line so it reads as a rising/sliding platform
    this.movers.push(m);
    return m;
  }

  _pendulum(px, py, length, halfAngle, speed, phase = 0) {
    const p = { px, py, length, halfAngle, speed, phase, r: 0.95, bx: px, by: py - length };
    const grp = new THREE.Group();
    grp.position.set(px, py, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0x050506, fog: true });
    // pivot mount
    const mount = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.4, SOLID_DEPTH), this._matBlack);
    mount.position.set(0, 0.2, 0);
    this.group.add(mount);
    // arm
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, length, 6), mat);
    arm.position.y = -length / 2;
    grp.add(arm);
    // blade / bob — a heavy spiked pendulum
    const bob = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.7, 4), mat);
    blade.rotation.z = Math.PI;     // point downward
    blade.position.y = -0.2;
    bob.add(blade);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.5, 16), mat);
    disc.rotation.x = Math.PI / 2;
    bob.add(disc);
    bob.position.y = -length;
    grp.add(bob);
    this.group.add(grp);
    p.group = grp;
    this.pendulums.push(p);
    return p;
  }

  _goal(x, y) {
    this.goal = { x, y, w: 3, h: 5, reached: false };
    // a doorway of two black monoliths
    this._matBlackWall(x - 1.8, y, 0.6, 6.5);
    this._matBlackWall(x + 1.4, y, 0.6, 6.5);
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.6, SOLID_DEPTH), this._matBlack);
    lintel.position.set(x - 0.1, y + 6.2, 0);
    this.group.add(lintel);

    // the light spilling through — a soft additive glow
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(128, 128, 4, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,255,250,0.95)');
    grad.addColorStop(0.4, 'rgba(235,238,240,0.5)');
    grad.addColorStop(1, 'rgba(235,238,240,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    const glowMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(6, 9), glowMat);
    glow.position.set(x - 0.1, y + 3, -0.5);
    this.group.add(glow);
    this.goalGlow = glow;

    const core = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 5.6), glowMat.clone());
    core.position.set(x - 0.1, y + 3, -0.4);
    this.group.add(core);
    this.goalCore = core;
  }

  // ---------- the actual layout ----------
  _build() {
    // 0) starting ground  x[-16,16] top y=0
    this._solid(-16, -4, 32, 4);
    this.checkpoints.push({ x: this.spawn.x, y: 0 });

    // 1) first jump — a narrow gap over water
    this._water(16, 0, 3.6);                     // x[16,19.6]
    this._solid(19.6, -4, 16, 4);                // x[19.6,35.6] top 0
    this.checkpoints.push({ x: 22, y: 0 });

    // 2) spikes to leap over (ground runs underneath)
    this._spikes(26.5, 0, 3);
    this._solid(35.6, -4, 14, 4);                // x[35.6,49.6] top 0
    this._spikes(40, 0, 3.2);

    // 3) crate puzzle — push a crate to a ledge you cannot otherwise climb
    this._solid(49.6, -4, 22, 4);                // lower ground x[49.6,71.6] top 0
    this.checkpoints.push({ x: 52, y: 0 });
    this._crate(56, 0, 1.3);                      // pushable crate
    // ledge top y=4.2 — above a free jump (~3.7) but reachable from the crate
    this._solid(63, -4, 16.4, 8.2);              // big block, top y=4.2, x[63,79.4]
    this.checkpoints.push({ x: 73, y: 4.2 });    // safe spot before the chasm

    // 4) swinging blade sweeping the ledge at body height
    this._pendulum(70, 11.1, 6.2, 0.62, 1.3, 0);

    // 5) ride a moving platform across a wide water chasm
    this._water(79.4, 0, 18, 7);                 // x[79.4,97.4]
    this._mover(81, -0.4, 94.0, -0.4, 3, 0.6, 0.9, 0); // slides left↔right above the water
    this._solid(97.4, -4, 20, 4);                // landing ground x[97.4,117.4] top 0
    this.checkpoints.push({ x: 100, y: 0 });

    // 6) a second blade low enough to sweep a standing boy, then a spike pit
    this._pendulum(108, 6.8, 5.6, 0.5, 1.55, 1.1);
    this._spikePit(117.4, 3.8);                  // x[117.4,121.2]
    this._solid(121.2, -4, 26, 4);               // final ground x[121.2,147.2] top 0
    this.checkpoints.push({ x: 124, y: 0 });

    // 7) the light
    this._goal(138, 0);
  }

  // a dry chasm with spikes waiting at the bottom
  _spikePit(x, w) {
    const floorY = -2.8;
    this._matBlackWall(x - 0.2, floorY, 0.2, 2.8);
    this._matBlackWall(x + w, floorY, 0.2, 2.8);
    this._solid(x, floorY - 0.8, w, 0.8, { decorate: false });
    this._spikes(x + 0.2, floorY, w - 0.4);
  }

  // ---------- runtime ----------
  update(dt, time) {
    this._time = time;

    for (const m of this.movers) {
      const t = (Math.sin(time * m.speed + m.phase) + 1) / 2;
      m.px = m.x; m.py = m.y;
      m.x = m.ax + (m.bx - m.ax) * t;
      m.y = m.ay + (m.by - m.ay) * t;
      m.dx = m.x - m.px;
      m.dy = m.y - m.py;
      m.mesh.position.set(m.x + m.w / 2, m.y + m.h / 2, 0);
    }

    for (const p of this.pendulums) {
      const a = p.halfAngle * Math.sin(time * p.speed + p.phase);
      p.group.rotation.z = a;
      p.bx = p.px + Math.sin(a) * p.length;
      p.by = p.py - Math.cos(a) * p.length;
    }

    if (this._sheen) {
      for (const s of this._sheen) {
        s.material.opacity = 0.06 + 0.08 * (0.5 + 0.5 * Math.sin(time * 1.7 + s.position.x));
        s.position.y = s.userData.baseY + Math.sin(time * 1.1 + s.position.x) * 0.03;
      }
    }

    if (this.goalGlow) {
      const pulse = 0.85 + 0.15 * Math.sin(time * 1.5);
      this.goalGlow.material.opacity = pulse;
      if (this.goalCore) this.goalCore.material.opacity = 0.7 + 0.3 * Math.sin(time * 2.1 + 1);
    }
  }

  // crates + movers act as solids the player can stand on
  dynamicSolids() {
    const list = [];
    for (const m of this.movers) list.push(m);   // has x,y,w,h + dx,dy
    for (const b of this.boxes) list.push(b);     // has x,y,w,h
    return list;
  }
}
