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

export const outlineEdgeFragmentShader = /* glsl */ `
uniform sampler2D tNormal;
uniform sampler2D tDepth;
uniform sampler2D tGlassMask;
uniform vec2 uResolution;
uniform mat4 uProjectionInverse;
varying vec2 vUv;

vec3 viewNormal(vec2 uv) {
  return normalize(texture2D(tNormal, uv).xyz * 2.0 - 1.0);
}

vec3 viewPos(vec2 uv, float depth) {
  vec4 view = uProjectionInverse * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  return view.xyz / view.w;
}

// 相邻像素的视线与中心像素平面的交点误差；同一斜面上的邻点误差约为 0。
float planeEdge(vec2 uvC, vec2 uvN, vec3 Nc) {
  float dc = texture2D(tDepth, uvC).x;
  float dn = texture2D(tDepth, uvN).x;
  if (dc >= 0.99999) return 0.0;
  if (dn >= 0.99999) return 1.0;
  vec3 Pc = viewPos(uvC, dc);
  vec3 Pn = viewPos(uvN, dn);
  float denom = dot(Nc, Pn);
  if (abs(denom) < 1e-4) return 0.0;
  vec3 pred = Pn * (dot(Nc, Pc) / denom);
  float diff = length(Pn - pred);
  float eps = 0.010 * abs(Pc.z) + 0.004;
  return smoothstep(eps, 2.0 * eps, diff);
}

// 只在两侧都有几何时画法线折痕，背景轮廓由 planeEdge 负责。
float creaseEdge(vec2 uv, vec3 Nc) {
  if (texture2D(tDepth, uv).x >= 0.99999) return 0.0;
  float normalDelta = 1.0 - dot(Nc, viewNormal(uv));
  return smoothstep(0.30, 0.60, normalDelta);
}

float edgeAt(vec2 uv, vec3 Nc, float glass) {
  float crease = creaseEdge(uv, Nc);
  // 玻璃内部抑制深度伪边，但保留真实几何折痕（如玻璃柜门的连续中缝）。
  if (glass > 0.5) return crease;
  return max(planeEdge(vUv, uv, Nc), crease);
}

void main() {
  float centerDepth = texture2D(tDepth, vUv).x;
  if (centerDepth >= 0.99999) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float glass = texture2D(tGlassMask, vUv).r;
  vec2 texel = 1.0 / uResolution;
  vec3 centerNormal = viewNormal(vUv);
  float edge = 0.0;
  edge = max(edge, edgeAt(vUv + vec2(texel.x, 0.0), centerNormal, glass));
  edge = max(edge, edgeAt(vUv - vec2(texel.x, 0.0), centerNormal, glass));
  edge = max(edge, edgeAt(vUv + vec2(0.0, texel.y), centerNormal, glass));
  edge = max(edge, edgeAt(vUv - vec2(0.0, texel.y), centerNormal, glass));
  edge = max(edge, 0.7 * edgeAt(vUv + texel, centerNormal, glass));
  edge = max(edge, 0.7 * edgeAt(vUv + vec2(-texel.x, texel.y), centerNormal, glass));
  edge = max(edge, 0.7 * edgeAt(vUv + vec2(texel.x, -texel.y), centerNormal, glass));
  edge = max(edge, 0.7 * edgeAt(vUv - texel, centerNormal, glass));
  gl_FragColor = vec4(edge, 0.0, 0.0, 1.0);
}
`;

export const outlineFragmentShader = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tEdge;
uniform vec2 uResolution;
uniform vec3 uColor;
uniform float uOpacity;
uniform float uBlackFloor;
varying vec2 vUv;

void main() {
  vec4 diffuse = texture2D(tDiffuse, vUv);
  diffuse.rgb = max(diffuse.rgb, vec3(uBlackFloor));
  vec2 texel = 1.0 / uResolution;
  float centerEdge = texture2D(tEdge, vUv).r;
  float neighborEdge = 0.0;
  neighborEdge = max(neighborEdge, texture2D(tEdge, vUv + vec2(texel.x, 0.0)).r);
  neighborEdge = max(neighborEdge, texture2D(tEdge, vUv - vec2(texel.x, 0.0)).r);
  neighborEdge = max(neighborEdge, texture2D(tEdge, vUv + vec2(0.0, texel.y)).r);
  neighborEdge = max(neighborEdge, texture2D(tEdge, vUv - vec2(0.0, texel.y)).r);
  neighborEdge = max(neighborEdge, texture2D(tEdge, vUv + texel).r);
  neighborEdge = max(neighborEdge, texture2D(tEdge, vUv + vec2(-texel.x, texel.y)).r);
  neighborEdge = max(neighborEdge, texture2D(tEdge, vUv + vec2(texel.x, -texel.y)).r);
  neighborEdge = max(neighborEdge, texture2D(tEdge, vUv - texel).r);
  float edge = max(centerEdge, 0.50 * neighborEdge);
  float alpha = smoothstep(0.35, 0.75, edge) * uOpacity;
  gl_FragColor = vec4(mix(diffuse.rgb, uColor, alpha), diffuse.a);
}
`;
