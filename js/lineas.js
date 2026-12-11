/*
 * Un campo de líneas detrás de toda la página. Cada sección y cada proyecto le dan una forma
 * (data-forma) y un encuadre; al bajar, las formas se funden y la cámara gira y se desplaza.
 * Las líneas se apartan alrededor de los bloques de contenido visibles, como agua alrededor de piedras.
 * Formas: relieve (Picos de Europa reales: Terrain Tiles, AWS Open Data; SRTM/GMTED2010, USGS),
 * flujo, escalera, lente, calma, barra (Glassbar), codigo (PocketCode), luz (mod de luces), pantalla.
 * El mapa de alturas va en un PNG: metros = R * 256 + G.
 */
(() => {
  "use strict";

  const lienzo = document.querySelector(".lineas");
  if (!lienzo) return;
  const secciones = [...document.querySelectorAll("[data-forma]")];
  const raiz = lienzo.dataset.alturas;
  const elementos = [...document.querySelectorAll(".portada__texto, .portadilla > *, .seccion__cabeza > *, .proyecto__cabeza, .proyecto__texto, .proyecto__media, .anteriores, .hitos, .herramientas, .fotos-portada, .fotos-pie, .contacto > *, .filtros, .galeria, .ficha-equipo, .lista-recientes, .modulo > *, .pie .envoltura > *, .portada__bajar")];

  const reducir = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const movil = matchMedia("(max-width: 760px)").matches;
  const gl = lienzo.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
  if (!gl) { document.documentElement.classList.add("sin-webgl"); return; }

  const W = 50, H = 28.5;           // mundo en km
  const EXAG = 2.4;
  const N_PERFILES = movil ? 62 : 112;
  const N_MUESTRAS = movil ? 200 : 380;
  const FORMAS = ["relieve", "flujo", "escalera", "lente", "calma", "barra", "codigo", "luz", "pantalla"];
  const MAX_BLOQUES = 24;

  // ---------- shaders ----------
  const ALTURA = `
  uniform sampler2D uAlt;
  uniform float uT, uSubir, uRespira;
  uniform float uF[9];
  uniform vec3 uCursor;
  uniform vec2 uMedio;
  float azar(float n){ return fract(sin(n * 127.1) * 43758.5453); }
  float caja(vec2 q, vec2 c, vec2 m, float s){ vec2 d = abs(q - c) - m; return 1.0 - smoothstep(0.0, s, max(d.x, d.y)); }
  float alturaKm(vec2 uv){
    vec2 p = (uv - 0.5) * uMedio * 2.0;
    float h = 0.0;
    // relieve, levantándose en cascada al cargar
    if (uF[0] > 0.001) {
      float r = clamp(uSubir * 1.8 - (1.0 - uv.y) * 0.8, 0.0, 1.0);
      r = r * r * (3.0 - 2.0 * r);
      float plano = 0.12 * sin(uv.x * 21.0 + uT * 0.9 + uv.y * 7.0) * sin(uv.y * 9.0 - uT * 0.5);
      h += mix(plano, texture(uAlt, uv).r, r) * uF[0];
    }
    // flujo: ondas largas que se cruzan
    if (uF[1] > 0.001) h += uF[1] * (0.6 + 0.62 * sin(uv.x * 5.5 + uT * 0.35 + 1.6 * sin(uv.y * 4.0 + uT * 0.22))
                + 0.18 * sin(uv.y * 13.0 - uT * 0.5 + uv.x * 3.0));
    // escalera: cinco tramos que suben hacia el este
    if (uF[2] > 0.001) {
      float e = uv.x * 5.0;
      h += uF[2] * (0.15 + (floor(e) + smoothstep(0.62, 0.98, fract(e))) * 0.38 + 0.05 * sin(uv.y * 18.0 + uT * 0.6));
    }
    // lente: anillos que salen del centro
    if (uF[3] > 0.001) {
      float d = length(p * vec2(1.0, 1.45));
      h += uF[3] * (0.9 * exp(-d * d / 60.0) + 0.22 * sin(d * 1.05 - uT * 1.1) * exp(-d * 0.045));
    }
    // calma
    if (uF[4] > 0.001) h += uF[4] * (0.2 + 0.1 * sin(uv.x * 7.0 - uT * 0.6) * exp(-pow((uv.y - 0.55) * 4.0, 2.0)));
    // barra (Glassbar): una barra arriba, la isla que respira en el centro y widgets debajo
    if (uF[5] > 0.001) {
      float barra = caja(uv, vec2(0.5, 0.24), vec2(0.4, 0.018), 0.012);
      float isla = caja(uv, vec2(0.5, 0.24), vec2(0.05 + 0.025 * sin(uT * 0.9), 0.035), 0.02);
      float w = 0.0;
      for (int i = 0; i < 4; i++) w = max(w, caja(uv, vec2(0.2 + 0.2 * float(i), 0.6), vec2(0.075, 0.13 + 0.02 * sin(uT * 0.7 + float(i))), 0.015));
      h += uF[5] * (0.12 + 0.35 * barra + 0.5 * isla + 0.32 * w);
    }
    // código (PocketCode): renglones con sangría que se van escribiendo
    if (uF[6] > 0.001) {
      float filas = 13.0;
      float y = (uv.y - 0.12) / 0.76 * filas;
      float fila = floor(y);
      float dentro = step(0.0, y) * step(y, filas) * smoothstep(0.12, 0.22, fract(y)) * (1.0 - smoothstep(0.78, 0.88, fract(y)));
      float sangria = 0.14 + floor(azar(fila) * 3.0) * 0.06;
      float largo = (0.12 + azar(fila + 7.3) * 0.5) * clamp(mod(uT * 0.9, filas + 5.0) - fila, 0.0, 1.0);
      float trazo = smoothstep(sangria - 0.01, sangria, uv.x) * (1.0 - smoothstep(sangria + largo, sangria + largo + 0.01, uv.x));
      h += uF[6] * (0.1 + 0.42 * trazo * dentro);
    }
    // luz (Luces y sombras): tres focos que se mueven
    if (uF[7] > 0.001) {
      float l = 0.0;
      for (int i = 0; i < 3; i++) {
        float k = float(i);
        vec2 c = vec2(0.5 + 0.28 * sin(uT * 0.31 + k * 2.1), 0.5 + 0.26 * cos(uT * 0.23 + k * 1.7));
        vec2 q = (uv - c) * uMedio * 2.0 / 7.0;
        l += exp(-dot(q, q));
      }
      h += uF[7] * (0.1 + 0.75 * l);
    }
    // pantalla (NanamiTV y AGP): un marco con la imagen corriendo dentro
    if (uF[8] > 0.001) {
      vec2 q = abs(uv - vec2(0.5, 0.46));
      float m = max(q.x / 0.3, q.y / 0.26);
      float marco = 1.0 - smoothstep(0.0, 0.05, abs(m - 1.0));
      float dentro = 1.0 - smoothstep(0.95, 1.0, m);
      h += uF[8] * (0.12 + 0.6 * marco + dentro * 0.07 * sin(uv.y * 70.0 - uT * 2.0));
    }
    h += uRespira * 0.03 * sin(uv.x * 46.0 - uT * 1.3 + uv.y * 23.0) * sin(uT * 0.4 + uv.y * 5.0);
    float dc = distance(p, uCursor.xy);
    h += uCursor.z * 0.3 * exp(-dc * dc / 10.0) * sin(dc * 2.6 - uT * 3.2);
    return h;
  }`;
  // Bloques de contenido en coordenadas de pantalla (NDC): las líneas se apartan a su alrededor
  const BLOQUES = `
  uniform vec4 uB[${MAX_BLOQUES}];
  uniform highp int uNB;
  uniform vec2 uMargen;
  vec4 apartar(vec4 c, out float apriete){
    apriete = 0.0;
    if (c.w <= 0.0) return c;
    vec2 n = c.xy / c.w;
    for (int i = 0; i < ${MAX_BLOQUES}; i++) {
      if (i >= uNB) break;
      vec4 b = uB[i];
      float wx = smoothstep(b.x - uMargen.x, b.x, n.x) * (1.0 - smoothstep(b.z, b.z + uMargen.x, n.x));
      if (wx <= 0.0) continue;
      float cy = 0.5 * (b.y + b.w), hy = 0.5 * (b.w - b.y);
      float d = n.y - cy, ad = abs(d), lim = hy + uMargen.y;
      if (ad >= lim) continue;
      float r = uMargen.y / lim;
      float nd = (d >= 0.0 ? 1.0 : -1.0) * (hy + ad * r);
      n.y = mix(n.y, cy + nd, wx);
      apriete = max(apriete, wx * (1.0 - r));
    }
    return vec4(n * c.w, c.zw);
  }`;
  const BORDE = `
  uniform vec4 uB[${MAX_BLOQUES}];
  uniform highp int uNB;
  uniform vec2 uTam;
  float borde(vec2 uv){ vec2 b = min(uv, 1.0 - uv) * uMedio * 2.0; return smoothstep(0.0, 6.5, min(b.x, b.y)); }
  // nada se dibuja encima del contenido
  float libre(){
    vec2 n = gl_FragCoord.xy / uTam * 2.0 - 1.0;
    float f = 1.0;
    for (int i = 0; i < ${MAX_BLOQUES}; i++) {
      if (i >= uNB) break;
      vec2 dd = max(uB[i].xy - n, n - uB[i].zw) * uTam * 0.5;
      f *= smoothstep(-2.0, 14.0, max(dd.x, dd.y));
    }
    return f;
  }`;

  const VS = (desfase) => `#version 300 es
  precision highp float;
  in vec2 aUV;
  uniform mat4 uVP;
  ${ALTURA}
  ${BLOQUES}
  out float vAlt; out vec2 vUV; out vec3 vPos; out float vApriete;
  void main(){
    float h = alturaKm(aUV);
    vec3 p = vec3((aUV.x - 0.5) * uMedio.x * 2.0, h * ${EXAG.toFixed(2)} + ${desfase}, (aUV.y - 0.5) * uMedio.y * 2.0);
    vAlt = h; vUV = aUV; vPos = p;
    gl_Position = apartar(uVP * vec4(p, 1.0), vApriete);
  }`;
  const FS_MALLA = `#version 300 es
  precision highp float;
  in float vAlt; in vec2 vUV; in vec3 vPos; in float vApriete;
  uniform vec3 uPapel, uTinta, uCam;
  uniform float uCurvas, uNiebla, uTono;
  uniform vec2 uMedio;
  out vec4 color;
  ${BORDE}
  void main(){
    vec3 c = uPapel;
    if (uCurvas > 0.001) {
      float k = vAlt / 0.1;
      float d = abs(fract(k - 0.5) - 0.5) / max(fwidth(k), 1e-4);
      float kd = vAlt / 0.5;
      float dd = abs(fract(kd - 0.5) - 0.5) / max(fwidth(kd), 1e-4);
      float l = max((1.0 - smoothstep(0.3, 1.0, d)) * 0.55, (1.0 - smoothstep(0.6, 1.5, dd)) * 0.9);
      float niebla = smoothstep(uNiebla * 0.4, uNiebla, distance(vPos, uCam));
      c = mix(c, uTinta, l * uCurvas * uTono * borde(vUV) * libre() * (1.0 - vApriete * 0.6) * (1.0 - niebla));
    }
    color = vec4(c, 1.0);
  }`;
  const FS_PERFIL = `#version 300 es
  precision highp float;
  in float vAlt; in vec2 vUV; in vec3 vPos; in float vApriete;
  uniform vec3 uTinta, uRojo, uCam;
  uniform float uPerfiles, uRoja, uPaso, uNiebla, uTono, uRojaA;
  uniform vec2 uMedio;
  out vec4 color;
  ${BORDE}
  void main(){
    float roja = (1.0 - step(uPaso * 0.5, abs(vUV.y - uRoja))) * uRojaA;
    float niebla = smoothstep(uNiebla * 0.4, uNiebla, distance(vPos, uCam));
    // fuera de la portada se dibuja una de cada tres líneas: menos trama detrás del texto
    float n = floor(vUV.y / uPaso);
    float ralo = mix(1.0 - step(0.5, mod(n, 3.0)), 1.0, uRojaA);
    // donde las líneas se aprietan contra un bloque, se aclaran un poco
    float a = mix(0.8 * uTono * mix(1.0, 1.4, 1.0 - uRojaA) * ralo * (1.0 - vApriete * 0.45), 1.0, roja)
            * uPerfiles * borde(vUV) * (1.0 - niebla) * libre();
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
  catch (e) { console.error(e); document.documentElement.classList.add("sin-webgl"); return; }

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
  const MX = movil ? 180 : 340, MZ = movil ? 104 : 196;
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
  const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  const uvPerf = new Float32Array(N_PERFILES * (N_MUESTRAS - 1) * 4);
  let j = 0;
  for (let l = 0; l < N_PERFILES; l++) {
    const v = (l + 0.5) / N_PERFILES;
    for (let s = 0; s < N_MUESTRAS - 1; s++) {
      uvPerf[j++] = s / (N_MUESTRAS - 1); uvPerf[j++] = v;
      uvPerf[j++] = (s + 1) / (N_MUESTRAS - 1); uvPerf[j++] = v;
    }
  }
  const vaoPerf = gl.createVertexArray();
  gl.bindVertexArray(vaoPerf);
  atributo(uvPerf, PP);
  gl.bindVertexArray(null);

  // ---------- alturas ----------
  let listo = false;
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
      listo = true;
      medir();
      document.documentElement.classList.add("lineas-listas");
      t0 = performance.now();
      pedir();
    })
    .catch((e) => { console.error(e); document.documentElement.classList.add("sin-webgl"); });

  // ---------- tamaño ----------
  let ancho = 0, alto = 0, dpr = 1;
  const fov = (movil ? 56 : 36) * Math.PI / 180;
  function medir() {
    ancho = innerWidth; alto = innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxPx = movil ? 1.8e6 : 4.2e6;
    if (ancho * alto * dpr * dpr > maxPx) dpr = Math.sqrt(maxPx / (ancho * alto));
    lienzo.width = Math.round(ancho * dpr);
    lienzo.height = Math.round(alto * dpr);
    gl.viewport(0, 0, lienzo.width, lienzo.height);
  }
  addEventListener("resize", () => { if (listo) { medir(); pedir(); } });

  // ---------- encuadres por forma ----------
  // [objetivo x, objetivo z, altura del objetivo, distancia, inclinación, rumbo, perfiles, curvas, tono]
  const ENCUADRE = {
    relieve:  [2, 8, 1.8, 31, 21, -12, 1, 0, 1],
    flujo:    [4, 2, 1.2, 30, 28, 18, 1, 0, 0.34],
    escalera: [0, 0, 2.6, 36, 11, -4, 1, 0.6, 0.4],
    lente:    [0, 0, 1.0, 34, 62, 200, 0.6, 0.7, 0.36],
    calma:    [0, 2, 0.4, 30, 22, 330, 1, 0, 0.38],
    barra:    [0, -2, 0.6, 30, 50, 8, 1, 0, 0.4],
    codigo:   [-2, 0, 0.4, 27, 58, -6, 1, 0, 0.42],
    luz:      [0, 0, 0.8, 30, 38, 40, 1, 0.5, 0.38],
    pantalla: [0, 1, 0.6, 31, 30, -14, 1, 0, 0.4],
  };
  // forma de cada sección y peso relativo según su distancia al centro de la pantalla
  // cuánto se acerca la cámara dentro de cada sección: nada en los bordes, el máximo en el centro
  const PROYECTOS = new Set(["barra", "codigo", "luz", "pantalla"]);
  function buceo(s) {
    if (s.classList.contains("portada")) { const h = s.__h || 0; return 0.6 * h * h * (3 - 2 * h); }
    const r = s.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, (innerHeight * 0.5 - r.top) / r.height));
    return (PROYECTOS.has(s.dataset.forma) ? 0.42 : 0.22) * Math.sin(Math.PI * p);
  }
  function mezcla() {
    const centro = innerHeight * 0.5, banda = innerHeight * 0.4;
    // la más interior que contiene el centro (un proyecto dentro de su sección)
    let i = -1;
    secciones.forEach((s, k) => { const r = s.getBoundingClientRect(); if (r.top <= centro && r.bottom > centro) i = k; });
    if (i < 0) i = secciones[0].getBoundingClientRect().top > centro ? 0 : secciones.length - 1;
    const r = secciones[i].getBoundingClientRect();
    const arriba = centro - r.top, abajo = r.bottom - centro;
    const vecino = arriba < abajo ? i - 1 : i + 1;
    if (vecino < 0 || vecino >= secciones.length) return [[secciones[i].dataset.forma, 1, buceo(secciones[i])]];
    const t = 0.5 * (1 - Math.min(1, Math.min(arriba, abajo) / banda));
    return [[secciones[i].dataset.forma, 1 - t, buceo(secciones[i])], [secciones[vecino].dataset.forma, t, buceo(secciones[vecino])]];
  }

  // ---------- puntero ----------
  let pNdc = null, fuerza = 0, cursorKm = [0, 0];
  addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    pNdc = [(e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2];
  }, { passive: true });
  document.addEventListener("pointerleave", () => { pNdc = null; });

  // ---------- bucle ----------
  let t0 = performance.now(), enCurso = false;
  const est = { f: FORMAS.map((f, i) => (i === 0 ? 1 : 0)), c: ENCUADRE.relieve.slice() };
  function pedir() { if (listo && !enCurso && !document.hidden) { enCurso = true; requestAnimationFrame(bucle); } }
  document.addEventListener("visibilitychange", pedir);
  addEventListener("scroll", pedir, { passive: true });

  const PAPEL = [0.933, 0.941, 0.922], TINTA = [0.106, 0.129, 0.118], ROJO = [0.812, 0.165, 0.122];

  function bucle(ahora) {
    enCurso = false;
    if (document.hidden) return;
    const seg = (ahora - t0) / 1000;
    const subir = reducir ? 1 : Math.min(1, Math.max(0, (seg - 0.2) / 3.4));

    // objetivo: mezcla de las dos secciones más cercanas
    const obj = { f: FORMAS.map(() => 0), c: new Array(9).fill(0) };
    let acercar = 0;
    for (const [forma, peso, b] of mezcla()) {
      obj.f[FORMAS.indexOf(forma)] += peso;
      const e = ENCUADRE[forma];
      for (let n = 0; n < 9; n++) obj.c[n] += e[n] * peso;
      acercar += b * peso;
    }
    if (!reducir) {
      // acercarse: menos distancia, más picado y un giro; además la página entera gira al bajar
      obj.c[3] *= 1 - acercar;
      obj.c[4] += acercar * 34;
      obj.c[5] += acercar * 50 + (scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)) * 150;
    }
    const v = reducir ? 1 : 0.06;
    let quieto = true;
    for (let n = 0; n < FORMAS.length; n++) { const dlt = obj.f[n] - est.f[n]; est.f[n] += dlt * v; if (Math.abs(dlt) > 1e-3) quieto = false; }
    for (let n = 0; n < 9; n++) { const dlt = obj.c[n] - est.c[n]; est.c[n] += dlt * v; if (Math.abs(dlt) > 1e-3) quieto = false; }

    const [tx, tz, ty, dist0, incl0, rumbo0, perfiles, curvas, tono] = est.c;
    const entrada = reducir ? 0 : Math.pow(1 - Math.min(seg / 4.2, 1), 3);
    const deriva = reducir ? 0 : Math.sin(seg * 0.09) * 10 + seg * 0.8;
    const rumbo = (rumbo0 + deriva - entrada * 40) * Math.PI / 180;
    const incl = Math.min(87, incl0 + entrada * 14) * Math.PI / 180;
    const dist = dist0 * (1 + entrada * 0.35) * (movil ? 1.15 : 1);
    const mira = [tx, ty * EXAG * 0.5, tz];
    const ojo = [mira[0] + Math.sin(rumbo) * Math.cos(incl) * dist, mira[1] + Math.sin(incl) * dist, mira[2] + Math.cos(rumbo) * Math.cos(incl) * dist];
    const cam = mirar(ojo, mira);
    const vp = mult(perspectiva(fov, ancho / alto, 0.3, 400), cam.m);
    const niebla = dist * 1.7 + 16;

    let objF = 0;
    if (pNdc && !reducir) {
      const th = Math.tan(fov / 2);
      const dir = [0, 1, 2].map((n) => -cam.atras[n] + pNdc[0] * th * (ancho / alto) * cam.der[n] + pNdc[1] * th * cam.arr[n]);
      if (dir[1] < -1e-3) {
        const t = (EXAG - ojo[1]) / dir[1];
        cursorKm = [ojo[0] + dir[0] * t, ojo[2] + dir[2] * t];
        objF = 1;
      }
    }
    fuerza += (objF - fuerza) * 0.06;

    // bloques de contenido visibles, en NDC: las líneas fluyen a su alrededor
    const bloques = new Float32Array(MAX_BLOQUES * 4);
    let nb = 0;
    for (const el of elementos) {
      if (nb >= MAX_BLOQUES) break;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < -80 || r.top > alto + 80) continue;
      // el hueco se abre desde el centro a la vez que el bloque aparece
      const e = el.__e ?? 1;
      if (e < 0.02) continue;
      // las imágenes brotan de un punto en su cuarto superior; los textos, de su línea media
      const q = 1 - e, w = r.width, hh = r.height;
      const [iz, de, ar, ab] = el.__medio
        ? [q * 0.42 * w, q * 0.42 * w, q * 0.22 * hh, q * 0.76 * hh]
        : [q * 0.32 * w, q * 0.32 * w, q * 0.5 * hh, q * 0.5 * hh];
      bloques.set([(r.left + iz - 6) / ancho * 2 - 1, 1 - (r.bottom - ab + 6) / alto * 2, (r.right - de + 6) / ancho * 2 - 1, 1 - (r.top + ar - 6) / alto * 2], nb * 4);
      nb++;
    }
    const margen = movil ? [36 / ancho * 2, 44 / alto * 2] : [130 / ancho * 2, 64 / alto * 2];

    gl.clearColor(PAPEL[0], PAPEL[1], PAPEL[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);

    const comunes = (P) => {
      gl.uniformMatrix4fv(P.u.uVP, false, vp);
      gl.uniform1f(P.u.uT, reducir ? 0 : seg);
      gl.uniform1f(P.u.uSubir, subir);
      gl.uniform1f(P.u.uRespira, reducir ? 0 : 1);
      gl.uniform1fv(P.u.uF, est.f);
      gl.uniform3f(P.u.uCursor, cursorKm[0], cursorKm[1], fuerza);
      gl.uniform2f(P.u.uMedio, W / 2, H / 2);
      gl.uniform1i(P.u.uAlt, 0);
      gl.uniform3fv(P.u.uCam, ojo);
      gl.uniform3fv(P.u.uTinta, TINTA);
      gl.uniform1f(P.u.uNiebla, niebla);
      gl.uniform1f(P.u.uTono, movil ? tono * (0.55 + 0.45 * est.f[0]) : tono);
      gl.uniform4fv(P.u.uB, bloques);
      gl.uniform1i(P.u.uNB, nb);
      gl.uniform2fv(P.u.uMargen, margen);
      gl.uniform2f(P.u.uTam, lienzo.width, lienzo.height);
    };

    gl.useProgram(PM.p);
    comunes(PM);
    gl.uniform3fv(PM.u.uPapel, PAPEL);
    gl.uniform1f(PM.u.uCurvas, curvas);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2, 4);
    gl.bindVertexArray(vaoMalla);
    gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_INT, 0);
    gl.disable(gl.POLYGON_OFFSET_FILL);

    if (perfiles > 0.01) {
      gl.useProgram(PP.p);
      comunes(PP);
      gl.uniform3fv(PP.u.uRojo, ROJO);
      gl.uniform1f(PP.u.uPerfiles, perfiles);
      gl.uniform1f(PP.u.uRojaA, Math.max(0, est.f[0] * 1.4 - 0.4));
      gl.uniform1f(PP.u.uPaso, 1 / N_PERFILES);
      const roja = reducir ? 0.42 : 0.5 + 0.44 * Math.sin(seg * 0.16);
      gl.uniform1f(PP.u.uRoja, (Math.floor(roja * N_PERFILES) + 0.5) / N_PERFILES);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.bindVertexArray(vaoPerf);
      gl.drawArrays(gl.LINES, 0, uvPerf.length / 2);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);

    if (!(reducir && quieto)) pedir();
  }
})();
