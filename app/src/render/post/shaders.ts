export const fullscreenVertexShader = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const applyAoFragmentShader = /* glsl */ `
uniform sampler2D tContactAo;
uniform sampler2D tBroadAo;
uniform sampler2D tOriginal;
uniform sampler2D tGlassMask;
uniform sampler2D tNormal;
uniform float uContactIntensity;
uniform float uBroadIntensity;
varying vec2 vUv;

void main() {
  vec3 original = texture2D(tOriginal, vUv).rgb;
  float glass = texture2D(tGlassMask, vUv).r;
  float contact = mix(texture2D(tContactAo, vUv).r, 1.0, glass);
  float broad = mix(texture2D(tBroadAo, vUv).r, 1.0, glass);
  vec3 normal = normalize(texture2D(tNormal, vUv).xyz * 2.0 - 1.0);
  float floorMask = smoothstep(0.35, 0.7, normal.y);
  float contactAttenuation = 1.0 - uContactIntensity * (1.0 - contact);
  float broadAttenuation = max(0.88, 1.0 - uBroadIntensity * (1.0 - broad) * floorMask);
  float attenuation = clamp(contactAttenuation * broadAttenuation, 0.55, 1.0);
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
uniform float uBlackFloor;
varying vec2 vUv;

vec3 viewNormal(vec2 uv) {
  return normalize(texture2D(tNormal, uv).xyz * 2.0 - 1.0);
}

float silhouetteEdge(vec2 uv, float centerDepth) {
  float neighborDepth = texture2D(tDepth, uv).x;
  if (centerDepth >= 0.99999 || neighborDepth < 0.99999) return 0.0;
  float farDepth = texture2D(tDepth, vUv + (uv - vUv) * 2.0).x;
  return farDepth >= 0.99999 ? 1.0 : 0.0;
}

float rawEdge(vec2 uv, float centerDepth, vec3 centerNormal) {
  float normalDelta = 1.0 - dot(centerNormal, viewNormal(uv));
  float normalEdge = smoothstep(0.35, 0.75, normalDelta);
  return max(silhouetteEdge(uv, centerDepth), normalEdge);
}

void main() {
  vec4 diffuse = texture2D(tDiffuse, vUv);
  diffuse.rgb = max(diffuse.rgb, vec3(uBlackFloor));
  float centerDepth = texture2D(tDepth, vUv).x;
  float glass = texture2D(tGlassMask, vUv).r;
  if (centerDepth >= 0.99999 || glass > 0.5) {
    gl_FragColor = diffuse;
    return;
  }

  vec2 texel = 1.0 / uResolution;
  vec3 centerNormal = viewNormal(vUv);
  float centerEdge = rawEdge(vUv, centerDepth, centerNormal);
  float neighborEdge = 0.0;
  neighborEdge = max(neighborEdge, rawEdge(vUv + vec2(texel.x, 0.0), centerDepth, centerNormal));
  neighborEdge = max(neighborEdge, rawEdge(vUv - vec2(texel.x, 0.0), centerDepth, centerNormal));
  neighborEdge = max(neighborEdge, rawEdge(vUv + vec2(0.0, texel.y), centerDepth, centerNormal));
  neighborEdge = max(neighborEdge, rawEdge(vUv - vec2(0.0, texel.y), centerDepth, centerNormal));
  neighborEdge = max(neighborEdge, rawEdge(vUv + texel, centerDepth, centerNormal));
  neighborEdge = max(neighborEdge, rawEdge(vUv + vec2(-texel.x, texel.y), centerDepth, centerNormal));
  neighborEdge = max(neighborEdge, rawEdge(vUv + vec2(texel.x, -texel.y), centerDepth, centerNormal));
  neighborEdge = max(neighborEdge, rawEdge(vUv - texel, centerDepth, centerNormal));
  float edge = max(centerEdge, neighborEdge * 0.55);
  vec3 centerSurfaceColor = texture2D(tDiffuse, vUv).rgb;
  for (int i = 2; i <= 32; i += 2) {
    vec2 uv = vUv + vec2(0.0, texel.y * float(i));
    float sampleDepth = texture2D(tDepth, uv).x;
    vec3 sampleColor = texture2D(tDiffuse, uv).rgb;
    if (sampleDepth < 0.99999 && distance(sampleColor, centerSurfaceColor) < 0.08) {
      edge = max(edge, rawEdge(uv, sampleDepth, viewNormal(uv)));
    }
  }
  float alpha = smoothstep(0.06, 0.68, edge) * uOpacity;
  gl_FragColor = vec4(mix(diffuse.rgb, uColor, alpha), diffuse.a);
}
`;
