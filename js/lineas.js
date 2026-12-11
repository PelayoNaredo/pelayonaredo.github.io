/*
 * La página vive dentro de un gráfico de líneas en 3D.
 * El contenido (.hoja) es una lámina tendida sobre el mismo suelo que dibujan las líneas: cada bloque
 * se coloca con la misma cámara que el campo (matrix3d), así que gira, se inclina y se acerca con él.
 * El relieve rodea los bloques: se hunde y se aparta a su alrededor, y cada sección o proyecto
 * (data-forma) le da forma al terreno que tiene alrededor.
 * Al principio la cámara mira las montañas desde lejos; al bajar, sobrevuela y cae sobre la lámina.
 * Formas: relieve (Picos de Europa reales: Terrain Tiles, AWS Open Data; SRTM/GMTED2010, USGS),
 * flujo, escalera, lente, calma, barra (Glassbar), codigo (PocketCode), luz (mod de luces), pantalla.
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
  const MAX_BLOQUES = 24, MAX_PARADAS = 14;
  const N_PERFILES = movil ? 260 : 420;
  const N_MUESTRAS = movil ? 150 : 280;
  const MX = movil ? 150 : 300, MZ = movil ? 200 : 260;

  // ---------- shaders ----------
  const ALTURA = `
  uniform sampler2D uAlt;
  uniform float uT, uSubir, uRespira, uEscH, uAnchoHoja;
  uniform vec4 uPR[${MAX_PARADAS}];
  uniform vec4 uPP[${MAX_PARADAS}];
  uniform highp int uNP;
  uniform vec3 uCursor;
  float azar(float n){ return fract(sin(n * 127.1) * 43758.5453); }
  float caja(vec2 q, vec2 c, vec2 m, float s){ vec2 d = abs(q - c) - m; return 1.0 - smoothstep(0.0, s, max(d.x, d.y)); }
  float sdCaja(vec2 p, vec4 r){
    vec2 c = 0.5 * (r.xy + r.zw), e = 0.5 * (r.zw - r.xy);
    vec2 d = abs(p - c) - e;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  }
  // uv: dentro del rectángulo de la parada; q: proporción de la hoja (x de 0 a 1 a lo ancho)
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
  // el terreno de cada punto: mezcla de las paradas que lo cubren, en el orden del documento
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
    h += uRespira * 0.03 * uEscH * sin(q0.x * 46.0 - uT * 1.3 + q0.y * 23.0) * sin(uT * 0.4 + q0.y * 5.0);
    float dc = distance(P, uCursor.xy) / max(uEscH, 0.3);
    h += uCursor.z * 0.3 * uEscH * exp(-dc * dc / 10.0) * sin(dc * 2.6 - uT * 3.2);
  }`;
  // bloques de contenido en el suelo (km): las líneas se apartan y el terreno se hunde a su alrededor
  const BLOQUES = `
  uniform vec4 uB[${MAX_BLOQUES}];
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
  float claro(vec2 P){
    float f = 1.0;
    for (int i = 0; i < ${MAX_BLOQUES}; i++) {
      if (i >= uNB) break;
      f = min(f, smoothstep(0.0, uMargen.y * 1.6, sdCaja(P, uB[i])));
    }
    return f;
  }`;
  const LIBRE = `
  uniform vec4 uB[${MAX_BLOQUES}];
  uniform highp int uNB;
  uniform float uLibre;
  float sdCaja(vec2 p, vec4 r){
    vec2 c = 0.5 * (r.xy + r.zw), e = 0.5 * (r.zw - r.xy);
    vec2 d = abs(p - c) - e;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  }
  float borde(vec2 uv){ vec2 b = min(uv, 1.0 - uv); return smoothstep(0.0, 0.06, min(b.x, b.y)); }
  // nada se dibuja encima del contenido
  float libre(vec2 P){
    float f = 1.0;
    for (int i = 0; i < ${MAX_BLOQUES}; i++) {
      if (i >= uNB) break;
      f *= smoothstep(-uLibre * 0.2, uLibre, sdCaja(P, uB[i]));
    }
    return f;
  }`;

  const VS = (desfase) => `#version 300 es
  precision highp float;
  in vec2 aUV;
  uniform mat4 uVP;
  uniform vec4 uMalla;
  ${ALTURA}
  ${BLOQUES}
  out float vAlt, vApriete, vRel, vCurv, vTono, vLinea;
  out vec2 vUV; out vec3 vPos;
  void main(){
    vec2 P = uMalla.xy + (aUV - 0.5) * uMalla.zw;
    vLinea = P.y;
    P = apartar(P, vApriete);
    float h; campo(P, h, vRel, vCurv, vTono);
    h *= claro(P);
    vec3 p = vec3(P.x, h * ${EXAG.toFixed(2)} + ${desfase}, P.y);
    vAlt = h; vUV = aUV; vPos = p;
    gl_Position = uVP * vec4(p, 1.0);
  }`;
  const FS_MALLA = `#version 300 es
  precision highp float;
  in float vAlt, vApriete, vRel, vCurv, vTono, vLinea;
  in vec2 vUV; in vec3 vPos;
  uniform vec3 uPapel, uTinta, uCam;
  uniform float uNiebla;
  out vec4 color;
  ${LIBRE}
  void main(){
    vec3 c = uPapel;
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
  void main(){
    float roja = (1.0 - step(uPaso * 0.5, abs(vLinea - uRojaZ))) * uRojaA * step(0.5, vRel);
    float niebla = smoothstep(uNiebla * 0.4, uNiebla, distance(vPos, uCam));
    // fuera de las montañas se dibuja una línea de cada dos
    float n = floor(vLinea / uPaso);
    float ralo = mix(1.0 - step(0.5, mod(n, 2.0)), 1.0, vRel);
    float a = mix(0.8 * vTono * mix(1.0, 1.4, 1.0 - vRel) * ralo * (1.0 - vApriete * 0.45), 1.0, roja)
            * borde(vUV) * (1.0 - niebla) * libre(vPos.xz);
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
  try { PM = programa(VS("0.0"), FS_MALLA); PP = programa(VS("0.012"), FS_PERFIL); }
  catch (e) { console.error(e); html.classList.add("sin-webgl"); return; }

  // la página entra en el gráfico solo si hay hoja y movimiento
  const tres = !!hoja && !reducir;
  if (tres) html.classList.add("tres");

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

  // ---------- alturas ----------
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
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, img.width, img.height, 0, gl.RED, gl.FLOAT, alt);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      tAlturas = performance.now();
      pedir();
    })
    .catch((e) => console.error(e));

  // ---------- medidas de la hoja (en píxeles de la hoja, sin transformar) ----------
  const SEL_BLOQUES = ".portadilla > *, .seccion__cabeza > *, .proyecto__cabeza, .proyecto__texto, .proyecto__media, .anteriores, .hitos, .herramientas, .fotos-portada, .fotos-pie, .contacto > *, .filtros, .galeria, .ficha-equipo, .lista-recientes, .modulo > *, .agp-portada > *, .pie .envoltura > *";
  const piezas = tres ? [...hoja.querySelectorAll("main .envoltura > *, :scope > .pie")] : [];
  const paradasEl = tres ? [...hoja.querySelectorAll("[data-forma]")] : [];
  const bloquesEl = tres ? [...hoja.querySelectorAll(SEL_BLOQUES)] : [];
  const extra = new Set();
  const medidas = new Map();
  let vw = 0, vh = 0, dpr = 1, s = 0.03, anchoKm = 48, heroLen = 0, hojaAlto = 0;
  const fov = (movil ? 56 : 36) * Math.PI / 180;

  function medir() {
    vw = innerWidth; vh = innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxPx = movil ? 1.8e6 : 4.2e6;
    if (vw * vh * dpr * dpr > maxPx) dpr = Math.sqrt(maxPx / (vw * vh));
    lienzo.width = Math.round(vw * dpr);
    lienzo.height = Math.round(vh * dpr);
    gl.viewport(0, 0, lienzo.width, lienzo.height);
    s = 30 / vh;                  // km por píxel de la hoja: una pantalla de alto son 30 km
    anchoKm = vw * s;
    if (!tres) return;
    heroLen = portada ? vh : 0;
    html.classList.add("midiendo");
    medidas.clear();
    for (const el of [...piezas, ...paradasEl, ...bloquesEl, ...extra]) {
      const r = el.getBoundingClientRect();
      medidas.set(el, [r.left, r.top, r.width, r.height]);
    }
    hojaAlto = hoja.offsetHeight;
    html.classList.remove("midiendo");
    document.body.style.height = Math.round(heroLen + hojaAlto) + "px";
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
  // sitio.js lee de aquí dónde está cada bloque en la hoja
  if (tres) {
    window.__tres = {
      heroLen: () => heroLen,
      arriba: (el) => heroLen + medida(el)[1],
      registrar: (els) => { els.forEach((e) => extra.add(e)); medir(); },
    };
  }

  // ---------- puntero ----------
  let pNdc = null, fuerza = 0, cursorKm = [0, 0];
  addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    pNdc = [(e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2];
    pedir();
  }, { passive: true });
  document.addEventListener("pointerleave", () => { pNdc = null; });

  // ---------- bucle ----------
  let t0 = performance.now(), enCurso = false;
  function pedir() { if (!enCurso && !document.hidden) { enCurso = true; requestAnimationFrame(bucle); } }
  document.addEventListener("visibilitychange", pedir);
  addEventListener("scroll", pedir, { passive: true });
  addEventListener("resize", () => { medir(); pedir(); });

  const PAPEL = [0.933, 0.941, 0.922], TINTA = [0.106, 0.129, 0.118], ROJO = [0.812, 0.165, 0.122];
  const suave = (t) => t * t * (3 - 2 * t);
  const limitar = (t) => Math.min(1, Math.max(0, t));
  const mezclar = (a, b, t) => a + (b - a) * t;
  // cámara: [objetivo x, altura del objetivo, distancia, inclinación, rumbo]
  const est = { z: null, c: null, px: 0, py: 0 };

  function bucle(ahora) {
    enCurso = false;
    if (document.hidden) return;
    const seg = (ahora - t0) / 1000;
    const subir = reducir ? 1 : tAlturas < 0 ? 0 : Math.min(1, Math.max(0, ((ahora - tAlturas) / 1000 - 0.1) / 3.4));
    const y = tres ? scrollY : 0;

    // dónde mira la cámara: el centro de la pantalla en la hoja
    const centro = y - heroLen + vh / 2;
    const zObj = centro * s;
    est.z = est.z === null || reducir ? zObj : est.z + (zObj - est.z) * 0.32;

    // de las montañas (portada) a leer encima de la hoja
    const t = !tres ? (portada ? 0 : 1) : heroLen ? suave(limitar(y / (heroLen * 0.95))) : 1;
    const leerI = movil ? 78 : 68, leerK = movil ? 0.9 : 0.74;
    const dLeer = (vh * s) / (2 * Math.tan(fov / 2) * leerK);
    const dHero = 31 * (movil ? 1.15 : 1);
    let tx = mezclar(2, 0, t), ty = mezclar(1.8 * EXAG * 0.5, 0, t);
    let dist = Math.exp(mezclar(Math.log(dHero), Math.log(dLeer), t));
    let incl = mezclar(21, leerI, t), rumbo = mezclar(-12, -4, t);

    if (tres) {
      // al cruzar de una parada a otra la cámara se levanta, gira y se aleja; dentro de un proyecto se acerca
      let a = 0, signo = 1;
      paradasEl.forEach((el, n) => {
        const r = medidas.get(el); if (!r) return;
        const x = Math.abs(centro - r[1]) / (vh * 0.55);
        if (x < 1) { const b = (1 - x * x) ** 2; if (b > a) { a = b; signo = n % 2 ? 1 : -1; } }
        if (PROYECTOS.has(el.dataset.forma)) {
          const q = (centro - r[1]) / r[3];
          if (q > 0 && q < 1) { const b = Math.sin(Math.PI * q); dist *= 1 - 0.07 * b * t; incl += 5 * b * t; }
        }
      });
      a *= t;
      const fuerte = movil ? 0.5 : 1;
      incl -= a * 30 * fuerte; rumbo += a * 28 * signo * fuerte; dist *= 1 + a * 0.55 * fuerte; tx += a * signo * 0.12 * anchoKm * fuerte;
      // el puntero inclina un poco el mundo
      est.px += ((pNdc ? pNdc[0] : 0) - est.px) * 0.05;
      est.py += ((pNdc ? pNdc[1] : 0) - est.py) * 0.05;
      rumbo += est.px * 4 + (reducir ? 0 : Math.sin(seg * 0.12) * 1.5); incl -= est.py * 3;
    }
    // entrada al cargar, solo en la portada
    const entrada = reducir ? 0 : Math.pow(1 - Math.min(seg / 4.2, 1), 3) * (1 - t);
    rumbo += -entrada * 40 + (1 - t) * (reducir ? 0 : Math.sin(seg * 0.09) * 10 + seg * 0.8);
    incl += entrada * 14; dist *= 1 + entrada * 0.35;

    const obj = [tx, ty, dist, incl, rumbo];
    let quieto = true;
    if (!est.c || reducir) est.c = obj.slice();
    else for (let n = 0; n < 5; n++) { const d = obj[n] - est.c[n]; est.c[n] += d * 0.09; if (Math.abs(d) > 1e-3) quieto = false; }
    if (Math.abs(zObj - est.z) > 1e-3) quieto = false;

    const [cx, cy, cd, ci, cr] = est.c;
    const rr = cr * Math.PI / 180, ii = Math.min(86, ci) * Math.PI / 180;
    const mira = [cx, cy, est.z];
    const ojo = [mira[0] + Math.sin(rr) * Math.cos(ii) * cd, mira[1] + Math.sin(ii) * cd, mira[2] + Math.cos(rr) * Math.cos(ii) * cd];
    const cam = mirar(ojo, mira);
    const vp = mult(perspectiva(fov, vw / vh, 0.3, 600), cam.m);
    const niebla = cd * 1.7 + 30;

    // ---- la hoja: cada pieza se coloca en el suelo con la misma cámara ----
    if (tres) {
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
    }

    // ---- paradas: qué forma tiene el terreno en cada zona ----
    const pr = new Float32Array(MAX_PARADAS * 4), pp = new Float32Array(MAX_PARADAS * 4);
    let np = 0;
    const parada = (rect, forma, margen) => {
      if (np >= MAX_PARADAS) return;
      const e = ESTILO[forma];
      pr.set(rect, np * 4); pp.set([FORMAS.indexOf(forma), e[0], e[1], margen], np * 4); np++;
    };
    // las montañas quedan al norte de la hoja, donde mira la cámara al cargar
    if (portada) parada([-25, -37.25, 25, -8.75], "relieve", 3);
    if (tres) {
      for (const el of paradasEl) {
        if (el === portada) continue;
        const r = medidas.get(el); if (!r) continue;
        parada([(r[0] - vw / 2) * s, r[1] * s, (r[0] + r[2] - vw / 2) * s, (r[1] + r[3]) * s], el.dataset.forma, 70 * s);
      }
    } else if (!portada) {
      parada([-60, est.z - 80, 60, est.z + 40], document.querySelector("[data-forma]")?.dataset.forma || "flujo", 2);
    }

    // ---- bloques visibles: el relieve se aparta y se hunde a su alrededor ----
    const bloques = new Float32Array(MAX_BLOQUES * 4);
    let nb = 0;
    if (tres) {
      for (const el of bloquesEl) {
        if (nb >= MAX_BLOQUES) break;
        const r = medidas.get(el); if (!r || r[2] < 2 || r[3] < 2) continue;
        if (r[1] > centro + vh * 1.6 || r[1] + r[3] < centro - vh * 2.6) continue;
        const e = el.__e ?? 1;
        if (e < 0.02) continue;
        const q = 1 - e, w = r[2], h = r[3];
        const [iz, de, ar, ab] = el.__medio ? [q * 0.42 * w, q * 0.42 * w, q * 0.22 * h, q * 0.76 * h] : [q * 0.32 * w, q * 0.32 * w, q * 0.5 * h, q * 0.5 * h];
        bloques.set([(r[0] + iz - 6 - vw / 2) * s, (r[1] + ar - 6) * s, (r[0] + w - de + 6 - vw / 2) * s, (r[1] + h - ab + 6) * s], nb * 4);
        nb++;
      }
    }
    const margen = (movil ? [36, 44] : [110, 56]).map((v) => v * s);

    // ---- malla que sigue a la cámara, con las líneas fijas al mundo ----
    const fondo = 4.6 * vh * s;
    const paso = fondo / N_PERFILES;
    const cz = Math.round((est.z - 1.1 * vh * s) / paso) * paso;
    const anchoMalla = Math.max(2.8 * anchoKm, fondo * (movil ? 0.6 : 1));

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
      gl.uniform4f(P.u.uMalla, 0, cz, anchoMalla, fondo);
      gl.uniform1f(P.u.uT, reducir ? 0 : seg);
      gl.uniform1f(P.u.uSubir, subir);
      gl.uniform1f(P.u.uRespira, reducir ? 0 : 1);
      gl.uniform1f(P.u.uEscH, Math.min(1, anchoKm / 48));
      gl.uniform1f(P.u.uAnchoHoja, anchoKm);
      gl.uniform4fv(P.u.uPR, pr);
      gl.uniform4fv(P.u.uPP, pp);
      gl.uniform1i(P.u.uNP, np);
      gl.uniform3f(P.u.uCursor, cursorKm[0], cursorKm[1], fuerza);
      gl.uniform1i(P.u.uAlt, 0);
      gl.uniform3fv(P.u.uCam, ojo);
      gl.uniform3fv(P.u.uTinta, TINTA);
      gl.uniform1f(P.u.uNiebla, niebla);
      gl.uniform4fv(P.u.uB, bloques);
      gl.uniform1i(P.u.uNB, nb);
      gl.uniform2fv(P.u.uMargen, margen);
      gl.uniform1f(P.u.uLibre, 12 * s);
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
    gl.uniform1f(PP.u.uPaso, paso);
    const roja = -37.25 + 28.5 * (reducir ? 0.42 : 0.5 + 0.44 * Math.sin(seg * 0.16));
    gl.uniform1f(PP.u.uRojaZ, (Math.floor(roja / paso) + 0.5) * paso);
    gl.uniform1f(PP.u.uRojaA, Math.max(0, (1 - t) * 1.4 - 0.4));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.bindVertexArray(vaoPerf);
    gl.drawElements(gl.LINE_STRIP, idxPerf.length, gl.UNSIGNED_INT, 0);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);

    html.classList.add("lineas-listas");
    // con movimiento reducido se pinta una vez; si no, el campo sigue vivo
    if (!reducir || !quieto) pedir();
  }

  // ---------- enlaces internos y foco: la hoja no se desplaza sola, se lleva la cámara ----------
  if (tres) {
    const ir = (el, comportamiento) => scrollTo({ top: Math.max(0, heroLen + medida(el)[1] - 96), behavior: comportamiento || "smooth" });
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
      const yEl = heroLen + medida(e.target)[1];
      if (yEl < scrollY + 90 || yEl > scrollY + vh - 120) scrollTo({ top: yEl - vh * 0.4, behavior: "instant" });
    });
    new ResizeObserver(() => { medir(); pedir(); }).observe(hoja);
    addEventListener("load", () => {
      medir();
      const el = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (el && hoja.contains(el)) ir(el, "instant");
      pedir();
    });
  }

  medir();
  pedir();
})();
