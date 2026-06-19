import * as THREE from 'three';

// Seeded RNG so the forest layout is stable between runs.
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Environment {
  constructor(scene, worldWidth = 240) {
    this.scene = scene;
    this.worldWidth = worldWidth;
    this.rand = mulberry32(1337);
    this.time = 0;
    this.grasses = [];

    this._buildSky();
    this._buildFog();
    this._buildTreeLayers();
    this._buildForeground();
    this._buildParticles();
  }

  _buildSky() {
    const c = document.createElement('canvas');
    c.width = 4; c.height = 512;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0.0, '#c4c7cb');
    grad.addColorStop(0.34, '#a3a7ac');
    grad.addColorStop(0.62, '#83868b');
    grad.addColorStop(1.0, '#54575b');
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 512);
    // a soft brighter "clearing" glow toward the horizon
    const glow = g.createRadialGradient(2, 300, 10, 2, 300, 360);
    glow.addColorStop(0, 'rgba(230,232,235,0.5)');
    glow.addColorStop(1, 'rgba(230,232,235,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, 4, 512);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    this.scene.background = tex;
  }

  _buildFog() {
    this.scene.fog = new THREE.Fog(0x9498a0, 26, 104);
  }

  // A stylized tree built from simple silhouette shapes.
  _makeTree(height, material) {
    const tree = new THREE.Group();
    const trunkH = height * 0.62;
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(height * 0.025, height * 0.06, trunkH, 5),
      material
    );
    trunk.position.y = trunkH / 2;
    tree.add(trunk);

    // canopy blobs
    const blobs = 3 + Math.floor(this.rand() * 3);
    for (let i = 0; i < blobs; i++) {
      const r = height * (0.16 + this.rand() * 0.16);
      const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), material);
      blob.position.set(
        (this.rand() - 0.5) * height * 0.5,
        trunkH + height * (0.05 + this.rand() * 0.35),
        (this.rand() - 0.5) * height * 0.2
      );
      blob.scale.y = 0.8;
      tree.add(blob);
    }

    // a couple of bare branches
    for (let i = 0; i < 2; i++) {
      const bl = height * (0.2 + this.rand() * 0.2);
      const branch = new THREE.Mesh(
        new THREE.CylinderGeometry(height * 0.012, height * 0.02, bl, 4),
        material
      );
      branch.position.y = trunkH * (0.5 + this.rand() * 0.4);
      branch.position.x = (this.rand() - 0.5) * 0.2;
      branch.rotation.z = (this.rand() - 0.5) * 1.4;
      tree.add(branch);
    }
    return tree;
  }

  _buildTreeLayers() {
    // depth, color, spacing, height range
    const layers = [
      { z: -10, color: 0x0a0b0d, spacing: 7, h: [5, 9], count: 60 },
      { z: -22, color: 0x1a1c20, spacing: 9, h: [7, 13], count: 48 },
      { z: -40, color: 0x303338, spacing: 13, h: [10, 18], count: 34 },
      { z: -64, color: 0x484c52, spacing: 18, h: [14, 24], count: 24 },
    ];

    for (const layer of layers) {
      const mat = new THREE.MeshBasicMaterial({ color: layer.color, fog: true });
      const group = new THREE.Group();
      const startX = -30;
      for (let i = 0; i < layer.count; i++) {
        const h = layer.h[0] + this.rand() * (layer.h[1] - layer.h[0]);
        const tree = this._makeTree(h, mat);
        tree.position.x = startX + i * layer.spacing + (this.rand() - 0.5) * layer.spacing * 0.7;
        tree.position.y = -3.4 - this.rand() * 1.5;
        tree.position.z = layer.z + (this.rand() - 0.5) * 4;
        const s = 0.85 + this.rand() * 0.4;
        tree.scale.set(s, s, s);
        group.add(tree);
      }
      // a long ground silhouette behind each layer to root the trees
      const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(this.worldWidth + 120, 14),
        mat
      );
      ground.position.set(60, -10.5, layer.z + 2);
      group.add(ground);
      this.scene.add(group);
    }
  }

  _buildForeground() {
    // Dark out-of-focus grass tufts close to the camera that frame the shot.
    const mat = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false, transparent: true, opacity: 0.96 });
    const group = new THREE.Group();
    for (let i = 0; i < 70; i++) {
      const tuft = new THREE.Group();
      const blades = 4 + Math.floor(this.rand() * 4);
      for (let b = 0; b < blades; b++) {
        const hgt = 1.4 + this.rand() * 2.6;
        const blade = new THREE.Mesh(new THREE.ConeGeometry(0.08, hgt, 3), mat);
        blade.position.x = (this.rand() - 0.5) * 1.2;
        blade.position.y = hgt / 2;
        blade.rotation.z = (this.rand() - 0.5) * 0.5;
        tuft.add(blade);
      }
      tuft.position.set(-20 + i * 4 + (this.rand() - 0.5) * 3, -4.2, 6 + this.rand() * 1.5);
      tuft.userData.phase = this.rand() * Math.PI * 2;
      tuft.userData.baseRot = 0;
      this.grasses.push(tuft);
      group.add(tuft);
    }
    this.foreground = group;
    this.scene.add(group);
  }

  _buildParticles() {
    const COUNT = 420;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(COUNT * 3);
    this._pVel = new Float32Array(COUNT * 2);
    for (let i = 0; i < COUNT; i++) {
      positions[i * 3 + 0] = -20 + this.rand() * (this.worldWidth + 40);
      positions[i * 3 + 1] = -4 + this.rand() * 16;
      positions[i * 3 + 2] = -6 + this.rand() * 12;
      this._pVel[i * 2 + 0] = (this.rand() - 0.5) * 0.25;
      this._pVel[i * 2 + 1] = 0.05 + this.rand() * 0.18;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xdfe3e8,
      size: 0.07,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: true,
    });
    this.particles = new THREE.Points(geo, mat);
    this.scene.add(this.particles);
  }

  update(dt, cameraX) {
    this.time += dt;

    // drifting motes
    const pos = this.particles.geometry.attributes.position.array;
    for (let i = 0; i < pos.length / 3; i++) {
      pos[i * 3 + 0] += this._pVel[i * 2 + 0] * dt + Math.sin(this.time * 0.5 + i) * 0.002;
      pos[i * 3 + 1] += this._pVel[i * 2 + 1] * dt;
      if (pos[i * 3 + 1] > 14) pos[i * 3 + 1] = -4;            // wrap vertically
      const dx = pos[i * 3 + 0] - cameraX;
      if (dx > 28) pos[i * 3 + 0] -= 56;                        // keep near camera
      if (dx < -28) pos[i * 3 + 0] += 56;
    }
    this.particles.geometry.attributes.position.needsUpdate = true;

    // grass sway
    for (const g of this.grasses) {
      g.rotation.z = Math.sin(this.time * 1.3 + g.userData.phase) * 0.08;
    }
  }
}
