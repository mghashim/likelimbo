// Keyboard + touch input. Exposes simple held-state booleans and a jump
// "rising edge" the player consumes for jump-buffering.

export class Input {
  constructor(domElement = window) {
    this.left = false;
    this.right = false;
    this.jumpHeld = false;
    this._jumpEdge = false;      // set true on the frame jump is first pressed
    this.restart = false;
    this.anyPressed = false;     // used to dismiss the title screen
    this._onAny = null;

    this._keydown = (e) => this._set(e, true);
    this._keyup = (e) => this._set(e, false);

    window.addEventListener('keydown', this._keydown);
    window.addEventListener('keyup', this._keyup);

    this._bindTouch();
  }

  onFirstInput(cb) { this._onAny = cb; }

  _set(e, down) {
    let handled = true;
    switch (e.code) {
      case 'ArrowLeft':
      case 'KeyA':
        this.left = down; break;
      case 'ArrowRight':
      case 'KeyD':
        this.right = down; break;
      case 'ArrowUp':
      case 'KeyW':
      case 'Space':
        if (down && !this.jumpHeld) this._jumpEdge = true;
        this.jumpHeld = down;
        break;
      case 'KeyR':
        this.restart = down; break;
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      if (down) this._fireAny();
    }
  }

  _fireAny() {
    this.anyPressed = true;
    if (this._onAny) { const cb = this._onAny; this._onAny = null; cb(); }
  }

  // Touch controls: left half = move (tap left/right), right half = jump.
  _bindTouch() {
    const zone = (cond) => {
      this.left = false; this.right = false;
      if (cond === 'left') this.left = true;
      else if (cond === 'right') this.right = true;
    };
    const handle = (e, down) => {
      let jumping = false, moveCond = null;
      for (const t of e.touches) {
        const x = t.clientX / window.innerWidth;
        if (x > 0.62) jumping = true;
        else if (x < 0.31) moveCond = 'left';
        else moveCond = 'right';
      }
      if (down && !this.jumpHeld && jumping) this._jumpEdge = true;
      this.jumpHeld = jumping;
      this.left = moveCond === 'left';
      this.right = moveCond === 'right';
      if (e.touches.length) { e.preventDefault(); this._fireAny(); }
    };
    window.addEventListener('touchstart', (e) => handle(e, true), { passive: false });
    window.addEventListener('touchmove', (e) => handle(e, true), { passive: false });
    window.addEventListener('touchend', (e) => {
      if (e.touches.length === 0) { this.left = this.right = this.jumpHeld = false; }
    }, { passive: false });
  }

  // Returns true once per physical jump press.
  consumeJump() {
    if (this._jumpEdge) { this._jumpEdge = false; return true; }
    return false;
  }

  dispose() {
    window.removeEventListener('keydown', this._keydown);
    window.removeEventListener('keyup', this._keyup);
  }
}
