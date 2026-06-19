// Post-processing stack: render the scene, then a single custom pass that adds
// a vignette, animated film grain, a faint scanline flicker and a slight
// desaturation — the hallmarks of LIMBO's grimy monochrome film look.

import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const GrainVignetteShader = {
  uniforms: {
    tDiffuse: { value: null },
    time: { value: 0 },
    resolution: { value: [1, 1] },
    grainAmount: { value: 0.075 },
    vignetteDark: { value: 0.22 },
    desaturate: { value: 0.18 },
    fade: { value: 1.0 }, // 1 = full image, 0 = black (used for death/respawn fades)
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float time;
    uniform vec2 resolution;
    uniform float grainAmount;
    uniform float vignetteDark;
    uniform float desaturate;
    uniform float fade;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    void main() {
      vec4 color = texture2D(tDiffuse, vUv);

      // Vignette — darken toward the corners
      vec2 d = vUv - 0.5;
      float vig = smoothstep(0.92, 0.32, length(d * vec2(1.0, 1.12)));
      color.rgb *= mix(vignetteDark, 1.0, vig);

      // Slight desaturation for that ashen palette
      float l = dot(color.rgb, vec3(0.299, 0.587, 0.114));
      color.rgb = mix(color.rgb, vec3(l), desaturate);

      // Animated film grain
      float g = hash(vUv * resolution + fract(time) * 1000.0);
      color.rgb += (g - 0.5) * grainAmount;

      // Very subtle horizontal flicker / scanline
      float flick = 0.985 + 0.015 * sin(time * 8.0 + vUv.y * resolution.y * 0.5);
      color.rgb *= flick;

      // Gentle filmic lift in the blacks so silhouettes never crush to pure void
      color.rgb = max(color.rgb, vec3(0.01));

      color.rgb *= fade;
      gl_FragColor = vec4(color.rgb, 1.0);
    }
  `,
};

export function createComposer(renderer, scene, camera) {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));

  const fxPass = new ShaderPass(GrainVignetteShader);
  composer.addPass(fxPass);

  // Convert the linear working buffer back to sRGB for display (the composer
  // automatically routes the last pass to the screen).
  composer.addPass(new OutputPass());

  fxPass.uniforms.resolution.value = [renderer.domElement.width, renderer.domElement.height];

  return { composer, fxPass };
}
