/*
 * Un gráfico de líneas en 3D que hace de página.
 *
 * Portada (modo mapa): el contenido son puntos marcados en el relieve. Al bajar, la cámara vuela de
 * punto en punto; de cada punto sale una burbuja flotante con su contenido, y al llegar a cada sección
 * el terreno se levanta y escribe su título con las propias líneas.
 * Subpáginas (modo hoja): el contenido es una lámina tendida en el suelo del campo, con la misma cámara.
 *
 * Formas del terreno: relieve (Picos de Europa reales: Terrain Tiles, AWS Open Data; SRTM/GMTED2010,
 * USGS), flujo, escalera, lente, calma, barra (Glassbar), codigo (PocketCode), luz (mod de luces), pantalla.
 * El mapa de alturas va en un PNG: metros = R * 256 + G.
 */
(() => {
  "use strict";

  const lienzo = document.querySelector(".lineas");
  if (!lienzo) return;
  const html = document.documentElement;
  const hoja = document.querySelector(".hoja");
  const portada = document.querySelector(".portada");
  const raiz = lienzo.dataset.alturas;

  const reducir = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const movil = matchMedia("(max-width: 760px)").matches;
  const gl = lienzo.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
  if (!gl) { html.classList.add("sin-webgl"); return; }

  const EXAG = 2.4;
  const FORMAS = ["relieve", "flujo", "escalera", "lente", "calma", "barra", "codigo", "luz", "pantalla"];
  // [curvas de nivel, tono]
  const ESTILO = { relieve: [0, 1], flujo: [0, 0.36], escalera: [0.6, 0.4], lente: [0.7, 0.36], calma: [0, 0.38], barra: [0, 0.42], codigo: [0, 0.44], luz: [0.5, 0.4], pantalla: [0, 0.42] };
  const PROYECTOS = new Set(["barra", "codigo", "luz", "pantalla"]);
  const MAX_BLOQUES = 24, MAX_PARADAS = 14, MAX_TITULOS = 6;
  const N_PERFILES = movil ? 260 : 420;
  const N_MUESTRAS = movil ? 170 : 420;
  const MX = movil ? 150 : 300, MZ = movil ? 200 : 260;

  // ---------- shaders ----------
  const SDCAJA = `
  float sdCaja(vec2 p, vec4 r){
    vec2 c = 0.5 * (r.xy + r.zw), e = 0.5 * (r.zw - r.xy);
    vec2 d = abs(p - c) - e;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  }`;
  const ALTURA = `
  uniform sampler2D uAlt, uTit, uSil;
  uniform float uT, uSubir, uRespira, uEscH, uAnchoHoja;
  uniform vec4 uPR[${MAX_PARADAS}];
  uniform vec4 uPP[${MAX_PARADAS}];
  uniform highp int uNP;
  uniform vec4 uTR[${MAX_TITULOS}];
  uniform float uTA[${MAX_TITULOS}];
  uniform highp int uNT;
  uniform vec3 uCursor;
  float azar(float n){ return fract(sin(n * 127.1) * 43758.5453); }
  float caja(vec2 q, vec2 c, vec2 m, float s){ vec2 d = abs(q - c) - m; return 1.0 - smoothstep(0.0, s, max(d.x, d.y)); }
  ${SDCAJA}
  // los títulos son letras de tinta tumbadas en el suelo: las líneas que las cruzarían se apartan
  // por arriba o por abajo y siguen la silueta de la palabra, con un margen, sin llegar a tocarla
  vec2 rodearTitulos(vec2 P){
    for (int i = 0; i < ${MAX_TITULOS}; i++) {
      if (i >= uNT) break;
      vec4 r = uTR[i];
      float H = r.w - r.y, L = H * 0.75, m = H * 0.1;
      if (P.x <= r.x || P.x >= r.z || P.y <= r.y - L || P.y >= r.w + L) continue;
      float ux = (P.x - r.x) / (r.z - r.x);
      float ta = smoothstep(ux * 0.45, ux * 0.45 + 0.55, clamp((uTA[i] - 0.28) / 0.72, 0.0, 1.0));
      if (ta <= 0.001) continue;
      // silueta de la palabra en esta columna (calculada al pintar los títulos): arriba, abajo y presencia
      vec4 sil = texture(uSil, vec2(ux, (float(i) + 0.5) / ${MAX_TITULOS}.0));
      if (sil.b <= 0.001) continue;
      const float MEDIO = 0.5435;
      float zm = r.y + MEDIO * H, A = r.y - L, B = r.w + L;
      float zt = mix(zm, r.y + sil.r * H - m * sil.b, ta), zb = mix(zm, r.y + sil.g * H + m * sil.b, ta);
      P.y = P.y < zm ? A + (P.y - A) * (zt - A) / (zm - A) : B - (B - P.y) * (B - zb) / (B - zm);
    }
    return P;
  }
  // uv: dentro del rectángulo de la zona; q: en anchos de hoja (x de 0 a 1 a lo ancho)
  float forma(int f, vec2 uv, vec2 q, vec2 medio){
    vec2 km = medio * 2.0 * (48.0 / uAnchoHoja);
    if (f == 0) {
      float r = clamp(uSubir * 1.8 - (1.0 - uv.y) * 0.8, 0.0, 1.0);
      r = r * r * (3.0 - 2.0 * r);
      float plano = 0.12 * sin(uv.x * 21.0 + uT * 0.9 + uv.y * 7.0) * sin(uv.y * 9.0 - uT * 0.5);
      return mix(plano, texture(uAlt, clamp(uv, 0.0, 1.0)).r, r);
    }
    if (f == 1) return 0.5 + 0.55 * sin(q.x * 5.5 + uT * 0.35 + 1.6 * sin(q.y * 4.0 + uT * 0.22)) + 0.18 * sin(q.y * 13.0 - uT * 0.5 + q.x * 3.0);
    if (f == 2) { float e = uv.x * 5.0; return 0.15 + (floor(clamp(e, 0.0, 4.99)) + smoothstep(0.62, 0.98, fract(e))) * 0.36 + 0.05 * sin(q.y * 18.0 + uT * 0.6); }
    if (f == 3) {
      vec2 p = (uv - 0.5) * km;
      float d = length(p * vec2(1.0, 1.45));
      return 0.9 * exp(-d * d / 60.0) + 0.22 * sin(d * 1.05 - uT * 1.1) * exp(-d * 0.045);
    }
    if (f == 4) return 0.2 + 0.12 * sin(q.x * 7.0 - uT * 0.6) * sin(q.y * 3.0 + uT * 0.2);
    if (f == 5) {
      float barra = caja(uv, vec2(0.5, 0.16), vec2(0.42, 0.016), 0.012);
      float isla = caja(uv, vec2(0.5, 0.16), vec2(0.05 + 0.025 * sin(uT * 0.9), 0.03), 0.02);
      float w = 0.0;
      for (int i = 0; i < 4; i++) w = max(w, caja(uv, vec2(0.2 + 0.2 * float(i), 0.6), vec2(0.075, 0.13 + 0.02 * sin(uT * 0.7 + float(i))), 0.015));
      return 0.12 + 0.4 * barra + 0.55 * isla + 0.32 * w;
    }
    if (f == 6) {
      float filas = 13.0;
      float y = (uv.y - 0.08) / 0.84 * filas;
      float fila = floor(y);
      float dentro = step(0.0, y) * step(y, filas) * smoothstep(0.12, 0.22, fract(y)) * (1.0 - smoothstep(0.78, 0.88, fract(y)));
      float sangria = 0.06 + floor(azar(fila) * 3.0) * 0.06;
      float largo = (0.12 + azar(fila + 7.3) * 0.6) * clamp(mod(uT * 0.9, filas + 5.0) - fila, 0.0, 1.0);
      float trazo = smoothstep(sangria - 0.01, sangria, uv.x) * (1.0 - smoothstep(sangria + largo, sangria + largo + 0.01, uv.x));
      return 0.1 + 0.45 * trazo * dentro;
    }
    if (f == 7) {
      float l = 0.0;
      for (int i = 0; i < 3; i++) {
        float k = float(i);
        vec2 c = vec2(0.5 + 0.3 * sin(uT * 0.31 + k * 2.1), 0.5 + 0.3 * cos(uT * 0.23 + k * 1.7));
        vec2 d = (uv - c) * km / 7.0;
        l += exp(-dot(d, d));
      }
      return 0.1 + 0.75 * l;
    }
    vec2 a = abs(uv - vec2(0.5, 0.5));
    float m = max(a.x / 0.42, a.y / 0.4);
    float marco = 1.0 - smoothstep(0.0, 0.05, abs(m - 1.0));
    float dentro = 1.0 - smoothstep(0.95, 1.0, m);
    return 0.12 + 0.6 * marco + dentro * 0.07 * sin(uv.y * 70.0 - uT * 2.0);
  }
  // el terreno de cada punto: la mezcla de las zonas que lo cubren, en orden, y encima los títulos
  void campo(vec2 P, out float h, out float rel, out float curv, out float tono){
    vec2 q0 = P / uAnchoHoja;
    h = (0.16 + 0.08 * sin(q0.x * 6.0 - uT * 0.45) * sin(q0.y * 2.6 + uT * 0.3)) * uEscH;
    rel = 0.0; curv = 0.0; tono = 0.36;
    for (int i = 0; i < ${MAX_PARADAS}; i++) {
      if (i >= uNP) break;
      vec4 r = uPR[i], pp = uPP[i];
      float w = 1.0 - smoothstep(-pp.w, pp.w, sdCaja(P, r));
      if (w <= 0.001) continue;
      int f = int(pp.x + 0.5);
      vec2 tam = r.zw - r.xy;
      float hf = forma(f, (P - r.xy) / tam, (P - r.xy) / uAnchoHoja * vec2(1.0, 1.75), tam * 0.5);
      if (f != 0) hf *= uEscH;
      h = mix(h, hf, w); curv = mix(curv, pp.y, w); tono = mix(tono, pp.z, w); rel = mix(rel, f == 0 ? 1.0 : 0.0, w);
    }
    for (int i = 0; i < ${MAX_TITULOS}; i++) {
      if (i >= uNT) break;
      vec4 r = uTR[i];
      vec2 uv = (P - r.xy) / (r.zw - r.xy);
      if (uv.x < 0.0 || uv.x > 1.0 || uv.y < -0.8 || uv.y > 1.8) continue;
      // el suelo bajo el título y alrededor se allana con bordes suaves (sin escalones en el rectángulo)
      float suelo = smoothstep(0.0, 0.07, uv.x) * smoothstep(1.0, 0.93, uv.x) * smoothstep(-0.8, -0.2, uv.y) * smoothstep(1.8, 1.2, uv.y);
      float ta = smoothstep(uv.x * 0.45, uv.x * 0.45 + 0.55, clamp((uTA[i] - 0.28) / 0.72, 0.0, 1.0));
      float w = suelo * (0.28 + 0.72 * ta);
      h = mix(h, 0.1, w * 0.92);
      curv *= 1.0 - w;
      // alrededor de la palabra las líneas van un poco más oscuras, como un tirón de la tinta
      tono = mix(tono, 0.46, w * ta);
    }
    h += uRespira * 0.03 * uEscH * sin(q0.x * 46.0 - uT * 1.3 + q0.y * 23.0) * sin(uT * 0.4 + q0.y * 5.0);
    float dc = distance(P, uCursor.xy) / max(uEscH, 0.3);
    h += uCursor.z * 0.3 * uEscH * exp(-dc * dc / 10.0) * sin(dc * 2.6 - uT * 3.2);
  }`;
  // bloques en el suelo (km): las líneas se apartan y el terreno se allana a su alrededor (uBH.x = altura del rellano)
  const BLOQUES = `
  uniform vec4 uB[${MAX_BLOQUES}];
  uniform vec2 uBH[${MAX_BLOQUES}];
  uniform highp int uNB;
  uniform vec2 uMargen;
  vec2 apartar(vec2 P, out float apriete){
    apriete = 0.0;
    for (int i = 0; i < ${MAX_BLOQUES}; i++) {
      if (i >= uNB) break;
      vec4 b = uB[i];
      float wx = smoothstep(b.x - uMargen.x, b.x, P.x) * (1.0 - smoothstep(b.z, b.z + uMargen.x, P.x));
      if (wx <= 0.0) continue;
      float cz = 0.5 * (b.y + b.w), hz = 0.5 * (b.w - b.y);
      float d = P.y - cz, ad = abs(d), lim = hz + uMargen.y;
      if (ad >= lim) continue;
      float r = uMargen.y / lim;
      P.y = mix(P.y, cz + (d >= 0.0 ? 1.0 : -1.0) * (hz + ad * r), wx);
      apriete = max(apriete, wx * (1.0 - r));
    }
    return P;
  }
  float rellanos(vec2 P, float h){
    for (int i = 0; i < ${MAX_BLOQUES}; i++) {
      if (i >= uNB) break;
      h = mix(uBH[i].x, h, smoothstep(0.0, uMargen.y * 1.6, sdCaja(P, uB[i])));
    }
    return h;
  }`;
  // la letra nítida bajo un punto del suelo (x) y cuánto se ha escrito ya su título (y)
  const LETRA = `
  uniform sampler2D uTit;
  uniform vec4 uTR[${MAX_TITULOS}];
  uniform float uTA[${MAX_TITULOS}];
  uniform highp int uNT;
  vec2 letraEn(vec2 P){
    for (int i = 0; i < ${MAX_TITULOS}; i++) {
      if (i >= uNT) break;
      vec4 r = uTR[i];
      if (P.x < r.x || P.x > r.z || P.y < r.y || P.y > r.w) continue;
      vec2 uv = (P - r.xy) / (r.zw - r.xy);
      float v = texture(uTit, vec2(uv.x, (float(i) + 0.04 + uv.y * 0.92) / ${MAX_TITULOS}.0)).r;
      float sube = clamp((uTA[i] - 0.28) / 0.72, 0.0, 1.0);
      return vec2(v, smoothstep(uv.x * 0.45, uv.x * 0.45 + 0.55, sube));
    }
    return vec2(0.0);
  }`;
  const LIBRE = `
  uniform vec4 uB[${MAX_BLOQUES}];
  uniform vec2 uBH[${MAX_BLOQUES}];
  uniform highp int uNB;
  uniform float uLibre;
  ${SDCAJA}
  float borde(vec2 uv){ vec2 b = min(uv, 1.0 - uv); return smoothstep(0.0, 0.06, min(b.x, b.y)); }
  // nada se dibuja encima del contenido de la hoja
  float libre(vec2 P){
    float f = 1.0;
    for (int i = 0; i < ${MAX_BLOQUES}; i++) {
      if (i >= uNB) break;
      if (uBH[i].y > 0.5) f *= smoothstep(-uLibre * 0.2, uLibre, sdCaja(P, uB[i]));
    }
    return f;
  }`;

  // sesgo: las líneas se acercan a la cámara una fracción de su distancia, para no hundirse en la malla
  const VS = (desfase, sesgo) => `#version 300 es
  precision highp float;
  in vec2 aUV;
  uniform mat4 uVP;
  uniform vec3 uCam;
  uniform vec4 uMalla;
  ${ALTURA}
  ${BLOQUES}
  out float vAlt, vApriete, vRel, vCurv, vTono, vLinea;
  out vec2 vUV; out vec3 vPos;
  void main(){
    vec2 P = uMalla.xy + (aUV - 0.5) * uMalla.zw;
    vLinea = P.y;
    P = apartar(P, vApriete);
    P = rodearTitulos(P);
    float h; campo(P, h, vRel, vCurv, vTono);
    h = rellanos(P, h);
    vec3 p = vec3(P.x, h * ${EXAG.toFixed(2)} + ${desfase}, P.y);
    vAlt = h; vUV = aUV; vPos = p;
    gl_Position = uVP * vec4(p + (uCam - p) * ${sesgo}, 1.0);
  }`;
  const FS_MALLA = `#version 300 es
  precision highp float;
  in float vAlt, vApriete, vRel, vCurv, vTono, vLinea;
  in vec2 vUV; in vec3 vPos;
  uniform vec3 uPapel, uTinta, uCam;
  uniform float uNiebla;
  out vec4 color;
  ${LIBRE}
  ${LETRA}
  void main(){
    vec3 c = uPapel;
    // los títulos: un contorno fino y nítido y la letra apenas entintada por dentro
    vec2 lt = letraEn(vPos.xz);
    if (lt.y > 0.001) {
      float e = lt.x - 0.5, fw = max(fwidth(e), 1e-4);
      float filo = 1.0 - smoothstep(0.6, 1.6, abs(e) / fw);
      float lleno = smoothstep(-fw, fw, e);
      float nieblaT = smoothstep(uNiebla * 0.4, uNiebla, distance(vPos, uCam));
      c = mix(c, uTinta, (lleno * 0.9 + filo * 0.05) * lt.y * (1.0 - nieblaT));
    }
    if (vCurv > 0.01) {
      float k = vAlt / 0.1;
      float d = abs(fract(k - 0.5) - 0.5) / max(fwidth(k), 1e-4);
      float kd = vAlt / 0.5;
      float dd = abs(fract(kd - 0.5) - 0.5) / max(fwidth(kd), 1e-4);
      float l = max((1.0 - smoothstep(0.3, 1.0, d)) * 0.55, (1.0 - smoothstep(0.6, 1.5, dd)) * 0.9);
      float niebla = smoothstep(uNiebla * 0.4, uNiebla, distance(vPos, uCam));
      c = mix(c, uTinta, l * vCurv * vTono * borde(vUV) * libre(vPos.xz) * (1.0 - vApriete * 0.6) * (1.0 - niebla));
    }
    color = vec4(c, 1.0);
  }`;
  const FS_PERFIL = `#version 300 es
  precision highp float;
  in float vAlt, vApriete, vRel, vCurv, vTono, vLinea;
  in vec2 vUV; in vec3 vPos;
  uniform vec3 uTinta, uRojo, uCam;
  uniform float uNiebla, uPaso, uRojaZ, uRojaA;
  out vec4 color;
  ${LIBRE}
  ${LETRA}
  void main(){
    float roja = (1.0 - step(uPaso * 0.5, abs(vLinea - uRojaZ))) * uRojaA * step(0.5, vRel);
    float niebla = smoothstep(uNiebla * 0.4, uNiebla, distance(vPos, uCam));
    // fuera de las montañas y de los títulos se dibuja una línea de cada dos
    float n = floor(vLinea / uPaso);
    float ralo = mix(1.0 - step(0.5, mod(n, 2.0)), 1.0, max(vRel, smoothstep(0.45, 0.65, vTono)));
    float a = mix(0.8 * vTono * mix(1.0, 1.4, 1.0 - vRel) * ralo * (1.0 - vApriete * 0.45), 1.0, roja)
            * borde(vUV) * (1.0 - niebla) * libre(vPos.xz);
    // dentro de la letra las líneas se aclaran para que mande el contorno
    vec2 lt = letraEn(vPos.xz);
    a *= 1.0 - smoothstep(0.3, 0.5, lt.x) * lt.y;
    if (a < 0.004) discard;
    color = vec4(mix(uTinta, uRojo, roja), a);
  }`;

  function programa(vs, fs) {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(t);
      gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const nom = gl.getActiveUniform(p, i).name.replace("[0]", ""); u[nom] = gl.getUniformLocation(p, nom); }
    return { p, u };
  }
  let PM, PP;
  try { PM = programa(VS("0.0", "0.0"), FS_MALLA); PP = programa(VS("0.012", "0.004"), FS_PERFIL); }
  catch (e) { console.error(e); html.classList.add("sin-webgl"); return; }

  // modo: mapa (portada), hoja (subpáginas) o quieto (movimiento reducido)
  const modo = !hoja || reducir ? "quieto" : portada ? "mapa" : "hoja";
  if (modo !== "quieto") html.classList.add("tres");
  if (modo === "mapa") html.classList.add("mapa");

  // ---------- matrices ----------
  function perspectiva(fov, asp, cerca, lejos) {
    const f = 1 / Math.tan(fov / 2), nf = 1 / (cerca - lejos);
    return [f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (lejos + cerca) * nf, -1, 0, 0, 2 * lejos * cerca * nf, 0];
  }
  function mirar(ojo, obj) {
    let zx = ojo[0] - obj[0], zy = ojo[1] - obj[1], zz = ojo[2] - obj[2];
    let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    let xx = zz, xy = 0, xz = -zx;
    l = Math.hypot(xx, xz) || 1; xx /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return {
      m: [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
        -(xx * ojo[0] + xy * ojo[1] + xz * ojo[2]), -(yx * ojo[0] + yy * ojo[1] + yz * ojo[2]), -(zx * ojo[0] + zy * ojo[1] + zz * ojo[2]), 1],
      der: [xx, xy, xz], arr: [yx, yy, yz], atras: [zx, zy, zz],
    };
  }
  function mult(a, b) {
    const o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }

  // ---------- geometría ----------
  function atributo(datos, prog) {
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, datos, gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog.p, "aUV"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  }
  const uvMalla = new Float32Array(MX * MZ * 2);
  for (let z = 0; z < MZ; z++) for (let x = 0; x < MX; x++) { const i = (z * MX + x) * 2; uvMalla[i] = x / (MX - 1); uvMalla[i + 1] = z / (MZ - 1); }
  const idx = new Uint32Array((MX - 1) * (MZ - 1) * 6);
  let k = 0;
  for (let z = 0; z < MZ - 1; z++) for (let x = 0; x < MX - 1; x++) {
    const a = z * MX + x, b = a + 1, c = a + MX, d = c + 1;
    idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
  }
  const vaoMalla = gl.createVertexArray();
  gl.bindVertexArray(vaoMalla);
  atributo(uvMalla, PM);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  // perfiles: una tira por línea, cortadas con el índice de reinicio
  const uvPerf = new Float32Array(N_PERFILES * N_MUESTRAS * 2);
  const idxPerf = new Uint32Array(N_PERFILES * (N_MUESTRAS + 1));
  let j = 0, m = 0;
  for (let l = 0; l < N_PERFILES; l++) {
    const v = (l + 0.5) / N_PERFILES;
    for (let s = 0; s < N_MUESTRAS; s++) { idxPerf[m++] = j / 2; uvPerf[j++] = s / (N_MUESTRAS - 1); uvPerf[j++] = v; }
    idxPerf[m++] = 0xffffffff;
  }
  const vaoPerf = gl.createVertexArray();
  gl.bindVertexArray(vaoPerf);
  atributo(uvPerf, PP);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idxPerf, gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  // ---------- texturas: alturas reales (unidad 0) y títulos (unidad 1) ----------
  function textura(unidad, ancho, alto, formatoInt, formato, tipo, datos) {
    gl.activeTexture(gl.TEXTURE0 + unidad);
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (datos instanceof HTMLCanvasElement) gl.texImage2D(gl.TEXTURE_2D, 0, formatoInt, formato, tipo, datos);
    else gl.texImage2D(gl.TEXTURE_2D, 0, formatoInt, ancho, alto, 0, formato, tipo, datos);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE0);
  }
  textura(0, 1, 1, gl.R16F, gl.RED, gl.FLOAT, new Float32Array([0]));
  textura(1, 1, 1, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  textura(2, 1, 1, gl.RGBA16F, gl.RGBA, gl.FLOAT, new Float32Array(4));

  let tAlturas = -1;
  fetch(raiz + (movil || navigator.connection?.saveData ? "relieve-m.png" : "relieve.png"))
    .then((r) => r.blob())
    .then((b) => createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" }))
    .then((img) => {
      const c = document.createElement("canvas");
      c.width = img.width; c.height = img.height;
      const x = c.getContext("2d", { willReadFrequently: true });
      x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, img.width, img.height).data;
      const alt = new Float32Array(img.width * img.height);
      for (let i = 0; i < alt.length; i++) alt[i] = (d[i * 4] * 256 + d[i * 4 + 1]) / 1000;
      textura(0, img.width, img.height, gl.R16F, gl.RED, gl.FLOAT, alt);
      tAlturas = performance.now();
      pedir();
    })
    .catch((e) => console.error(e));

  // títulos de sección pintados en una tira de filas; el terreno los levanta
  function pintarTitulos(textos) {
    const c = document.createElement("canvas");
    const FW = 2048, FH = 320;
    c.width = FW; c.height = FH * MAX_TITULOS;
    const x = c.getContext("2d");
    x.fillStyle = "#000"; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle";
    if ("fontStretch" in x) x.fontStretch = "condensed";
    // rojo: la letra nítida (el contorno); verde: la misma letra muy difuminada (el relieve)
    x.globalCompositeOperation = "lighter";
    for (const [color, desenfoque] of [["#f00", 1.2], ["#0f0", 16]]) {
      x.fillStyle = color;
      if ("filter" in x) x.filter = `blur(${desenfoque}px)`;
      textos.forEach((t, i) => {
        x.font = '800 250px Archivo, "Arial Narrow", sans-serif';
        const w = x.measureText(t).width;
        x.save();
        x.translate(FW / 2, FH * i + FH * 0.54);
        x.scale(Math.min(1, (FW * 0.94) / w), 1);
        x.fillText(t, 0, 0);
        x.restore();
      });
    }
    // silueta de cada palabra para que las líneas la rodeen: dónde empieza y acaba la tinta en cada columna,
    // ensanchada para cerrar los huecos entre letras y suavizada, en unidades de la fila (como uv.y)
    const SW = 512, PASO = FW / SW, MEDIO = 0.5435, sil = new Float32Array(SW * MAX_TITULOS * 4);
    const px = x.getImageData(0, 0, FW, FH * MAX_TITULOS).data;
    const fila = (y) => (y / FH - 0.04) / 0.92;
    const suavizar = (v, r) => {
      for (let pasada = 0; pasada < 3; pasada++) {
        const o = new Float32Array(v.length);
        let acc = 0;
        for (let k = -r; k <= r; k++) acc += v[Math.min(v.length - 1, Math.max(0, k))];
        for (let k = 0; k < v.length; k++) {
          o[k] = acc / (2 * r + 1);
          acc += v[Math.min(v.length - 1, k + r + 1)] - v[Math.max(0, k - r)];
        }
        v.set(o);
      }
      return v;
    };
    textos.forEach((t, i) => {
      const arr = new Float32Array(FW), aba = new Float32Array(FW), hay = new Uint8Array(FW);
      for (let cx = 0; cx < FW; cx++) {
        let y0 = -1, y1 = -1;
        for (let y = 0; y < FH; y++) if (px[((FH * i + y) * FW + cx) * 4] > 110) { y0 = y; break; }
        if (y0 < 0) continue;
        for (let y = FH - 1; y >= y0; y--) if (px[((FH * i + y) * FW + cx) * 4] > 110) { y1 = y; break; }
        arr[cx] = fila(y0); aba[cx] = fila(y1); hay[cx] = 1;
      }
      const R = 46, ar = new Float32Array(FW), ab = new Float32Array(FW), pr = new Float32Array(FW);
      for (let cx = 0; cx < FW; cx++) {
        let lo = MEDIO, hi = MEDIO, p = 0;
        for (let k = Math.max(0, cx - R); k <= Math.min(FW - 1, cx + R); k++) if (hay[k]) { lo = Math.min(lo, arr[k]); hi = Math.max(hi, aba[k]); p = 1; }
        ar[cx] = lo; ab[cx] = hi; pr[cx] = p;
      }
      suavizar(ar, 16); suavizar(ab, 16); suavizar(pr, 16);
      for (let k = 0; k < SW; k++) {
        const cx = Math.min(FW - 1, Math.round((k + 0.5) * PASO)), o = (i * SW + k) * 4;
        sil[o] = ar[cx]; sil[o + 1] = ab[cx]; sil[o + 2] = pr[cx]; sil[o + 3] = 1;
      }
    });
    textura(2, SW, MAX_TITULOS, gl.RGBA16F, gl.RGBA, gl.FLOAT, sil);
    textura(1, 0, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    pedir();
  }

  // ---------- estado común ----------
  let vw = 0, vh = 0, dpr = 1;
  const fov = (movil ? 56 : 36) * Math.PI / 180;
  const suave = (t) => t * t * (3 - 2 * t);
  const masSuave = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const limitar = (t) => Math.min(1, Math.max(0, t));
  const mezclar = (a, b, t) => a + (b - a) * t;
  const enPantalla = (vp, p) => {
    const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
    const y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
    const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
    return [(x / w + 1) / 2 * vw, (1 - y / w) / 2 * vh, w];
  };

  function tamLienzo() {
    // el ancho útil (sin la barra de desplazamiento, si la hay): el lienzo, el SVG y las burbujas lo comparten
    vw = document.documentElement.clientWidth || innerWidth; vh = innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxPx = movil ? 1.8e6 : 4.2e6;
    if (vw * vh * dpr * dpr > maxPx) dpr = Math.sqrt(maxPx / (vw * vh));
    lienzo.width = Math.round(vw * dpr);
    lienzo.height = Math.round(vh * dpr);
    gl.viewport(0, 0, lienzo.width, lienzo.height);
  }

  // Cada director prepara un fotograma: cámara, zonas del terreno, títulos, bloques y malla,
  // y después coloca lo que va encima del lienzo con la misma cámara.

  // =====================================================================================
  // MODO MAPA: puntos marcados, burbujas y títulos en el relieve
  // =====================================================================================
  function directorMapa() {
    const main = hoja.querySelector("main");
    const NS = "http://www.w3.org/2000/svg";
    // capa de dibujo encima del lienzo: decorativa (la navegación accesible es la de la cabecera)
    const capa = document.createElement("div");
    capa.className = "mapa-capa";
    capa.setAttribute("aria-hidden", "true");
    const svg = document.createElementNS(NS, "svg");
    capa.appendChild(svg);
    document.body.appendChild(capa);
    const nuevo = (tag, attrs, padre = svg) => { const e = document.createElementNS(NS, tag); for (const a in attrs) e.setAttribute(a, attrs[a]); padre.appendChild(e); return e; };
    const gSuelo = nuevo("g", {});
    const gRuta = nuevo("polyline", { class: "mapa-ruta" });
    const gConectores = nuevo("g", {});
    const gPines = nuevo("g", {});
    const porId = new Map();

    // una burbuja: el bloque (o varios, envueltos) pasa a flotar; su contenido se desplaza por dentro.
    // Cada bloque conserva su maquetado porque se envuelve entero; un <li> no, para no sacarlo de su lista.
    function burbuja(els, modoB) {
      const lista = [].concat(els);
      const dentro = document.createElement("div");
      dentro.className = "burbuja__dentro";
      let el;
      if (lista.length === 1 && lista[0].tagName === "LI") {
        el = lista[0];
        while (el.firstChild) dentro.appendChild(el.firstChild);
      } else {
        el = document.createElement("div");
        lista[0].before(el);
        lista.forEach((e) => dentro.appendChild(e));
        el.dataset.de = lista[0].id || "";
      }
      el.appendChild(dentro);
      el.classList.add("burbuja", "burbuja--" + modoB, "dormida");
      let linea = null, punta = null;
      if (modoB !== "pie" && modoB !== "nota") {
        linea = nuevo("path", { class: "mapa-conector" }, gConectores);
        punta = nuevo("circle", { class: "mapa-punta", r: 3 }, gConectores);
      }
      return { el, dentro, modo: modoB, linea, punta, w: 0, h: 0, util: 0, sobra: 0, a: -1, baja: -1, esc: 1 };
    }

    // ---- recorrido: se construye una vez a partir del documento ----
    const paradas = [{ tipo: "portada", burbujas: [] }];
    const zonas = [[-25, -37.25, 25, -8.75, "relieve", 3]];     // [x0, z0, x1, z1, forma, margen, parada que la realza]
    const titulos = [];        // { texto, z, parada }
    const marcas = [];         // { x, z, alto, nombre, parada }
    const secciones = [];      // { id, nombre, parada }
    let z = -82, lado = 1;
    const etiqueta = (el) => (el.querySelector(".proyecto__nombre, h3")?.textContent || "").trim();

    for (const sec of main.querySelectorAll(":scope > section.seccion")) {
      const zIni = z, idxZona = zonas.length;
      const h2 = sec.querySelector(".titulo-seccion");
      const nombre = (h2?.textContent || "").trim();
      const intro = sec.querySelector(".seccion__cabeza .entradilla");
      if (titulos.length < MAX_TITULOS) titulos.push({ texto: nombre.toUpperCase(), z, parada: paradas.length });
      secciones.push({ id: sec.id, nombre, parada: paradas.length });
      paradas.push({ tipo: "titulo", id: sec.id, z, titulo: titulos.length - 1, burbujas: intro ? [burbuja(intro, "pie")] : [] });
      z -= 34;
      const punto = (x, nombreP, forma, ancho) => {
        const p = { tipo: "punto", z, lado, ancho, burbujas: [] };
        const mk = { x, z, alto: 0.3, nombre: nombreP, parada: paradas.length };
        marcas.push(mk); p.marca = mk;
        if (forma) zonas.push([x - 22, z - 15, x + 22, z + 15, forma, 4, paradas.length]);
        paradas.push(p);
        z -= 34; lado = -lado;
        return p;
      };
      for (const it of sec.querySelectorAll(":scope > .envoltura > *")) {
        if (it.matches(".seccion__cabeza, .perfil, .fotos-pie")) continue;
        if (it.classList.contains("pareja") || it.matches("article.proyecto")) {
          for (const art of it.matches("article") ? [it] : it.querySelectorAll("article.proyecto")) {
            const p = punto(-lado * 7, etiqueta(art), art.dataset.forma || it.dataset.forma, false);
            p.id = art.id; p.burbujas.push(burbuja(art, movil ? "abajo" : "lado"));
          }
        } else if (it.classList.contains("hitos")) {
          // un hito en cada peldaño de la escalera
          const lis = [...it.children];
          const p = { tipo: "hitos", z, burbujas: [], marcas: [] };
          zonas.push([-26, z - 9, 26, z + 9, "escalera", 3, paradas.length]);
          lis.forEach((li, n) => {
            const mk = { x: -26 + (52 * (n + 0.5)) / lis.length, z, alto: 0.15 + n * 0.36, nombre: "", parada: paradas.length, hito: n };
            marcas.push(mk); p.marcas.push(mk);
            if (!movil) { const b = burbuja(li, "mini"); b.marca = mk; p.burbujas.push(b); }
          });
          if (movil) p.burbujas.push(burbuja(it, "abajo"));
          paradas.push(p);
          z -= 34;
        } else if (it.classList.contains("fotos-portada")) {
          const pie = sec.querySelector(".fotos-pie");
          const p = punto(0, "Fotos", null, true);
          p.burbujas.push(burbuja(pie ? [it, pie] : it, movil ? "abajo" : "ancho"));
        } else {
          const ancho = it.matches(".contacto, .anteriores");
          const nombreP = it.classList.contains("anteriores") ? "Antes" : it.classList.contains("herramientas") ? "Herramientas" : it.classList.contains("contacto") ? "Contacto" : "";
          const p = punto(ancho ? 0 : -lado * 7, nombreP, null, ancho);
          p.burbujas.push(burbuja(it, movil ? "abajo" : ancho ? "ancho" : "lado"));
        }
      }
      // la zona de la sección va antes que las de sus puntos, para que estas manden dentro
      zonas.splice(idxZona, 0, [-50, z + 14, 50, zIni + 18, sec.dataset.forma || "flujo", 6]);
      z -= 6;
    }
    const pie = hoja.querySelector(":scope > .pie");
    if (pie) paradas[paradas.length - 1].burbujas.push(burbuja(pie, "nota"));
    zonas.splice(MAX_PARADAS);
    paradas.forEach((p, n) => { p.n = n; p.burbujas.forEach((b) => { b.parada = p; }); });
    const burbujas = paradas.flatMap((p) => p.burbujas);
    // la sección a la que pertenece cada parada
    paradas.forEach((p) => { p.seccion = secciones.filter((s) => s.parada <= p.n).pop() || null; });

    const fuentes = document.fonts ? document.fonts.load("800 250px Archivo") : Promise.resolve();
    fuentes.catch(() => {}).then(() => pintarTitulos(titulos.map((t) => t.texto)));

    // pines: anillo en el suelo, ondas, palo, cabeza y etiqueta
    for (const mk of marcas) {
      mk.anillo = nuevo("ellipse", { class: "mapa-anillo" }, gSuelo);
      mk.ondas = [0, 1].map(() => nuevo("ellipse", { class: "mapa-onda" }, gSuelo));
      mk.g = nuevo("g", { class: "mapa-pin" + (mk.nombre ? " con-nombre" : "") }, gPines);
      mk.palo = nuevo("line", {}, mk.g);
      mk.cabeza = nuevo("circle", { class: "mapa-cabeza", r: 4 }, mk.g);
      if (mk.nombre) {
        mk.texto = nuevo("text", { class: "mapa-etiqueta" }, mk.g);
        mk.texto.textContent = mk.nombre;
        mk.g.addEventListener("click", () => irA(paradas[mk.parada]));
      }
    }

    // riel del recorrido, al borde derecho: una marca por parada, las secciones con nombre
    const riel = document.createElement("div");
    riel.className = "mapa-riel";
    riel.setAttribute("aria-hidden", "true");
    riel.innerHTML = '<span class="mapa-riel__linea"></span><span class="mapa-riel__hecho"></span><span class="mapa-riel__cursor"></span>';
    for (const p of paradas.slice(1)) {
      const s = secciones.find((x) => x.parada === p.n);
      const m = document.createElement("span");
      m.className = "mapa-riel__marca" + (s ? " mapa-riel__marca--seccion" : "");
      if (s) m.innerHTML = "<b></b>", m.firstChild.textContent = s.nombre;
      m.addEventListener("click", () => irA(p));
      riel.appendChild(m);
      p.rielMarca = m;
    }
    document.body.appendChild(riel);

    // enlaces de la cabecera que llevan a una sección de esta página
    const enlacesCabecera = [...document.querySelectorAll('.cabecera a[href^="#"]')];

    // ---- medidas: poses de cámara, tamaños de las burbujas y longitud del recorrido ----
    let total = 0, midiendo = false;
    const tituloAncho = () => (movil ? 30 : 46);
    // mueve el objetivo para que el punto P salga en (ox, oy) de la pantalla (-1..1)
    function conDesvio(P, d, i, r, ox, oy) {
      const th = Math.tan(fov / 2), asp = vw / vh;
      const rr = r * Math.PI / 180, ii = i * Math.PI / 180;
      const der = [Math.cos(rr), 0, -Math.sin(rr)], atras = [Math.sin(rr), 0, Math.cos(rr)];
      const mx = ox * d * th * asp, my = (oy * d * th) / Math.sin(ii);
      return { T: [P[0] - der[0] * mx + atras[0] * my, P[1], P[2] - der[2] * mx + atras[2] * my], d, i, r };
    }
    function pose(p) {
      const asp = vw / vh, th = Math.tan(fov / 2);
      if (p.tipo === "portada") return { T: [2, 1.8 * EXAG * 0.5, -15], d: 31 * (movil ? 1.15 : 1), i: 21, r: -12 };
      if (p.tipo === "titulo") {
        const d = Math.max(movil ? 14 : 22, (tituloAncho() * (movil ? 0.52 : 0.7)) / (th * asp));
        return conDesvio([0, 0.6, p.z], d, movil ? 58 : 62, 0, 0, movil ? 0.1 : 0.06);
      }
      const oyPin = p.yPin ? 1 - (2 * p.yPin) / vh : 0;
      if (p.tipo === "hitos") {
        const d = Math.max(26, (54 * 0.56) / (th * asp));
        return conDesvio([0, 0.6, p.z], d, movil ? 60 : 44, 0, 0, movil ? oyPin : -0.3);
      }
      const P = [p.marca.x, p.marca.alto * EXAG, p.z];
      if (movil) return conDesvio(P, 28, 46, p.lado * 12, 0, oyPin);
      if (p.ancho) return conDesvio(P, 30, 50, p.lado * 8, 0, oyPin);
      return conDesvio(P, 28, 40, p.lado * 20, -p.lado * 0.5, 0);
    }
    // CIMA: cabecera y sitio para el pin encima de las burbujas que van abajo
    const CABECERA = 64, SITIO_PIN = movil ? 96 : 104;
    function medirBurbuja(b, reserva = 0) {
      const M = Math.max(20, vw * 0.035);
      let w, maxH;
      if (b.modo === "lado") { w = Math.min(640, vw * 0.46); maxH = vh - 130; }
      else if (b.modo === "ancho") { w = Math.min(1000, vw - 2 * M); maxH = Math.min(vh * 0.7, vh - CABECERA - SITIO_PIN - 24 - reserva); }
      else if (b.modo === "pie") { w = Math.min(560, vw - 2 * M); maxH = vh * 0.3; }
      else if (b.modo === "nota") { w = Math.min(900, vw - 2 * M); maxH = 120; }
      else if (b.modo === "mini") { w = Math.min(210, vw / 6.2); maxH = 260; }
      else { w = vw - 20; maxH = Math.min(vh * 0.6, vh - CABECERA - SITIO_PIN - 12 - reserva); }
      b.el.style.width = w + "px";
      b.el.style.maxHeight = maxH + "px";
      b.el.style.transform = "none";
      b.dentro.style.transform = "none";
      b.w = w; b.h = b.el.offsetHeight;
      const cs = getComputedStyle(b.el);
      b.util = b.el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      b.sobra = Math.max(0, Math.ceil(b.dentro.scrollHeight - b.util));
      // si sólo sobra un poco, la burbuja crece en vez de obligar a desplazarse dentro
      if (b.sobra > 0 && b.sobra <= 64 && b.modo !== "ancho" && b.modo !== "abajo") {
        b.el.style.maxHeight = maxH + b.sobra + 2 + "px";
        b.h = b.el.offsetHeight;
        b.util += b.sobra + 2;
        b.sobra = 0;
      }
      b.a = -1; b.baja = -1;
      // sitio de reposo (sin el flotar); las mini dependen de su pin y se colocan al dibujar
      b.fx = b.modo === "lado" ? null : b.modo === "abajo" ? 10 : (vw - w) / 2;
      b.fy = b.modo === "lado" ? Math.max(72, (vh - b.h) / 2 + 10)
        : b.modo === "ancho" ? vh - b.h - 24 - reserva
        : b.modo === "pie" ? (movil ? Math.min(vh * 0.62, vh - b.h - 24) : vh - b.h - 56)
        : b.modo === "nota" ? vh - b.h - 6
        : b.modo === "abajo" ? vh - b.h - 12 - reserva : 0;
    }
    // dónde está el lector: parada y fracción recorrida de ella (para no perderlo al medir de nuevo)
    function donde() {
      const y = scrollY;
      let n = 0;
      while (n + 1 < paradas.length && paradas[n + 1].inicio <= y) n++;
      const p = paradas[n], largo = p.vuelo + p.estancia;
      return { n, q: largo ? limitar((y - p.inicio) / largo) : 0 };
    }
    function medir() {
      const antes = total ? donde() : null;
      midiendo = true;
      total = 0;
      paradas.forEach((p, n) => {
        // la nota primero: las demás burbujas le dejan sitio debajo
        const nota = p.burbujas.find((b) => b.modo === "nota");
        if (nota) medirBurbuja(nota);
        p.burbujas.forEach((b) => { if (b !== nota) medirBurbuja(b, nota ? nota.h + 10 : 0); });
        // con la burbuja abajo, el pin se planta en el hueco que queda encima de ella
        const abajo = p.burbujas.find((b) => b.modo === "ancho" || b.modo === "abajo");
        p.yPin = abajo ? Math.max(CABECERA + SITIO_PIN * 0.7, abajo.fy - 34) : null;
        p.pose = pose(p);
        const sobra = Math.max(0, ...p.burbujas.map((b) => b.sobra));
        p.vuelo = n === 0 ? 0 : (p.tipo === "titulo" ? 0.85 : 0.75) * vh;
        p.estancia = (p.tipo === "portada" ? 0.35 : p.tipo === "hitos" ? 0.7 : 0.45) * vh + sobra + (n === paradas.length - 1 ? 0.15 * vh : 0);
        p.inicio = total;
        total += p.vuelo + p.estancia;
      });
      document.body.style.height = Math.round(total + vh) + "px";
      paradas.slice(1).forEach((p) => { p.rielMarca.style.setProperty("--pos", ((p.inicio + p.vuelo) / total).toFixed(5)); });
      if (antes && antes.n > 0) {
        const p = paradas[antes.n];
        scrollTo({ top: p.inicio + antes.q * (p.vuelo + p.estancia), behavior: "instant" });
      }
      midiendo = false;
    }
    function irA(p, comportamiento, extra = 0) {
      scrollTo({ top: p.inicio + p.vuelo + (extra ? 0.12 * vh + extra : 2), behavior: comportamiento || "smooth" });
    }

    // si algo cambia de tamaño dentro de una burbuja (una imagen que llega tarde, una fuente), se mide de nuevo
    let pendiente = 0;
    const tamanos = new Map();
    const ro = new ResizeObserver((entradas) => {
      if (midiendo) return;
      let cambia = false;
      for (const en of entradas) {
        const h = Math.round(en.contentRect.height);
        if (tamanos.get(en.target) !== h) { if (tamanos.has(en.target)) cambia = true; tamanos.set(en.target, h); }
      }
      if (cambia) { clearTimeout(pendiente); pendiente = setTimeout(() => { medir(); pedir(); }, 120); }
    });
    burbujas.forEach((b) => ro.observe(b.dentro));

    // enlaces internos, foco, hash e historial: llevan la cámara a su punto
    paradas.forEach((p) => { if (p.id) porId.set(p.id, p); p.burbujas.forEach((b) => { const id = b.el.id || b.el.dataset.de; if (id) porId.set(id, p); }); });
    let actual = paradas[0];
    document.addEventListener("click", (e) => {
      const a = e.target.closest('a[href^="#"]');
      if (!a) return;
      const id = decodeURIComponent(a.getAttribute("href").slice(1));
      const p = porId.get(id);
      if (!p) return;
      e.preventDefault();
      if (location.hash !== "#" + id) history.pushState(null, "", "#" + id);
      irA(p);
    });
    addEventListener("popstate", () => {
      const id = decodeURIComponent(location.hash.slice(1));
      if (porId.has(id)) irA(porId.get(id), "instant");
      else if (!id) scrollTo({ top: 0, behavior: "instant" });
    });
    // con el teclado: la cámara va a la burbuja que recibe el foco y, si hace falta, baja dentro de ella
    const offsetEn = (el, raiz) => { let y = 0; while (el && el !== raiz) { y += el.offsetTop; el = el.offsetParent; } return y; };
    document.addEventListener("focusin", (e) => {
      const b = burbujas.find((bb) => bb.el.contains(e.target));
      if (!b) return;
      const y = offsetEn(e.target, b.dentro), alto = e.target.offsetHeight || 0;
      const extra = b.sobra ? limitar((y + alto - b.util + 32) / b.sobra) * b.sobra : 0;
      if (b.parada === actual && Math.abs(extra - Math.max(0, b.baja)) < 4) return;
      irA(b.parada, "instant", extra);
    });

    function fotograma(seg) {
      const y = scrollY;
      let n = 0;
      while (n + 1 < paradas.length && paradas[n + 1].inicio <= y) n++;
      const p = paradas[n];
      const local = y - p.inicio;
      const f = p.vuelo ? limitar(local / p.vuelo) : 1;
      const estar = Math.max(0, local - p.vuelo);
      actual = f >= 0.5 ? p : paradas[n - 1] || p;

      // cámara: de la parada anterior a esta, levantándose a mitad de vuelo
      const A = (paradas[n - 1] || p).pose, B = p.pose, e = masSuave(f);
      const arco = Math.sin(Math.PI * e);
      const T = [0, 1, 2].map((q) => mezclar(A.T[q], B.T[q], e));
      const d = Math.exp(mezclar(Math.log(A.d), Math.log(B.d), e)) * (1 + 0.45 * arco);
      const i = mezclar(A.i, B.i, e) - 10 * arco;
      const r = mezclar(A.r, B.r, e);

      // presencia de cada parada (0-1): entra al final del vuelo y sale al empezar el siguiente
      const presencia = (k) => {
        if (k === n) return p.vuelo ? suave(limitar((f - 0.55) / 0.45)) : 1;
        if (k === n - 1) return 1 - suave(limitar(f / 0.4));
        return 0;
      };
      const tA = titulos.map((t) => 0.28 + 0.72 * (t.parada === n ? suave(limitar((f - 0.15) / 0.85)) : t.parada === n - 1 ? 1 - suave(limitar(f / 0.7)) : 0));
      const ta = tituloAncho();

      // cabecera y riel: dónde estamos
      const sec = actual.seccion;
      for (const a of enlacesCabecera) {
        const es = !!sec && a.getAttribute("href") === "#" + sec.id;
        if (a.classList.contains("activo") !== es) { a.classList.toggle("activo", es); if (es) a.setAttribute("aria-current", "location"); else a.removeAttribute("aria-current"); }
      }
      const avance = limitar(y / total);
      riel.style.setProperty("--avance", avance.toFixed(5));
      riel.classList.toggle("visible", y > vh * 0.25);
      for (const q of paradas.slice(1)) q.rielMarca.classList.toggle("activa", q === actual || (q.tipo === "titulo" && q.seccion === sec));

      return {
        obj: [T[0], T[1], T[2], d, i, r],
        zonas: zonas.map((zn) => (zn[6] == null ? zn : [zn[0], zn[1], zn[2], zn[3], zn[4], zn[5], presencia(zn[6])])),
        titulos: titulos.map((t) => [-ta / 2, t.z - ta / 12.8, ta / 2, t.z + ta / 12.8]), tA,
        // los pines son rellanos: las líneas se apartan y se allanan a su alrededor
        bloques: marcas.map((mk) => ({ r: [mk.x - 1.1, mk.z - 1.1, mk.x + 1.1, mk.z + 1.1], h: mk.alto, ocultar: 0 })),
        margen: [2.6, 1.4],
        rojaA: n === 0 ? 1 : n === 1 ? 1 - f : 0,
        malla: (cam) => {
          const fondo = movil ? 120 : 150, paso = fondo / N_PERFILES;
          const ancho = movil ? 90 : 120, pasoX = ancho / (N_MUESTRAS - 1);
          return { cx: Math.round(cam[0] / pasoX) * pasoX, cz: Math.round((cam[2] - fondo * (movil ? 0.18 : 0.34)) / paso) * paso, ancho, fondo, paso };
        },
        anchoHoja: 48, escH: 1,
        despues: (vp, ojo, niebla) => dibujarCapa(vp, ojo, niebla, n, estar, presencia, seg),
      };
    }

    const at = (el, k, v) => el.setAttribute(k, typeof v === "number" ? v.toFixed(1) : v);
    // una elipse en el suelo alrededor de P, de R km, vista con la cámara
    function elipse(el, vp, P, R) {
      const a = enPantalla(vp, [P[0] - R, P[1], P[2]]), b = enPantalla(vp, [P[0] + R, P[1], P[2]]);
      const c = enPantalla(vp, [P[0], P[1], P[2] - R]), d = enPantalla(vp, [P[0], P[1], P[2] + R]);
      if (Math.min(a[2], b[2], c[2], d[2]) < 0.5) return false;
      at(el, "cx", (a[0] + b[0] + c[0] + d[0]) / 4); at(el, "cy", (a[1] + b[1] + c[1] + d[1]) / 4);
      at(el, "rx", Math.hypot(b[0] - a[0], b[1] - a[1]) / 2); at(el, "ry", Math.abs(d[1] - c[1]) / 2);
      return true;
    }

    // pines, conectores y burbujas, colocados con la misma cámara que el terreno
    function dibujarCapa(vp, ojo, niebla, n, estar, presencia, seg) {
      svg.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
      const PALO = movil ? 2.6 : 3.4;
      for (const mk of marcas) {
        const base = [mk.x, mk.alto * EXAG, mk.z];
        const sa = enPantalla(vp, base), sb = enPantalla(vp, [mk.x, mk.alto * EXAG + PALO, mk.z]);
        mk.pant = sb[2] > 0.5 ? sb : null;
        const lejos = Math.hypot(base[0] - ojo[0], base[1] - ojo[1], base[2] - ojo[2]);
        const o = sa[2] > 0.5 && sb[2] > 0.5 ? 1 - limitar((lejos - niebla * 0.4) / (niebla * 0.45)) : 0;
        const activo = presencia(mk.parada);
        if (o <= 0.01) {
          if (mk.visto !== false) { mk.g.style.display = "none"; mk.anillo.style.display = "none"; mk.ondas.forEach((w) => { w.style.display = "none"; }); mk.visto = false; }
          continue;
        }
        if (mk.visto !== true) { mk.g.style.display = ""; mk.anillo.style.display = ""; mk.ondas.forEach((w) => { w.style.display = ""; }); mk.visto = true; }
        mk.g.style.opacity = o.toFixed(3);
        mk.g.classList.toggle("activo", activo > 0.5);
        at(mk.palo, "x1", sa[0]); at(mk.palo, "y1", sa[1]); at(mk.palo, "x2", sb[0]); at(mk.palo, "y2", sb[1]);
        at(mk.cabeza, "cx", sb[0]); at(mk.cabeza, "cy", sb[1]);
        mk.cabeza.setAttribute("r", (3.5 + 3 * activo).toFixed(2));
        // el pin se clava en el suelo: un anillo fijo y, si está activo, ondas que se abren
        mk.anillo.style.opacity = (o * (0.35 + 0.65 * activo)).toFixed(3);
        mk.anillo.classList.toggle("activo", activo > 0.5);
        elipse(mk.anillo, vp, base, 1.15);
        mk.ondas.forEach((w, q) => {
          const fase = (seg * 0.45 + q * 0.5 + mk.x * 0.013 + 10) % 1;
          const vis = activo * (1 - fase) * o;
          w.style.opacity = vis.toFixed(3);
          if (vis > 0.01) elipse(w, vp, base, 1.2 + 3 * suave(fase));
        });
        if (mk.texto) {
          at(mk.texto, "x", sb[0] + 10); at(mk.texto, "y", sb[1] + 4);
          mk.texto.style.opacity = (1 - activo).toFixed(3);
        }
      }
      // la ruta roja que une los hitos de la trayectoria
      const hitos = paradas.find((p) => p.tipo === "hitos");
      if (hitos) {
        const o = presencia(hitos.n);
        gRuta.style.opacity = o.toFixed(3);
        if (o > 0.01 && hitos.marcas.every((mk) => mk.pant)) {
          gRuta.setAttribute("points", hitos.marcas.map((mk) => mk.pant[0].toFixed(1) + "," + mk.pant[1].toFixed(1)).join(" "));
          gRuta.style.strokeDashoffset = (-seg * 14).toFixed(1);
        }
      }
      // burbujas
      const M = Math.max(20, vw * 0.035);
      for (const p of paradas) {
        const a = presencia(p.n);
        p.burbujas.forEach((b, nb) => {
          if (a <= 0.002) {
            if (b.a !== 0) {
              b.el.style.opacity = "0"; b.el.style.pointerEvents = "none"; b.el.classList.add("dormida");
              if (b.linea) { b.linea.style.opacity = "0"; b.punta.style.opacity = "0"; }
              b.a = 0;
            }
            return;
          }
          const aa = b.modo === "mini" ? limitar(a * 1.8 - nb * 0.16) : a;
          b.a = aa;
          const ea = masSuave(aa);
          const mk = b.marca || p.marca || (p.marcas && p.marcas[2]);
          const ancla = mk && mk.pant ? mk.pant : [vw / 2, vh * 0.42];
          let fx = b.fx, fy = b.fy;
          if (b.modo === "lado") fx = p.lado > 0 ? vw - M - b.w : M;
          else if (b.modo === "mini") { fx = Math.min(vw - M - b.w, Math.max(M, ancla[0] - b.w / 2)); fy = Math.max(CABECERA + 6, ancla[1] - b.h - 34 - (nb % 2) * 30); }
          // flotan un poco, cada una a su ritmo
          const fl = [Math.sin(seg * 0.8 + p.n * 1.7 + nb) * 3, Math.cos(seg * 0.6 + p.n + nb) * 4];
          const cxF = fx + b.w / 2 + fl[0], cyF = fy + b.h / 2 + fl[1];
          const quieta = b.modo === "pie" || b.modo === "nota";
          const desde = quieta ? [cxF, cyF + 30] : ancla;
          const cx = mezclar(desde[0], cxF, ea), cy = mezclar(desde[1], cyF, ea);
          const esc = quieta ? 1 : 0.12 + 0.88 * ea;
          if (b.el.classList.contains("dormida")) b.el.classList.remove("dormida");
          b.el.style.opacity = Math.min(1, aa * 1.4).toFixed(3);
          b.el.style.pointerEvents = aa > 0.9 ? "auto" : "none";
          b.el.style.transform = `translate3d(${(cx - b.w / 2).toFixed(1)}px, ${(cy - b.h / 2).toFixed(1)}px, 0) scale(${esc.toFixed(4)})`;
          // el contenido largo se lee bajando: la página desplaza el interior de la burbuja
          const baja = Math.round(p.n === n ? Math.min(b.sobra, Math.max(0, estar - 0.12 * vh)) : p.n === n - 1 ? b.sobra : 0);
          if (baja !== b.baja) {
            b.baja = baja;
            b.dentro.style.transform = baja ? `translateY(${-baja}px)` : "";
            if (b.sobra) {
              b.el.style.setProperty("--leido", (baja / b.sobra).toFixed(4));
              b.el.classList.toggle("hay-mas", baja < b.sobra - 2);
              b.el.classList.toggle("hay-antes", baja > 2);
            }
          }
          if (b.linea) {
            const w2 = (b.w * esc) / 2, h2 = (b.h * esc) / 2;
            const px = Math.min(Math.max(ancla[0], cx - w2), cx + w2), py = Math.min(Math.max(ancla[1], cy - h2), cy + h2);
            // una curva suave del pin a la burbuja, que se dibuja según aparece
            const mx = (ancla[0] + px) / 2, my = Math.min(ancla[1], py) - Math.min(60, Math.abs(px - ancla[0]) * 0.18);
            b.linea.setAttribute("d", `M${ancla[0].toFixed(1)} ${ancla[1].toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${px.toFixed(1)} ${py.toFixed(1)}`);
            b.linea.style.opacity = ea.toFixed(3);
            at(b.punta, "cx", px); at(b.punta, "cy", py);
            b.punta.style.opacity = limitar(ea * 2 - 1).toFixed(3);
          }
        });
      }
    }

    window.__tres = { heroLen: () => vh * 0.9, arriba: () => 0, registrar: () => {}, paradas };
    addEventListener("load", () => {
      medir();
      const id = location.hash && decodeURIComponent(location.hash.slice(1));
      if (id && porId.has(id)) irA(porId.get(id), "instant");
      pedir();
    });
    if (document.fonts) document.fonts.ready.then(() => { medir(); pedir(); });
    return { medir, fotograma };
  }

  // =====================================================================================
  // MODO HOJA (subpáginas): la página es una lámina en el suelo del campo
  // =====================================================================================
  function directorHoja() {
    const SEL_BLOQUES = ".portadilla > *, .seccion__cabeza > *, .proyecto__cabeza, .proyecto__texto, .proyecto__media, .anteriores, .hitos, .herramientas, .fotos-portada, .fotos-pie, .contacto > *, .filtros, .galeria, .ficha-equipo, .lista-recientes, .modulo > *, .agp-portada > *, .pie .envoltura > *";
    const piezas = [...hoja.querySelectorAll("main .envoltura > *, :scope > .pie")];
    const zonasEl = [...hoja.querySelectorAll("[data-forma]")];
    const bloquesEl = [...hoja.querySelectorAll(SEL_BLOQUES)];
    const extra = new Set();
    const medidas = new Map();
    let s = 0.03, anchoKm = 48, hojaAlto = 0;

    function medir() {
      s = 30 / vh;
      anchoKm = vw * s;
      html.classList.add("midiendo");
      medidas.clear();
      for (const el of [...piezas, ...zonasEl, ...bloquesEl, ...extra]) {
        const r = el.getBoundingClientRect();
        medidas.set(el, [r.left, r.top, r.width, r.height]);
      }
      hojaAlto = hoja.offsetHeight;
      html.classList.remove("midiendo");
      document.body.style.height = Math.round(hojaAlto) + "px";
    }
    function medida(el) {
      if (!medidas.has(el)) {
        html.classList.add("midiendo");
        const r = el.getBoundingClientRect();
        html.classList.remove("midiendo");
        medidas.set(el, [r.left, r.top, r.width, r.height]);
      }
      return medidas.get(el);
    }
    window.__tres = { heroLen: () => 0, arriba: (el) => medida(el)[1], registrar: (els) => { els.forEach((e) => extra.add(e)); medir(); } };

    const ir = (el, comportamiento) => scrollTo({ top: Math.max(0, medida(el)[1] - 96), behavior: comportamiento || "smooth" });
    document.addEventListener("click", (e) => {
      const a = e.target.closest('a[href^="#"]');
      if (!a) return;
      const id = decodeURIComponent(a.getAttribute("href").slice(1));
      const el = id && document.getElementById(id);
      if (!el || !hoja.contains(el)) return;
      e.preventDefault();
      history.pushState(null, "", "#" + id);
      ir(el);
    });
    hoja.addEventListener("focusin", (e) => {
      const yEl = medida(e.target)[1];
      if (yEl < scrollY + 90 || yEl > scrollY + vh - 120) scrollTo({ top: yEl - vh * 0.4, behavior: "instant" });
    });
    new ResizeObserver(() => { medir(); pedir(); }).observe(hoja);

    function fotograma() {
      const centro = scrollY + vh / 2;
      const leerI = movil ? 78 : 68, leerK = movil ? 0.9 : 0.74;
      let dist = (vh * s) / (2 * Math.tan(fov / 2) * leerK);
      let incl = leerI, rumbo = -4, tx = 0;
      let a = 0, signo = 1;
      zonasEl.forEach((el, n) => {
        const r = medidas.get(el); if (!r) return;
        const x = Math.abs(centro - r[1]) / (vh * 0.55);
        if (x < 1) { const b = (1 - x * x) ** 2; if (b > a) { a = b; signo = n % 2 ? 1 : -1; } }
        if (PROYECTOS.has(el.dataset.forma)) {
          const q = (centro - r[1]) / r[3];
          if (q > 0 && q < 1) { const b = Math.sin(Math.PI * q); dist *= 1 - 0.07 * b; incl += 5 * b; }
        }
      });
      const fuerte = movil ? 0.5 : 1;
      incl -= a * 30 * fuerte; rumbo += a * 28 * signo * fuerte; dist *= 1 + a * 0.55 * fuerte; tx += a * signo * 0.12 * anchoKm * fuerte;

      const zonas = zonasEl.map((el) => { const r = medidas.get(el) || [0, 0, 0, 0]; return [(r[0] - vw / 2) * s, r[1] * s, (r[0] + r[2] - vw / 2) * s, (r[1] + r[3]) * s, el.dataset.forma, 70 * s]; });
      const bloques = [];
      for (const el of bloquesEl) {
        if (bloques.length >= MAX_BLOQUES) break;
        const r = medidas.get(el); if (!r || r[2] < 2 || r[3] < 2) continue;
        if (r[1] > centro + vh * 1.6 || r[1] + r[3] < centro - vh * 2.6) continue;
        const e = el.__e ?? 1;
        if (e < 0.02) continue;
        const q = 1 - e, w = r[2], h = r[3];
        const [iz, de, ar, ab] = el.__medio ? [q * 0.42 * w, q * 0.42 * w, q * 0.22 * h, q * 0.76 * h] : [q * 0.32 * w, q * 0.32 * w, q * 0.5 * h, q * 0.5 * h];
        bloques.push({ r: [(r[0] + iz - 6 - vw / 2) * s, (r[1] + ar - 6) * s, (r[0] + w - de + 6 - vw / 2) * s, (r[1] + h - ab + 6) * s], h: 0, ocultar: 1 });
      }
      return {
        obj: [tx, 0, centro * s, dist, incl, rumbo],
        zonas, titulos: [], tA: [], bloques,
        margen: (movil ? [36, 44] : [110, 56]).map((v) => v * s),
        rojaA: 0,
        malla: (cam) => {
          const fondo = 4.6 * vh * s, paso = fondo / N_PERFILES;
          return { cx: 0, cz: Math.round((cam[2] - 1.1 * vh * s) / paso) * paso, ancho: Math.max(2.8 * anchoKm, fondo * (movil ? 0.6 : 1)), fondo, paso };
        },
        anchoHoja: anchoKm, escH: Math.min(1, anchoKm / 48),
        // cada pieza de la hoja con la matriz de la cámara
        despues: (vp) => {
          const A = mult([vw / 2, 0, 0, 0, 0, -vh / 2, 0, 0, 0, 0, 1e-4, 0, vw / 2, vh / 2, 0, 1], vp);
          for (const el of piezas) {
            const r = medidas.get(el); if (!r) continue;
            const [x, yy, w, h] = r;
            if (yy > centro + vh * 2.2 || yy + h < centro - vh * 3) { el.style.visibility = "hidden"; continue; }
            const M = mult(A, [s, 0, 0, 0, 0, 0, s, 0, 0, s, 0, 0, (x - vw / 2) * s, 0, yy * s, 1]);
            const wMin = Math.min(M[15], M[3] * w + M[15], M[7] * h + M[15], M[3] * w + M[7] * h + M[15]);
            if (wMin < 1) { el.style.visibility = "hidden"; continue; }
            for (let c = 0; c < 4; c++) { M[c * 4] -= x * M[c * 4 + 3]; M[c * 4 + 1] -= yy * M[c * 4 + 3]; }
            el.style.visibility = "";
            el.style.transform = "matrix3d(" + M.map((v) => +v.toFixed(7)).join(",") + ")";
          }
        },
      };
    }
    addEventListener("load", () => {
      medir();
      const el = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (el && hoja.contains(el)) ir(el, "instant");
      pedir();
    });
    return { medir, fotograma };
  }

  // =====================================================================================
  // MODO QUIETO: movimiento reducido; un solo fotograma detrás de la página normal
  // =====================================================================================
  function directorQuieto() {
    return {
      medir() {},
      fotograma() {
        const zonas = portada ? [[-25, -37.25, 25, -8.75, "relieve", 3]] : [[-60, -95, 60, 25, document.querySelector("[data-forma]")?.dataset.forma || "flujo", 2]];
        return {
          obj: portada ? [2, 1.8 * EXAG * 0.5, -15, 31 * (movil ? 1.15 : 1), 21, -12] : [0, 0, -15, 34, 40, -8],
          zonas, titulos: [], tA: [], bloques: [], margen: [1, 1], rojaA: 1,
          malla: (cam) => { const fondo = 150, paso = fondo / N_PERFILES; return { cx: 0, cz: Math.round((cam[2] - 50) / paso) * paso, ancho: 130, fondo, paso }; },
          anchoHoja: 48, escH: 1, despues() {},
        };
      },
    };
  }

  // ---------- puntero ----------
  let pNdc = null, fuerza = 0, cursorKm = [0, 0];
  addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    pNdc = [(e.clientX / vw) * 2 - 1, 1 - (e.clientY / vh) * 2];
    pedir();
  }, { passive: true });
  document.addEventListener("pointerleave", () => { pNdc = null; });

  // ---------- bucle ----------
  let t0 = performance.now(), enCurso = false;
  function pedir() { if (!enCurso && !document.hidden) { enCurso = true; requestAnimationFrame(bucle); } }
  document.addEventListener("visibilitychange", pedir);
  addEventListener("scroll", pedir, { passive: true });

  const PAPEL = [0.933, 0.941, 0.922], TINTA = [0.106, 0.129, 0.118], ROJO = [0.812, 0.165, 0.122];
  const est = { c: null, px: 0, py: 0 };

  tamLienzo();
  const director = modo === "mapa" ? directorMapa() : modo === "hoja" ? directorHoja() : directorQuieto();
  director.medir();
  addEventListener("resize", () => { tamLienzo(); director.medir(); pedir(); });

  function bucle(ahora) {
    enCurso = false;
    if (document.hidden) return;
    const seg = (ahora - t0) / 1000;
    const subir = reducir ? 1 : tAlturas < 0 ? 0 : limitar(((ahora - tAlturas) / 1000 - 0.1) / 3.4);
    const esc = director.fotograma(seg);

    // la cámara sigue al director con algo de inercia; el puntero inclina un poco el mundo
    const obj = esc.obj.slice();
    if (modo !== "quieto") {
      est.px += ((pNdc ? pNdc[0] : 0) - est.px) * 0.05;
      est.py += ((pNdc ? pNdc[1] : 0) - est.py) * 0.05;
      obj[5] += est.px * 4 + Math.sin(seg * 0.12) * 1.5;
      obj[4] -= est.py * 3;
    }
    // entrada al cargar y deriva lenta mientras se mira la portada
    if (portada && !reducir) {
      const enPortada = 1 - limitar(scrollY / (vh * 0.8));
      const entrada = Math.pow(1 - Math.min(seg / 4.2, 1), 3) * enPortada;
      obj[5] += -entrada * 40 + enPortada * Math.sin(seg * 0.09) * 10;
      obj[4] += entrada * 14; obj[3] *= 1 + entrada * 0.35;
    }
    let quieto = true;
    if (!est.c || reducir) est.c = obj.slice();
    else for (let n = 0; n < 6; n++) { const d = obj[n] - est.c[n]; est.c[n] += d * (n === 2 && modo === "hoja" ? 0.32 : 0.14); if (Math.abs(d) > 1e-3) quieto = false; }

    const [cx, cy, czO, cd, ci, cr] = est.c;
    const rr = cr * Math.PI / 180, ii = Math.min(86, ci) * Math.PI / 180;
    const mira = [cx, cy, czO];
    const ojo = [mira[0] + Math.sin(rr) * Math.cos(ii) * cd, mira[1] + Math.sin(ii) * cd, mira[2] + Math.cos(rr) * Math.cos(ii) * cd];
    const cam = mirar(ojo, mira);
    const vp = mult(perspectiva(fov, vw / vh, 0.8, 700), cam.m);
    const niebla = cd * 1.7 + 30;
    const malla = esc.malla(mira);

    // zonas del terreno, títulos y bloques
    const pr = new Float32Array(MAX_PARADAS * 4), pp = new Float32Array(MAX_PARADAS * 4);
    const np = Math.min(MAX_PARADAS, esc.zonas.length);
    for (let n = 0; n < np; n++) {
      // realce: la zona de la parada en la que estamos se dibuja con más tinta y con curvas de nivel
      const [x0, z0, x1, z1, forma, mg, realce = 0] = esc.zonas[n];
      const e = ESTILO[forma] || ESTILO.flujo;
      pr.set([x0, z0, x1, z1], n * 4); pp.set([FORMAS.indexOf(forma), Math.max(e[0] * 0.25, realce * Math.max(e[0], 0.5)), e[1] * (1 + 0.75 * realce), mg], n * 4);
    }
    const tr = new Float32Array(MAX_TITULOS * 4), ta = new Float32Array(MAX_TITULOS);
    const nt = Math.min(MAX_TITULOS, esc.titulos.length);
    for (let n = 0; n < nt; n++) { tr.set(esc.titulos[n], n * 4); ta[n] = esc.tA[n]; }
    const bl = new Float32Array(MAX_BLOQUES * 4), bh = new Float32Array(MAX_BLOQUES * 2);
    const nb = Math.min(MAX_BLOQUES, esc.bloques.length);
    for (let n = 0; n < nb; n++) { bl.set(esc.bloques[n].r, n * 4); bh.set([esc.bloques[n].h, esc.bloques[n].ocultar], n * 2); }

    // puntero sobre el suelo
    let objF = 0;
    if (pNdc && !reducir) {
      const th = Math.tan(fov / 2);
      const dir = [0, 1, 2].map((n) => -cam.atras[n] + pNdc[0] * th * (vw / vh) * cam.der[n] + pNdc[1] * th * cam.arr[n]);
      if (dir[1] < -1e-3) { const tt = (0.4 - ojo[1]) / dir[1]; cursorKm = [ojo[0] + dir[0] * tt, ojo[2] + dir[2] * tt]; objF = 1; }
    }
    fuerza += (objF - fuerza) * 0.06;

    gl.clearColor(PAPEL[0], PAPEL[1], PAPEL[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);

    const comunes = (P) => {
      gl.uniformMatrix4fv(P.u.uVP, false, vp);
      gl.uniform4f(P.u.uMalla, malla.cx, malla.cz, malla.ancho, malla.fondo);
      gl.uniform1f(P.u.uT, reducir ? 0 : seg);
      gl.uniform1f(P.u.uSubir, subir);
      gl.uniform1f(P.u.uRespira, reducir ? 0 : 1);
      gl.uniform1f(P.u.uEscH, esc.escH);
      gl.uniform1f(P.u.uAnchoHoja, esc.anchoHoja);
      gl.uniform4fv(P.u.uPR, pr);
      gl.uniform4fv(P.u.uPP, pp);
      gl.uniform1i(P.u.uNP, np);
      gl.uniform4fv(P.u.uTR, tr);
      gl.uniform1fv(P.u.uTA, ta);
      gl.uniform1i(P.u.uNT, nt);
      gl.uniform3f(P.u.uCursor, cursorKm[0], cursorKm[1], fuerza);
      gl.uniform1i(P.u.uAlt, 0);
      gl.uniform1i(P.u.uTit, 1);
      gl.uniform1i(P.u.uSil ?? null, 2);
      gl.uniform3fv(P.u.uCam, ojo);
      gl.uniform3fv(P.u.uTinta, TINTA);
      gl.uniform1f(P.u.uNiebla, niebla);
      gl.uniform4fv(P.u.uB, bl);
      gl.uniform2fv(P.u.uBH, bh);
      gl.uniform1i(P.u.uNB, nb);
      gl.uniform2fv(P.u.uMargen, esc.margen);
      gl.uniform1f(P.u.uLibre, modo === "hoja" ? 12 * (30 / vh) : 0.3);
    };

    gl.useProgram(PM.p);
    comunes(PM);
    gl.uniform3fv(PM.u.uPapel, PAPEL);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2, 4);
    gl.bindVertexArray(vaoMalla);
    gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_INT, 0);
    gl.disable(gl.POLYGON_OFFSET_FILL);

    gl.useProgram(PP.p);
    comunes(PP);
    gl.uniform3fv(PP.u.uRojo, ROJO);
    gl.uniform1f(PP.u.uPaso, malla.paso);
    const roja = -37.25 + 28.5 * (reducir ? 0.42 : 0.5 + 0.44 * Math.sin(seg * 0.16));
    gl.uniform1f(PP.u.uRojaZ, (Math.floor(roja / malla.paso) + 0.5) * malla.paso);
    gl.uniform1f(PP.u.uRojaA, esc.rojaA);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.bindVertexArray(vaoPerf);
    gl.drawElements(gl.LINE_STRIP, idxPerf.length, gl.UNSIGNED_INT, 0);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);

    esc.despues(vp, ojo, niebla);
    html.classList.add("lineas-listas");
    // con movimiento reducido se pinta una vez; si no, el campo sigue vivo
    if (!reducir || !quieto) pedir();
  }

  pedir();
})();
