export const fullscreenVertexShader = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const applyAoFragmentShader = /* glsl */ `
uniform sampler2D tAo;
uniform sampler2D tOriginal;
uniform sampler2D tGlassMask;
uniform float uIntensity;
varying vec2 vUv;

void main() {
  vec3 original = texture2D(tOriginal, vUv).rgb;
  float ao = texture2D(tAo, vUv).r;
  float glass = texture2D(tGlassMask, vUv).r;
  ao = mix(ao, 1.0, glass);
  float attenuation = clamp(mix(1.0, ao, uIntensity), 0.0, 1.0);
  gl_FragColor = vec4(original * attenuation, 1.0);
}
`;

export const outlineFragmentShader = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tNormal;
uniform sampler2D tDepth;
uniform sampler2D tGlassMask;
uniform vec2 uResolution;
uniform float uNear;
uniform float uFar;
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vUv;

float viewZ(float depth) {
  return uNear * uFar / (uFar - depth * (uFar - uNear));
}

vec3 viewNormal(vec2 uv) {
  return normalize(texture2D(tNormal, uv).xyz * 2.0 - 1.0);
}

float depthEdge(vec2 uv, float centerDepth) {
  float neighborDepth = texture2D(tDepth, uv).x;
  if (centerDepth >= 0.99999 || neighborDepth >= 0.99999) return 0.0;
  float centerZ = viewZ(centerDepth);
  float neighborZ = viewZ(neighborDepth);
  float relative = abs(centerZ - neighborZ) / max(centerZ, 0.05);
  return smoothstep(0.012, 0.035, relative);
}

void main() {
  vec4 diffuse = texture2D(tDiffuse, vUv);
  float centerDepth = texture2D(tDepth, vUv).x;
  float glass = texture2D(tGlassMask, vUv).r;
  if (centerDepth >= 0.99999 || glass > 0.5) {
    gl_FragColor = diffuse;
    return;
  }

  vec2 texel = 1.0 / uResolution;
  vec3 centerNormal = viewNormal(vUv);
  float edge = 0.0;
  edge = max(edge, depthEdge(vUv + vec2(texel.x, 0.0), centerDepth));
  edge = max(edge, depthEdge(vUv - vec2(texel.x, 0.0), centerDepth));
  edge = max(edge, depthEdge(vUv + vec2(0.0, texel.y), centerDepth));
  edge = max(edge, depthEdge(vUv - vec2(0.0, texel.y), centerDepth));

  vec2 diagonal = texel * 0.70710678;
  edge = max(edge, depthEdge(vUv + vec2(diagonal.x, diagonal.y), centerDepth));
  edge = max(edge, depthEdge(vUv + vec2(-diagonal.x, diagonal.y), centerDepth));
  edge = max(edge, depthEdge(vUv + vec2(diagonal.x, -diagonal.y), centerDepth));
  edge = max(edge, depthEdge(vUv - diagonal, centerDepth));

  float normalEdge = 0.0;
  normalEdge = max(normalEdge, 1.0 - dot(centerNormal, viewNormal(vUv + vec2(texel.x, 0.0))));
  normalEdge = max(normalEdge, 1.0 - dot(centerNormal, viewNormal(vUv - vec2(texel.x, 0.0))));
  normalEdge = max(normalEdge, 1.0 - dot(centerNormal, viewNormal(vUv + vec2(0.0, texel.y))));
  normalEdge = max(normalEdge, 1.0 - dot(centerNormal, viewNormal(vUv - vec2(0.0, texel.y))));
  normalEdge = max(normalEdge, 1.0 - dot(centerNormal, viewNormal(vUv + vec2(diagonal.x, diagonal.y))));
  normalEdge = max(normalEdge, 1.0 - dot(centerNormal, viewNormal(vUv + vec2(-diagonal.x, diagonal.y))));
  normalEdge = max(normalEdge, 1.0 - dot(centerNormal, viewNormal(vUv + vec2(diagonal.x, -diagonal.y))));
  normalEdge = max(normalEdge, 1.0 - dot(centerNormal, viewNormal(vUv - diagonal)));
  edge = max(edge, smoothstep(0.18, 0.55, normalEdge));

  gl_FragColor = vec4(mix(diffuse.rgb, uColor, edge * uOpacity), diffuse.a);
}
`;
