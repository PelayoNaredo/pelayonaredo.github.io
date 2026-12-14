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
  // con Lenis activo (sitio.js) se desplaza a través de él, para no pelear con su inercia
  const irY = (top, comportamiento) => { const l = window.__lenis; if (l) l.scrollTo(top, { immediate: comportamiento === "instant", force: true }); else scrollTo({ top, behavior: comportamiento || "smooth" }); };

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

  // ---------- shaders ----------
  const SDCAJA = `
  float sdCaja(vec2 p, vec4 r){
    vec2 c = 0.5 * (r.xy + r.zw), e = 0.5 * (r.zw - r.xy);
    vec2 d = abs(p - c) - e;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  }`;
  const ALTURA = `
  uniform sampler2D uAlt, uTit;
  uniform float uT, uSubir, uRespira, uEscH, uAnchoHoja, uSierra, uCosta;
  uniform vec4 uPR[${MAX_PARADAS}];
  uniform vec4 uPP[${MAX_PARADAS}];
  uniform highp int uNP;
  uniform vec4 uTR[${MAX_TITULOS}];
  uniform float uTA[${MAX_TITULOS}];
  uniform highp int uNT;
  uniform vec3 uCursor;
  uniform vec2 uRio[24];
  uniform highp int uNR;
  uniform vec3 uLagos[4];
  uniform highp int uNL;
  uniform float uViento, uNeblina, uCubierta;
  uniform vec2 uDirV;
  float gRio = 0.0, gLago = 0.0, gSube = 0.0, gValle = 0.0;
  // el río: puntos (z, x) de los Picos al mar; entre dos puntos, una curva de Catmull-Rom (sin quiebros en los puntos)
  float rioX(float z){
    for (int i = 0; i < 23; i++) {
      if (i + 1 >= uNR) break;
      vec2 a = uRio[i], b = uRio[i + 1];
      if (z <= a.x && z >= b.x) {
        float t = (a.x - z) / max(a.x - b.x, 1e-3), t2 = t * t, t3 = t2 * t;
        float p0 = uRio[max(i - 1, 0)].y, p3 = uRio[min(i + 2, uNR - 1)].y;
        float x = 0.5 * (2.0 * a.y + (b.y - p0) * t + (2.0 * p0 - 5.0 * a.y + 4.0 * b.y - p3) * t2 + (3.0 * a.y - p0 - 3.0 * b.y + p3) * t3);
        // meandros: el cauce serpentea un poco entre punto y punto
        return x + (2.2 * sin(z * 0.19) + 1.1 * sin(z * 0.43 + 1.7)) * sin(3.14159 * t);
      }
    }
    return 1e4;
  }
  // el agua baja: torrente al pie de los Picos, casi a nivel del mar en la desembocadura
  float aguaRio(float z){ float p = clamp((-40.0 - z) / max(-40.0 - uCosta, 1.0), 0.0, 1.0); return 0.03 + 0.27 * pow(1.0 - p, 2.5); }
  float azar(float n){ return fract(sin(n * 127.1) * 43758.5453); }
  float caja(vec2 q, vec2 c, vec2 m, float s){ vec2 d = abs(q - c) - m; return 1.0 - smoothstep(0.0, s, max(d.x, d.y)); }
  float ruido(vec2 p){
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    float n = dot(i, vec2(1.0, 57.0));
    return mix(mix(azar(n), azar(n + 1.0), u.x), mix(azar(n + 57.0), azar(n + 58.0), u.x), u.y);
  }
  // montaña procedural: crestas afiladas (ruido «ridged» con peso), deformado para que no se vea la rejilla
  float montes(vec2 P){
    // las sierras se alargan en el sentido del valle, como las cordilleras de verdad
    vec2 p = P * vec2(0.075, 0.05);
    p += 0.9 * vec2(ruido(p * 0.6 + 7.3), ruido(p * 0.6 - 3.9)) - 0.45;
    float s = 0.0, a = 0.55, f = 1.0, peso = 1.0;
    for (int k = 0; k < 5; k++) {
      float n = 1.0 - abs(ruido(p * f + float(k) * 11.7) * 2.0 - 1.0);
      n *= n;
      s += a * n * peso;
      peso = clamp(n * 1.6, 0.0, 1.0);
      f *= 2.03; a *= 0.48;
    }
    return s;
  }
  // el recorrido baja por un valle que serpentea; a los lados la sierra sube y se afila
  float relieveBase(vec2 P){
    // el valle sigue al río; alrededor de los Picos la sierra sigue entera, a su altura
    float lejos = max(smoothstep(5.0, 28.0, abs(P.x - rioX(P.y))), smoothstep(-80.0, -58.0, P.y));
    return 0.1 + montes(P) * (0.55 + 0.85 * lejos) + 0.2 * lejos * lejos;
  }
  ${SDCAJA}
  // uv: dentro del rectángulo de la zona; q: en anchos de hoja (x de 0 a 1 a lo ancho)
  float forma(int f, vec2 uv, vec2 q, vec2 medio, float b){
    vec2 km = medio * 2.0 * (48.0 / uAnchoHoja);
    if (f == 0) {
      float r = clamp(uSubir * 1.8 - (1.0 - uv.y) * 0.8, 0.0, 1.0);
      r = r * r * (3.0 - 2.0 * r);
      float plano = 0.12 * sin(uv.x * 21.0 + uT * 0.9 + uv.y * 7.0) * sin(uv.y * 9.0 - uT * 0.5);
      return mix(plano, texture(uAlt, clamp(uv, 0.0, 1.0)).r, r);
    }
    if (f == 1) return 0.5 + 0.55 * sin(q.x * 5.5 + uT * 0.35 + 1.6 * sin(q.y * 4.0 + uT * 0.22)) + 0.18 * sin(q.y * 13.0 - uT * 0.5 + q.x * 3.0);
    if (f == 2) {
      // la trayectoria: la sierra tal como es (algo calmada) y una subida suave de izquierda a derecha encima,
      // de modo que los hitos y la ruta van por el relieve de verdad y no por una rampa lisa
      vec2 e = (uv - 0.5) * vec2(2.0, 2.0);
      float dentro = 1.0 - smoothstep(0.55, 1.0, length(e * vec2(0.92, 1.0)) + 0.08 * sin(uv.x * 11.0 + uv.y * 5.0));
      return mix(b, 0.3 + (b - 0.3) * 0.8 + 0.22 * (clamp(uv.x, 0.0, 1.0) - 0.5), dentro);
    }
    if (f == 3) {
      vec2 p = (uv - 0.5) * km;
      float d = length(p * vec2(1.0, 1.45));
      return 0.9 * exp(-d * d / 60.0) + 0.22 * sin(d * 1.05 - uT * 1.1) * exp(-d * 0.045);
    }
    if (f == 4) return 0.2 + 0.12 * sin(q.x * 7.0 - uT * 0.6) * sin(q.y * 3.0 + uT * 0.2);
    // cada proyecto: el pin se clava en la sierra tal como es, sin levantar un altozano
    return b;
  }
  // el terreno de cada punto: la mezcla de las zonas que lo cubren, en orden, y encima los títulos
  void campo(vec2 P, out float h, out float rel, out float curv, out float tono){
    vec2 q0 = P / uAnchoHoja;
    // al arrancar sólo están los Picos: el resto de la sierra se levanta al dejar la portada,
    // y junto a los Picos se queda baja para que no parezcan hundidos
    // y junto a los Picos la sierra baja un poco, para que los Picos ni se hundan ni sobresalgan
    // la sierra del fondo sube a la vez que los Picos al cargar; delante de la portada el suelo sigue tranquilo
    float cerca = 1.0, frente = 0.0;
    if (uNP > 0 && uPP[0].x < 0.5) {
      cerca = mix(0.8, 1.0, smoothstep(2.0, 30.0, sdCaja(P, uPR[0])));
      frente = smoothstep(-16.0, -4.0, P.y);
    }
    float sube = max(uSierra, smoothstep(0.35, 1.0, uSubir)) * (1.0 - 0.85 * frente);
    // hacia la costa la sierra se vuelve colinas, y al final cae al mar
    float costa = smoothstep(uCosta - 2.0, uCosta + 30.0, P.y);
    // junto al mar la tierra hace una meseta que acaba en acantilado
    float tierra = 0.1 + (relieveBase(P) - 0.1) * cerca * mix(0.4, 1.0, costa) + 0.32 * (1.0 - costa);
    float plano = 0.16 + 0.08 * sin(q0.x * 6.0 - uT * 0.45) * sin(q0.y * 2.6 + uT * 0.3);
    float base = mix(plano, tierra, sube);
    // el río excava su cauce, se ensancha según baja y corre hacia el mar
    {
      float dr = abs(P.x - rioX(P.y));
      float ancho = mix(0.7, 2.2, clamp((-40.0 - P.y) / max(-40.0 - uCosta, 1.0), 0.0, 1.0));
      // nace como un hilo al pie de los Picos
      float nace = smoothstep(-39.0, -52.0, P.y);
      ancho *= mix(0.3, 1.0, nace);
      float cauceR = (1.0 - smoothstep(ancho, ancho + 6.0, dr)) * sube * mix(0.25, 1.0, nace);
      // nunca por encima de sus orillas: donde el valle es más bajo que la pendiente del río, el agua va con él
      float agua = min(aguaRio(P.y), base - 0.015) + 0.012 * sin(P.y * 2.3 + uT * 2.6 + P.x * 0.7);
      base = mix(base, agua, cauceR);
      gRio = (1.0 - smoothstep(ancho * 0.7, ancho + 0.6, dr)) * sube;
    }
    // lagos en algunas hondonadas: la orilla baja suave y el agua queda quieta, con pocas líneas
    for (int i = 0; i < 4; i++) {
      if (i >= uNL) break;
      vec3 L = uLagos[i];
      float d = distance(P, L.xy) / L.z + 0.1 * sin(atan(P.y - L.y, P.x - L.x) * 3.0 + L.x);
      base = mix(base, 0.1 + 0.004 * sin(P.y * 2.0 + uT * 0.8), (1.0 - smoothstep(1.0, 1.0 + 4.0 / L.z, d)) * sube);
      gLago = max(gLago, (1.0 - smoothstep(0.82, 1.0, d)) * sube);
    }
    float orilla = uCosta + 3.0 * (ruido(vec2(P.x * 0.09, 3.7)) - 0.5) + 1.0 * sin(P.x * 0.21);
    float mar = smoothstep(orilla + 1.5, orilla - 2.5, P.y);
    if (mar > 0.0) {
      float olas = -0.04 + (1.0 + 1.6 * uViento) * (0.018 * sin(P.y * 1.7 + uT * (1.1 + 0.8 * uViento) + 0.6 * sin(P.x * 0.3)) + 0.01 * sin(P.x * 0.8 - uT * 0.7));
      base = mix(base, olas, mar);
    }
    float marT = max(mar, gLago);
    gSube = sube;
    // el mar se tiñe un poco (0.35); solo el cauce del río (hasta 1) se dibuja con todas sus líneas
    gRio = max(gRio * (1.0 - marT), marT * 0.35);
    h = base * uEscH;
    rel = 0.0; curv = 0.0; tono = 0.36;
    for (int i = 0; i < ${MAX_PARADAS}; i++) {
      if (i >= uNP) break;
      vec4 r = uPR[i], pp = uPP[i];
      float w = 1.0 - smoothstep(-pp.w, pp.w, sdCaja(P, r));
      if (w <= 0.001) continue;
      int f = int(pp.x + 0.5);
      vec2 tam = r.zw - r.xy;
      // las zonas de sección (margen ancho) ya no dibujan ondas: dejan el relieve de la sierra
      float hf = pp.w > 5.0 && f != 0 ? base : forma(f, (P - r.xy) / tam, (P - r.xy) / uAnchoHoja * vec2(1.0, 1.75), tam * 0.5, base);
      if (f != 0) hf *= uEscH;
      h = mix(h, hf, w); curv = mix(curv, pp.y, w); tono = mix(tono, pp.z, w); rel = mix(rel, f == 0 ? 1.0 : 0.0, w);
    }
    float titW = 0.0;
    for (int i = 0; i < ${MAX_TITULOS}; i++) {
      if (i >= uNT) break;
      vec4 r = uTR[i];
      vec2 uv = (P - r.xy) / (r.zw - r.xy);
      if (uv.x < 0.0 || uv.x > 1.0 || uv.y < -0.8 || uv.y > 1.8) continue;
      // el suelo bajo el título y alrededor se allana con bordes suaves (sin escalones en el rectángulo)
      float suelo = smoothstep(0.0, 0.07, uv.x) * smoothstep(1.0, 0.93, uv.x) * smoothstep(-0.8, -0.2, uv.y) * smoothstep(1.8, 1.2, uv.y);
      float ta = smoothstep(uv.x * 0.45, uv.x * 0.45 + 0.55, clamp((uTA[i] - 0.28) / 0.72, 0.0, 1.0));
      // la palabra se tiende sobre el relieve tal como es: el terreno no se allana para ella
      float w = suelo * (0.28 + 0.72 * ta);
      titW = max(titW, suelo);
      curv *= 1.0 - w;
      // alrededor de la palabra las líneas van un poco más oscuras, como un tirón de la tinta
      tono = mix(tono, 0.46, w * ta);
    }
    // el mar va con menos líneas, más quieto a la vista
    // niebla en los fondos de valle (no en el agua ni alrededor de los títulos)
    gValle = (1.0 - smoothstep(0.14, 0.46, h / max(uEscH, 0.3))) * sube * (1.0 - titW) * (1.0 - marT) * (1.0 - gRio);
    tono = mix(tono, 0.24, marT);
    tono = mix(tono, 0.5, gRio * (1.0 - marT));
    h += uRespira * (1.0 - 0.8 * sube) * 0.03 * uEscH * sin(q0.x * 46.0 - uT * 1.3 + q0.y * 23.0) * sin(uT * 0.4 + q0.y * 5.0);
    float dc = distance(P, uCursor.xy) / max(uEscH, 0.3);
    // bajo el ratón, un oleaje suave y lento (una gota en aceite, no en agua)
    h += uCursor.z * 0.07 * uEscH * exp(-dc * dc / 18.0) * sin(dc * 1.5 - uT * 1.7);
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
  uniform float uPaso;
  uniform vec2 uPx;
  out float vAlt, vApriete, vRel, vCurv, vTono, vLinea, vRio, vNube, vValle, vEsp;
  out vec2 vUV; out vec3 vPos;
  void main(){
    vec2 P = uMalla.xy + (aUV - 0.5) * uMalla.zw;
    vLinea = P.y;
    P = apartar(P, vApriete);
    float h; campo(P, h, vRel, vCurv, vTono);
    h = rellanos(P, h);
    vec3 p = vec3(P.x, h * ${EXAG.toFixed(2)} + ${desfase}, P.y);
    vAlt = h; vUV = aUV; vPos = p; vRio = gRio;
    // sombras de nubes que pasan con el viento, y niebla baja en los valles
    // (las nubes viajan hacia donde sopla el viento real, y hay más cuanto más cubierto está el cielo de Gijón)
    vNube = smoothstep(0.64 - 0.14 * uCubierta, 0.84 - 0.1 * uCubierta, ruido(P * 0.028 - uDirV * uT * (0.03 + 0.07 * uViento))) * gSube;
    vValle = gValle * uNeblina;
    gl_Position = uVP * vec4(p + (uCam - p) * ${sesgo}, 1.0);
    // separación en pantalla (px) entre esta línea y la siguiente: a lo lejos se juntan y, por debajo de un par de
    // píxeles, vibran al mover la cámara (moiré); el fragmento las aclara según esa separación
    vec4 a = uVP * vec4(p, 1.0), b = uVP * vec4(p + vec3(0.0, 0.0, uPaso), 1.0);
    vEsp = a.w > 0.01 && b.w > 0.01 ? length((a.xy / a.w - b.xy / b.w) * uPx) : 99.0;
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
  in float vAlt, vApriete, vRel, vCurv, vTono, vLinea, vRio, vNube, vValle, vEsp;
  in vec2 vUV; in vec3 vPos;
  uniform vec3 uTinta, uRojo, uCam, uAgua;
  uniform float uNiebla, uPaso, uRojaZ, uRojaA, uT, uSolX, uNieve;
  out vec4 color;
  ${LIBRE}
  ${LETRA}
  void main(){
    float roja = (1.0 - step(uPaso * 0.5, abs(vLinea - uRojaZ))) * uRojaA * step(0.5, vRel);
    float niebla = smoothstep(uNiebla * 0.4, uNiebla, distance(vPos, uCam));
    // fuera de las montañas y de los títulos se dibuja una línea de cada dos
    float n = floor(vLinea / uPaso);
    float agua = smoothstep(0.05, 0.6, vRio);
    float cauce = smoothstep(0.6, 0.9, vRio);
    // una línea de cada dos va más clara (nunca se corta: un corte según el sitio la dejaba a trozos)
    float ralo = mix(mix(1.0, 0.55, step(0.5, mod(n, 2.0))), 1.0, max(max(vRel, cauce), smoothstep(0.45, 0.65, vTono)));
    float a = mix(0.8 * vTono * mix(1.0, 1.4, 1.0 - vRel) * ralo * (1.0 - vApriete * 0.45), 1.0, roja)
            * borde(vUV) * (1.0 - niebla) * libre(vPos.xz);
    // dentro de la letra las líneas se aclaran para que mande el contorno
    vec2 lt = letraEn(vPos.xz);
    a *= 1.0 - smoothstep(0.3, 0.5, lt.x) * lt.y;
    // el agua siempre se lee, también en la llanura de la costa, donde la tierra va con pocas líneas
    a = max(a, cauce * 0.6 * borde(vUV) * (1.0 - niebla) * libre(vPos.xz) * (1.0 - smoothstep(0.3, 0.5, lt.x) * lt.y));
    a *= (1.0 - 0.3 * vNube) * (1.0 - 0.62 * vValle * (0.72 + 0.28 * sin(vPos.x * 0.11 + vPos.z * 0.05)));
    // la corriente: pulsos de agua más viva que bajan hacia el mar, rápidos y cortos en el torrente y lentos en la ría
    float tor = smoothstep(0.12, 0.6, vPos.y);
    float corr = 0.5 + 0.5 * sin(vPos.z * (1.3 + 1.4 * tor) + uT * (0.9 + 2.8 * tor) + 1.3 * sin(vPos.x * 1.1 + vPos.z * 0.2));
    a *= mix(1.0, mix(0.72, 1.22, corr), cauce * (1.0 - step(0.5, roja)));
    // las orillas: donde la línea entra y sale del agua se entinta un poco más, y el cauce se dibuja como en un mapa
    // (el mar y los lagos van a 0.35: la ventana empieza en 0.5 para que solo el río tenga orilla)
    float orilla = clamp(1.0 - abs(vRio - 0.74) * 4.5, 0.0, 1.0) * (1.0 - step(0.98, vRio));
    a = max(a, orilla * 0.7 * borde(vUV) * (1.0 - niebla) * libre(vPos.xz) * (1.0 - smoothstep(0.3, 0.5, lt.x) * lt.y));
    // la luz según la hora: al alba el sol entra por el este y a la tarde por el oeste, y las laderas que le dan la cara
    // se aclaran mientras las de enfrente se entintan. La pendiente este-oeste se saca a lo largo de la propia línea
    // (en una línea las derivadas de pantalla solo valen en su dirección: proyección por mínimos cuadrados)
    vec2 dX = vec2(dFdx(vPos.x), dFdy(vPos.x)), dY = vec2(dFdx(vPos.y), dFdy(vPos.y));
    float pend = dot(dY, dX) / max(dot(dX, dX), 1e-5);
    a *= 1.0 + 0.32 * clamp(pend * uSolX * 1.5, -1.0, 1.0) * (1.0 - cauce) * (1.0 - roja);
    // en invierno, las cumbres de los Picos con nieve: por encima de la cota de nieve las líneas palidecen, como en blanco
    float nieve = uNieve * smoothstep(1.7, 1.95, vAlt) * step(0.5, vRel) * (1.0 - roja);
    a *= 1.0 - 0.7 * nieve;
    // densidad: con menos de ~3 px entre líneas se apaga primero una de cada dos, y con menos de ~1,5 px las demás se aclaran
    float impar = step(0.5, mod(n, 2.0));
    a *= mix(mix(0.45, 1.0, smoothstep(0.7, 1.6, vEsp)), smoothstep(1.6, 3.2, vEsp), impar * (1.0 - roja));
    if (a < 0.004) discard;
    color = vec4(mix(mix(uTinta, uAgua, agua * (1.0 - 0.75 * orilla)), uRojo, roja), a);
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
  // quien prefiera la página clásica puede quitar el mapa (se recuerda en este navegador)
  let sinMapa = false;
  try { sinMapa = localStorage.getItem("pn-mapa") === "no"; } catch (e) {}
  const modo = !hoja || reducir || (portada && sinMapa) ? "quieto" : portada ? "mapa" : "hoja";
  const botonMapa = document.querySelector(".pie__mapa");
  if (botonMapa && portada && !reducir) {
    botonMapa.hidden = false;
    botonMapa.textContent = sinMapa ? "Ver con el mapa" : "Ver sin el mapa";
    botonMapa.addEventListener("click", () => {
      try { if (sinMapa) localStorage.removeItem("pn-mapa"); else localStorage.setItem("pn-mapa", "no"); } catch (e) {}
      location.reload();
    });
  }
  if (modo !== "quieto") html.classList.add("tres");
  if (modo === "mapa") html.classList.add("mapa");
  // sin mapa (o con movimiento reducido) la sierra es sólo el fondo de la portada: se retira al bajar, para no quedar detrás del texto
  if (modo === "quieto" && portada && lienzo) {
    const velo = () => lienzo.style.setProperty("--velo", String(1 - Math.min(1, Math.max(0, (scrollY - innerHeight * 0.3) / (innerHeight * 0.55)))));
    addEventListener("scroll", velo, { passive: true });
    velo();
  }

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
  // la superficie que tapa lo de detrás pasa por las mismas muestras que las líneas (una de cada dos, y la última):
  // así cada línea va pegada a ella y no se corta en las cimas, y cuesta menos que una rejilla propia
  const cada = (n, f) => { const o = []; for (let k = 0; k < n; k += 2) o.push(f(k)); if ((n - 1) % 2) o.push(f(n - 1)); return o; };
  const usM = cada(N_MUESTRAS, (s) => s / (N_MUESTRAS - 1)), vsM = cada(N_PERFILES, (l) => (l + 0.5) / N_PERFILES);
  const MX = usM.length, MZ = vsM.length;
  const uvMalla = new Float32Array(MX * MZ * 2);
  for (let z = 0; z < MZ; z++) for (let x = 0; x < MX; x++) { const i = (z * MX + x) * 2; uvMalla[i] = usM[x]; uvMalla[i + 1] = vsM[z]; }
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

  let tAlturas = -1, dem = null, relojFot = 0;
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
      dem = { w: img.width, h: img.height, alt };
      tAlturas = performance.now();
      pedir();
    })
    .catch((e) => console.error(e));

  // títulos de sección pintados en una tira de filas; se tienden sobre el relieve
  function pintarTitulos(textos) {
    const c = document.createElement("canvas");
    const FW = 2048, FH = 320;
    c.width = FW; c.height = FH * MAX_TITULOS;
    const x = c.getContext("2d");
    x.fillStyle = "#000"; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle";
    if ("fontStretch" in x) x.fontStretch = "condensed";
    // rojo: la letra nítida (el contorno y el relleno)
    x.globalCompositeOperation = "lighter";
    for (const [color, desenfoque] of [["#f00", 1.2]]) {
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
    const gDetalles = nuevo("g", {});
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
    // margen ancho: los Picos se funden con la sierra de alrededor poco a poco, sin un escalón de rugosidad
    const zonas = [[-25, -37.25, 25, -8.75, "relieve", 7]];     // [x0, z0, x1, z1, forma, margen, parada que la realza]
    const titulos = [];        // { texto, z, parada }
    const marcas = [];         // { x, z, alto, nombre, parada }
    const secciones = [];      // { id, nombre, parada }
    let z = -82, lado = 1;
    // el mismo relieve que el shader (relieveBase), para clavar los pines a ras de suelo
    const azarJ = (n) => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };
    const ruidoJ = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
      const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), n = ix + iy * 57;
      const a = azarJ(n), b = azarJ(n + 1), c = azarJ(n + 57), d = azarJ(n + 58);
      return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy;
    };
    let rio = [];
    const rioXJ = (Z) => {
      for (let i = 0; i + 1 < rio.length; i++) {
        const [az, ax] = rio[i], [bz, bx] = rio[i + 1];
        if (Z <= az && Z >= bz) {
          const t = (az - Z) / Math.max(az - bz, 1e-3), t2 = t * t, t3 = t2 * t;
          const p0 = rio[Math.max(i - 1, 0)][1], p3 = rio[Math.min(i + 2, rio.length - 1)][1];
          const x = 0.5 * (2 * ax + (bx - p0) * t + (2 * p0 - 5 * ax + 4 * bx - p3) * t2 + (3 * ax - p0 - 3 * bx + p3) * t3);
          return x + (2.2 * Math.sin(Z * 0.19) + 1.1 * Math.sin(Z * 0.43 + 1.7)) * Math.sin(Math.PI * t);
        }
      }
      return 1e4;
    };
    const relieveBase = (X, Z) => {
      let px = X * 0.075, py = Z * 0.05;
      const wx = ruidoJ(px * 0.6 + 7.3, py * 0.6 + 7.3), wy = ruidoJ(px * 0.6 - 3.9, py * 0.6 - 3.9);
      px += 0.9 * wx - 0.45; py += 0.9 * wy - 0.45;
      let s = 0, a = 0.55, f = 1, peso = 1;
      for (let k = 0; k < 5; k++) {
        let n = 1 - Math.abs(ruidoJ(px * f + k * 11.7, py * f + k * 11.7) * 2 - 1);
        n *= n; s += a * n * peso; peso = Math.min(1, Math.max(0, n * 1.6)); f *= 2.03; a *= 0.48;
      }
      const t = Math.min(1, Math.max(0, (Math.abs(X - rioXJ(Z)) - 5) / 23)), t2 = Math.min(1, Math.max(0, (Z + 80) / 22));
      const lejos = Math.max(t * t * (3 - 2 * t), t2 * t2 * (3 - 2 * t2));
      return 0.1 + s * (0.55 + 0.85 * lejos) + 0.2 * lejos * lejos;
    };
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
        const mk = { x, z, alto: relieveBase(x, z), suelo: true, nombre: nombreP, parada: paradas.length };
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
          zonas.push([-32, z - 12, 32, z + 12, "escalera", 5, paradas.length]);
          lis.forEach((li, n) => {
            // la altura de verdad se pone luego con alturaJ (relieve + subida de la forma 2)
            const xh = -26 + (52 * (n + 0.5)) / lis.length;
            const mk = { x: xh, z, alto: 0.3 + 0.48 * ((xh + 32) / 64), nombre: "", parada: paradas.length, hito: n };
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
    // la costa: un poco más allá del último pin; el terreno baja hacia ella (igual que en el shader)
    const ultimo = [...marcas].reverse().find((mk) => mk.nombre);
    const zCosta = ultimo ? ultimo.z - 6 : -1e5;
    // el río: nace en los Picos y baja hasta el mar sorteando pines, títulos y la escalera de hitos
    {
      let prev = 3;
      rio = [[-38, 3]];
      for (const p of paradas) {
        if (p.z == null) continue;
        const lado = Math.sign(prev) || 1;
        let x;
        if (p.tipo === "titulo") x = 28 * lado;
        else if (p.tipo === "hitos") x = 32 * lado;
        else if (p.tipo === "costa") x = 6 * lado;
        else if (p.marca && p.marca.x !== 0) x = -Math.sign(p.marca.x) * 10;
        else x = 13 * lado;
        rio.push([p.z, x]);
        prev = x;
      }
      if (zCosta > -1e4) rio.push([zCosta - 14, prev * 0.2]);
      rio = rio.slice(0, 24);
    }
    const rioUni = new Float32Array(rio.flat());
    for (const mk of marcas) if (mk.suelo) {
      mk.alto = relieveBase(mk.x, mk.z);
      const t = Math.min(1, Math.max(0, (mk.z - (zCosta - 2)) / 32)), c = t * t * (3 - 2 * t);
      mk.alto = 0.1 + (mk.alto - 0.1) * (0.4 + 0.6 * c) + 0.32 * (1 - c);
    }
    const pie = hoja.querySelector(":scope > .pie");
    // el final: la cámara sigue hasta el acantilado y mira al mar
    if (zCosta > -1e4) paradas.push({ tipo: "costa", z: zCosta, burbujas: [] });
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

    // detalles: bandadas de pájaros sobre cada sección, gaviotas y veleros en la costa
    const azarD = (n) => { const v = Math.sin(n * 91.7 + 3.1) * 15731.743; return v - Math.floor(v); };
    // una bandada cerca de cada parada, para que siempre haya alguna a la vista
    const bandadas = [];
    paradas.forEach((p, k) => {
      if (p.tipo === "costa") return;
      // vuelan un poco más allá de donde mira la cámara en esa parada, para cruzar el encuadre
      bandadas.push({ p, x0: p.tipo === "portada" ? 6 : azarD(k) * 60 - 30, y: 2.2 + azarD(k + 9) * 1.6, z: -(2 + azarD(k + 11) * 4), v: (azarD(k + 4) > 0.5 ? 1 : -1) * (0.55 + azarD(k + 2) * 0.5), n: 2 + Math.floor(azarD(k + 7) * 4) });
    });
    if (zCosta > -1e4) bandadas.push({ x0: -10, y: 3.2, z: zCosta - 7, v: 0.7, n: 3, gaviota: true, fijo: true });
    for (const [k, bd] of bandadas.entries()) {
      bd.aves = Array.from({ length: bd.n }, (_, q) => ({
        dx: (q % 2 ? 1 : -1) * Math.ceil(q / 2) * 1.6 * (-Math.sign(bd.v)) + (azarD(k * 13 + q) - 0.5),
        dz: Math.ceil(q / 2) * 1.1 + (azarD(k * 7 + q) - 0.5) * 1.5,
        dy: (azarD(k * 5 + q) - 0.5) * 0.8, fase: azarD(k * 3 + q) * 6.28,
        halo: nuevo("path", { class: "mapa-ave-halo" }, gDetalles),
        el: nuevo("path", { class: "mapa-ave" }, gDetalles),
      }));
    }
    // silueta de un ave en vuelo, rellena: dos alas simétricas de dos tramos (brazo ancho y mano en punta) y un cuerpo
    // en gota con la cabeza hacia «dir» y la cola detrás (en horquilla los pájaros, en abanico corto las gaviotas).
    // «a» sube o baja el brazo; «h», la mano, que va con algo de retraso. Unidades: semienvergadura
    const rutaAve = (x, y, t, dir, gira, a, h, gaviota) => {
      const c = Math.cos(gira), sn = Math.sin(gira);
      const pt = (lx, ly) => [x + t * (lx * c - ly * sn), y + t * (lx * sn + ly * c)];
      // cada contorno es un punto de salida y tramos [control, ancla]; todos con el mismo sentido de giro,
      // para que al solaparse alas y cuerpo el relleno no se anule
      const contorno = (p0, tramos) => {
        const an = [p0, ...tramos.map((q) => q[1])];
        let area = 0;
        for (let i = 0; i < an.length; i++) { const u = an[i], v = an[(i + 1) % an.length]; area += u[0] * v[1] - v[0] * u[1]; }
        if (area < 0) { const r = [...tramos].reverse(); tramos = r.map((q, i) => [q[0], i + 1 < r.length ? r[i + 1][1] : p0]); p0 = r[0][1]; }
        const f = (p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
        return `M${f(p0)}` + tramos.map(([q, p]) => `Q${f(q)} ${f(p)}`).join("") + "Z";
      };
      const fin = gaviota ? 1.06 : 0.92, codo = gaviota ? 0.46 : 0.4, ancho = gaviota ? 0.13 : 0.2;
      let d = "";
      for (const sg of [-1, 1]) {
        const E = [sg * codo, -(a > 0 ? 0.38 : 0.2) * a]; // el golpe hacia abajo es más corto que el de subida
        const W = [sg * fin * (1 - 0.08 * Math.abs(a)), E[1] - 0.3 * h];
        const Et = [sg * (codo - 0.05), E[1] + ancho];
        const A0 = [sg * 0.04, -0.05], A4 = [sg * 0.03, 0.09];
        d += contorno(pt(...A0), [
          [pt((A0[0] + E[0]) / 2, (A0[1] + E[1]) / 2 - 0.07), pt(...E)],
          [pt((E[0] + W[0]) / 2, (E[1] + W[1]) / 2 - 0.03), pt(...W)],
          [pt((W[0] + Et[0]) / 2, (W[1] + Et[1]) / 2 + 0.06), pt(...Et)],
          [pt((Et[0] + A4[0]) / 2, (Et[1] + A4[1]) / 2 + 0.05), pt(...A4)],
        ]);
      }
      const k = dir, L = (lx, ly) => { const p = pt(lx, ly); return [p, p]; };
      const cola = gaviota
        ? [L(-k * 0.46, -0.06), L(-k * 0.47, 0.09)]
        : [L(-k * 0.54, -0.09), L(-k * 0.44, 0.02), L(-k * 0.54, 0.11)];
      d += contorno(pt(k * 0.34, -0.04), [
        [pt(k * 0.2, -0.13), pt(-k * 0.1, -0.07)],
        [pt(-k * 0.24, -0.04), pt(-k * 0.32, -0.03)],
        ...cola,
        L(-k * 0.3, 0.06),
        [pt(-k * 0.05, 0.11), pt(k * 0.22, 0.05)],
        [pt(k * 0.32, 0.02), pt(k * 0.34, -0.04)],
      ]);
      return d;
    };
    const barcos = zCosta > -1e4 ? [[9, zCosta - 15, 1], [-17, zCosta - 30, 0.8]].map(([x, z, t]) => ({ x, z, t, el: nuevo("path", { class: "mapa-barco" }, gDetalles) })) : [];

    // figuras de minipuntos: cada sección dibuja su símbolo flotando sobre la sierra; se forma al llegar,
    // se deshace al irse y los puntos se apartan del ratón
    const lienzoP = document.createElement("canvas");
    lienzoP.className = "mapa-puntos";
    lienzoP.setAttribute("aria-hidden", "true");
    document.body.appendChild(lienzoP);
    const cP = lienzoP.getContext("2d");
    const texto = (t, tam) => (g) => { g.font = `800 ${tam}px Archivo, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(t, 100, 54); };
    const DIBUJOS = {
      proyectos: texto("</>", 92),
      herramientas: texto("{ }", 96),
      contacto: texto("@", 104),
      trayectoria: (g) => {
        g.lineWidth = 9; g.lineJoin = "round"; g.lineCap = "round";
        g.beginPath(); g.moveTo(14, 102); g.lineTo(62, 54); g.lineTo(88, 76); g.lineTo(126, 38); g.lineTo(186, 102); g.stroke();
        // banderín en la cima: mástil fino y una banderola que ondea
        g.lineWidth = 5; g.beginPath(); g.moveTo(126, 38); g.lineTo(126, 3); g.stroke();
        g.beginPath(); g.moveTo(128, 3); g.quadraticCurveTo(146, 0, 164, 9); g.quadraticCurveTo(146, 13, 128, 21); g.closePath(); g.fill();
      },
      // los proyectos, con su propio símbolo
      glassbar: (g) => {
        g.lineWidth = 7; g.lineJoin = "round";
        g.beginPath(); g.roundRect(22, 14, 156, 80, 10); g.stroke();
        g.fillRect(22, 14, 156, 17);
        g.beginPath(); g.roundRect(72, 44, 56, 34, 6); g.stroke();
      },
      pocketcode: (g) => {
        g.lineWidth = 7; g.lineCap = "round";
        g.beginPath(); g.roundRect(66, 4, 68, 100, 12); g.stroke();
        for (const [y, l] of [[30, 34], [46, 24], [62, 38], [78, 18]]) { g.beginPath(); g.moveTo(80 + (y === 46 || y === 62 ? 8 : 0), y); g.lineTo(80 + l, y); g.stroke(); }
      },
      nanamitv: (g) => {
        g.lineWidth = 7; g.lineCap = "round"; g.lineJoin = "round";
        g.beginPath(); g.roundRect(30, 8, 140, 78, 8); g.stroke();
        g.beginPath(); g.moveTo(88, 30); g.lineTo(118, 47); g.lineTo(88, 64); g.closePath(); g.fill();
        g.beginPath(); g.moveTo(80, 102); g.lineTo(120, 102); g.moveTo(100, 86); g.lineTo(100, 102); g.stroke();
      },
      luces: (g) => {
        g.lineWidth = 7; g.lineCap = "round";
        g.beginPath(); g.arc(100, 42, 26, Math.PI * 0.8, Math.PI * 2.2); g.lineTo(112, 80); g.lineTo(88, 80); g.closePath(); g.stroke();
        g.beginPath(); g.moveTo(90, 92); g.lineTo(110, 92); g.moveTo(94, 103); g.lineTo(106, 103); g.stroke();
        for (let k = 0; k < 5; k++) { const a = Math.PI * (1.1 + k * 0.2); g.beginPath(); g.moveTo(100 + 36 * Math.cos(a), 42 + 36 * Math.sin(a)); g.lineTo(100 + 48 * Math.cos(a), 42 + 48 * Math.sin(a)); g.stroke(); }
      },
      fotografia: (g) => {
        g.lineWidth = 8; g.lineCap = "round";
        g.beginPath(); g.arc(100, 52, 40, 0, Math.PI * 2); g.stroke();
        for (let k = 0; k < 6; k++) {
          const a = (k * Math.PI) / 3;
          g.beginPath(); g.moveTo(100 + 15 * Math.cos(a), 52 + 15 * Math.sin(a)); g.lineTo(100 + 40 * Math.cos(a + 0.95), 52 + 40 * Math.sin(a + 0.95)); g.stroke();
        }
      },
    };
    const figuras = [];
    const muestrear = () => {
      figuras.length = 0;
      const lz = document.createElement("canvas"); lz.width = 200; lz.height = 108;
      const g = lz.getContext("2d", { willReadFrequently: true });
      const fuentes = [
        ...secciones.map((s) => ({ id: s.id, parada: s.parada, P: [0, 1.4, paradas[s.parada].z - 8], W: 16 })),
        ...paradas.filter((p) => p.id && p.marca).map((p) => ({ id: p.id, parada: p.n, P: [p.marca.x + (Math.sign(p.marca.x) || 1) * 4.6, p.marca.alto * EXAG + (movil ? 2.6 : 3.4) * 0.75, p.marca.z], W: 6 })),
      ];
      fuentes.forEach((s, k) => {
        const dib = DIBUJOS[s.id];
        if (!dib) return;
        g.clearRect(0, 0, 200, 108); g.fillStyle = g.strokeStyle = "#000";
        dib(g);
        const datos = g.getImageData(0, 0, 200, 108).data, pts = [];
        for (let y = 1.5; y < 108; y += 3.4) for (let x = 1.5 + (Math.round((y - 1.5) / 3.4) % 2) * 1.7; x < 200; x += 3.4) {
          if (datos[(Math.round(y) * 200 + Math.round(x)) * 4 + 3] > 110) {
            const q = pts.length;
            pts.push({ u: (x - 100) / 200, v: (y - 54) / 200, ox: 0, oy: 0, vx: 0, vy: 0,
              sx: (azarD(q * 3 + k) - 0.5) * 2, sy: (azarD(q * 7 + k) - 0.5) * 2, fase: azarD(q + k * 31) * 6.28 });
          }
        }
        figuras.push({ parada: s.parada, P: s.P, W: s.W, pts });
      });
    };
    (document.fonts ? document.fonts.load("800 96px Archivo") : Promise.resolve()).catch(() => {}).then(() => { muestrear(); pedir(); });

    // =====================================================================================
    // detalles del paisaje: senda, cotas, lagos, bosques, puentes, costa, rebecos, ratón y hora del día
    // =====================================================================================
    const fmtM = (m) => Math.round(m).toLocaleString("es-ES");
    const luz = html.dataset.luz || "dia";
    const cssVar = (n) => getComputedStyle(html).getPropertyValue(n).trim();
    const COL = { papel: cssVar("--caliza") || "#eef0eb", tinta: cssVar("--tinta") || "#1b211e", luz: cssVar("--haz") || "#f6e7a8" };
    // dónde quedó la firma en el último fotograma: los veleros se apartan de ella
    let firmaCaja = null;
    // la orilla del mar, igual que en el shader
    const orillaJ = (X) => zCosta + 3 * (ruidoJ(X * 0.09, 3.7) - 0.5) + Math.sin(X * 0.21);
    const taJ = movil ? 30 : 46;

    // lagos: uno al pie de los Picos y otros en hondonadas, siempre en el lado contrario al río
    const lagos = [[-14, -45, 3.2]];
    for (const k of [3, 11, 13]) {
      const p = paradas[k];
      if (!p || !p.marca || p.z == null) continue;
      const zl = p.z + 9;
      lagos.push([-(Math.sign(rioXJ(zl)) || 1) * 19, zl, 2.6]);
    }
    lagos.splice(4);
    const lagosUni = new Float32Array(lagos.flat());

    // la altura del suelo en cualquier punto (en unidades del shader): relieve, río, lagos, pines y mar
    const alturaJ = (X, Z) => {
      if (X > -25 && X < 25 && Z > -37.25 && Z < -8.75) {
        if (!dem) return 0.4;
        const u = ((X + 25) / 50) * (dem.w - 1), v = ((Z + 37.25) / 28.5) * (dem.h - 1);
        const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, A = dem.alt, W = dem.w;
        const i1 = Math.min(i + 1, dem.w - 1), j1 = Math.min(j + 1, dem.h - 1);
        const a = A[j * W + i] + (A[j * W + i1] - A[j * W + i]) * fu, b = A[j1 * W + i] + (A[j1 * W + i1] - A[j1 * W + i]) * fu;
        // como en el shader: los Picos se levantan unos segundos después de cargar
        const sub = reducir ? 1 : tAlturas < 0 ? 0 : limitar(((relojFot - tAlturas) / 1000 - 0.1) / 3.4);
        const r = suave(limitar(sub * 1.8 - (1 - (Z + 37.25) / 28.5) * 0.8));
        return mezclar(0.16, a + (b - a) * fv, r);
      }
      const costa = suave(limitar((Z - (zCosta - 2)) / 32));
      let h = 0.1 + (relieveBase(X, Z) - 0.1) * (0.4 + 0.6 * costa) + 0.32 * (1 - costa);
      const dr = Math.abs(X - rioXJ(Z)), nace = suave(limitar((-39 - Z) / 13));
      const anchoR = mezclar(0.7, 2.2, limitar((-40 - Z) / Math.max(-40 - zCosta, 1))) * mezclar(0.3, 1, nace);
      h = mezclar(h, Math.min(aguaJ(Z), h - 0.015), (1 - suave(limitar((dr - anchoR) / 6))) * mezclar(0.25, 1, nace));
      for (const L of lagos) { const d = Math.hypot(X - L[0], Z - L[1]) / L[2]; h = mezclar(h, 0.1, 1 - suave(limitar((d - 1) / (4 / L[2])))); }
      h = mezclar(h, -0.04, suave(limitar((orillaJ(X) + 1.5 - Z) / 4)));
      // la loma de la trayectoria (forma 2 del shader): sin ella, senda, ruta y pines flotaban o se hundían en ella
      for (const zn of zonas) {
        if (zn[4] !== "escalera" || zn[5] > 5) continue;
        const cx = (zn[0] + zn[2]) / 2, cz = (zn[1] + zn[3]) / 2, dx = Math.abs(X - cx) - (zn[2] - zn[0]) / 2, dz = Math.abs(Z - cz) - (zn[3] - zn[1]) / 2;
        const sd = Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0);
        const w = 1 - suave(limitar((sd + 5) / 10));
        if (w <= 0.001) continue;
        const ux = (X - zn[0]) / (zn[2] - zn[0]), uy = (Z - zn[1]) / (zn[3] - zn[1]);
        const dentro = 1 - suave(limitar((Math.hypot((ux - 0.5) * 1.84, (uy - 0.5) * 2) + 0.08 * Math.sin(ux * 11 + uy * 5) - 0.55) / 0.45));
        h = mezclar(h, mezclar(h, 0.3 + (h - 0.3) * 0.8 + 0.22 * (limitar(ux) - 0.5), dentro), w);
      }
      return h;
    };
    // cada pin, a ras del suelo de verdad (con el cauce, los lagos y la loma de la trayectoria)
    for (const mk of marcas) if (mk.suelo || mk.hito != null) mk.alto = alturaJ(mk.x, mk.z);
    const enRio = (X, Z, m) => Math.abs(X - rioXJ(Z)) < m;
    function aguaJ(Z) { const p = limitar((-40 - Z) / Math.max(-40 - zCosta, 1)); return 0.03 + 0.27 * Math.pow(1 - p, 2.5); }
    const enLago = (X, Z, m) => lagos.some((L) => Math.hypot(X - L[0], Z - L[1]) < L[2] + m);
    const cercaTitulo = (X, Z, m) => titulos.some((t) => Math.abs(X) < taJ / 2 + m && Math.abs(Z - t.z) < 10 + m);
    const cercaPin = (X, Z, m) => marcas.some((mk) => Math.hypot(X - mk.x, Z - mk.z) < m);

    // ---- la senda: un camino de puntos que sale del lago de los Picos y une los pines, rodeando los títulos por el lado sin río ----
    const paso = [[-11.5, -41.5]];
    for (const mk of marcas) if (mk.nombre || mk.hito === 2) paso.push([mk.x, mk.z]);
    for (const t of titulos) paso.push([-(Math.sign(rioXJ(t.z)) || 1) * (taJ / 2 + 4), t.z]);
    paso.sort((a, b) => b[1] - a[1]);
    const senda = [];
    for (let k = 0; k + 1 < paso.length; k++) {
      const [ax, az] = paso[k], [bx, bz] = paso[k + 1];
      const nPts = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.6);
      for (let q = 0; q < nPts; q++) {
        const s = q / nPts, zS = mezclar(az, bz, s);
        // serpentea como un camino de verdad: una curva grande y dos pequeñas, que se apagan en los extremos
        const vuelta = Math.sin(s * Math.PI) * (2.2 * Math.sin(az * 0.7 + k) + 1.5 * Math.sin(zS * 0.31 + k) + 0.55 * Math.sin(zS * 0.93 + 2 * k));
        const x = mezclar(ax, bx, suave(s)) + vuelta;
        senda.push({ x, z: zS, y: 0, oculto: cercaPin(x, zS, 1.8) || enLago(x, zS, 0.3) });
      }
    }
    // puentes donde la senda cruza el río: tablero, barandilla con postes y un arco de piedra debajo
    const puentes = [];
    const anchoRio = (Z) => mezclar(0.7, 2.2, limitar((-40 - Z) / Math.max(-40 - zCosta, 1))) * mezclar(0.3, 1, suave(limitar((-39 - Z) / 13)));
    for (let k = 1; k < senda.length; k++) {
      const a = senda[k - 1], b = senda[k], ra = rioXJ(a.z), rb = rioXJ(b.z);
      if (ra > 1e3 || rb > 1e3 || Math.sign(a.x - ra) === Math.sign(b.x - rb)) continue;
      const mz = (a.z + b.z) / 2, mx = rioXJ(mz);
      if (puentes.some((p) => Math.hypot(p.M[0] - mx, p.M[1] - mz) < 6)) continue;
      // el puente cruza en perpendicular al cauce, aunque la senda llegue en diagonal
      const dzR = 0.5, tx = rioXJ(mz + dzR) - rioXJ(mz - dzR), l = Math.hypot(tx, 2 * dzR), ux = 2 * dzR / l, uz = -tx / l;
      const hw = anchoRio(mz) + 0.9;
      puentes.push({ M: [mx, mz], A: [mx - ux * hw, mz - uz * hw], B: [mx + ux * hw, mz + uz * hw], u: [ux, uz], lejos: nuevo("path", { class: "mapa-puente" }, gDetalles), el: nuevo("path", { class: "mapa-puente" }, gDetalles), bar: nuevo("path", { class: "mapa-puente mapa-puente--barandilla" }, gDetalles) });
      for (const s of senda) if (Math.hypot(s.x - mx, s.z - mz) < hw + 0.4) s.oculto = true;
      // la senda se acerca a los estribos para que el camino entre en el puente
      for (const s of senda) {
        const d = Math.hypot(s.x - mx, s.z - mz);
        if (d >= hw + 0.4 && d < hw + 5) {
          const lado = Math.sign((s.x - mx) * ux + (s.z - mz) * uz) || 1, E = lado > 0 ? puentes[puentes.length - 1].B : puentes[puentes.length - 1].A;
          const f = 1 - suave(limitar((d - hw - 0.4) / 4.6));
          s.x = mezclar(s.x, E[0], f); s.z = mezclar(s.z, E[1], f);
        }
      }
    }
    const sendaEl = [0, 1, 2].map((k) => nuevo("path", { class: "mapa-senda", "stroke-opacity": [0.7, 0.45, 0.22][k] }, gDetalles));

    // ---- cotas: los picos reales de la portada y la cima más alta junto a cada parada ----
    const cotas = [];
    // el mapa de alturas va suavizado (pesa poco y las líneas no se quiebran), así que sus cimas quedan algo más bajas:
    // la cota dice la altura real, medida en el mapa original a resolución completa ([x, z, metros])
    const CIMAS = [[1.69, -20.31, 2626], [5.54, -20.42, 2585], [-6.85, -23.49, 2503], [11.74, -22.32, 2393]];
    const nuevaCota = (X, Z, h, real = h) => {
      const g = nuevo("g", { class: "mapa-cota" }, gDetalles);
      nuevo("path", { d: "M-3.2 0L0 -5.5L3.2 0Z" }, g);
      const t = nuevo("text", { x: 6, y: 0 }, g);
      t.textContent = fmtM(real * 1000);
      cotas.push({ X, Z, h, g });
    };
    for (const p of paradas) {
      // junto al mar el relieve es bajo: ahí una cota de mil metros sería mentira
      if (p.z == null || p.tipo === "costa" || p.tipo === "titulo" || (zCosta > -1e4 && p.z < zCosta + 26)) continue;
      let mejor = null;
      for (let X = -44; X <= 44; X += 3) for (let Z = p.z - 16; Z <= p.z + 16; Z += 3) {
        if (cercaPin(X, Z, 9) || cercaTitulo(X, Z, 4) || enRio(X, Z, 7) || enLago(X, Z, 5)) continue;
        const h = alturaJ(X, Z);
        if (!mejor || h > mejor[2]) mejor = [X, Z, h];
      }
      if (mejor && mejor[2] > 0.45) nuevaCota(mejor[0], mejor[1], mejor[2]);
    }
    // los picos de la portada salen del mapa de alturas (en km reales), cuando llega
    const rebecos = [];
    let picosListos = false;
    const buscarPicos = () => {
      if (picosListos || !dem) return;
      picosListos = true;
      const R = Math.max(3, Math.round(dem.w / 14)), A = dem.alt, W = dem.w, H = dem.h, picos = [];
      for (let j = R; j < H - R; j += 2) for (let i = R; i < W - R; i += 2) {
        const v = A[j * W + i];
        let max = true;
        for (let dj = -R; dj <= R && max; dj += 2) for (let di = -R; di <= R; di += 2) if (A[(j + dj) * W + i + di] > v) { max = false; break; }
        if (max) picos.push([-25 + (i / (W - 1)) * 50, -37.25 + (j / (H - 1)) * 28.5, v]);
      }
      picos.sort((a, b) => b[2] - a[2]);
      // las cuatro cimas más altas, donde están de verdad: en el mapa suavizado dos cimas vecinas pueden fundirse en una
      const enDem = (X, Z) => {
        const u = ((X + 25) / 50) * (W - 1), v = ((Z + 37.25) / 28.5) * (H - 1), i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
        const i1 = Math.min(i + 1, W - 1), j1 = Math.min(j + 1, H - 1), a = A[j * W + i] + (A[j * W + i1] - A[j * W + i]) * fu, b = A[j1 * W + i] + (A[j1 * W + i1] - A[j1 * W + i]) * fu;
        return a + (b - a) * fv;
      };
      const cimas = CIMAS;
      for (const [X, Z, m] of cimas) { nuevaCota(X, Z, enDem(X, Z), m / 1000); cotas[cotas.length - 1].portada = true; }
      // rebecos de pie en cimas secundarias, lejos de las cotas para no amontonar
      for (const p of picos) {
        if (rebecos.length >= 3) break;
        if ([...cimas, ...rebecos.map((r) => [r.X, r.Z])].some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 5)) continue;
        rebecos.push({ X: p[0], Z: p[1], el: nuevo("path", { class: "mapa-rebeco" }, gDetalles) });
      }
    };
    const rebecoD = (x, y, s, f) => {
      const X = (u) => (x + u * s * f).toFixed(1), Y = (v) => (y - v * s).toFixed(1);
      // silueta rellena: lomo, cuello alzado, cabeza, cuernos en gancho y cuatro patas finas
      return `M${X(-0.5)} ${Y(0.5)}Q${X(-0.12)} ${Y(0.64)} ${X(0.26)} ${Y(0.55)}L${X(0.36)} ${Y(0.8)}Q${X(0.46)} ${Y(0.9)} ${X(0.62)} ${Y(0.8)}L${X(0.6)} ${Y(0.74)}L${X(0.46)} ${Y(0.7)}L${X(0.36)} ${Y(0.42)}Q${X(-0.04)} ${Y(0.33)} ${X(-0.44)} ${Y(0.38)}Z`
        + `M${X(0.44)} ${Y(0.86)}Q${X(0.44)} ${Y(1.06)} ${X(0.34)} ${Y(1.02)}`
        + `M${X(0.3)} ${Y(0.42)}L${X(0.33)} ${Y(0)}M${X(0.2)} ${Y(0.4)}L${X(0.17)} ${Y(0)}M${X(-0.32)} ${Y(0.38)}L${X(-0.38)} ${Y(0)}M${X(-0.22)} ${Y(0.37)}L${X(-0.2)} ${Y(0)}`;
    };

    // ---- bosques: arboledas de abetos en la ladera de detrás de cada proyecto ----
    const arboles = [];
    const gauss = (a, b) => Math.sqrt(-2 * Math.log(Math.max(1e-6, a))) * Math.cos(6.2832 * b);
    paradas.forEach((p, k) => {
      if (!p.marca || p.tipo !== "punto" || p.z == null) return;
      const lado = Math.sign(p.marca.x) || (k % 2 ? 1 : -1);
      const grupos = [[p.marca.x + lado * 5, p.z - 10, 3.2, 70], [p.marca.x - lado * 13, p.z - 15, 2.4, 40]];
      // cada arboleda son varias manchas apretadas (como se ven los hayedos y abetales desde lejos), no una nube de puntos
      grupos.forEach(([cx, cz, sg, nA], g) => {
        const nM = 4 + Math.floor(azarD(k * 17 + g) * 3), manchas = [];
        for (let m = 0; m < nM; m++) { const sm = k * 53 + g * 311 + m * 13; manchas.push([cx + gauss(azarD(sm), azarD(sm + 1)) * sg * 1.2, cz + gauss(azarD(sm + 2), azarD(sm + 3)) * sg * 0.75, 0.45 + azarD(sm + 4) * 0.5]); }
        for (let q = 0; q < nA * 1.4; q++) {
          const sem = k * 131 + g * 977 + q * 7, mm = manchas[q % nM];
          const X = mm[0] + gauss(azarD(sem), azarD(sem + 1)) * mm[2] * 1.4, Z = mm[1] + gauss(azarD(sem + 2), azarD(sem + 3)) * mm[2];
          if (arboles.some((a) => Math.abs(a[0] - X) < 0.32 && Math.abs(a[2] - Z) < 0.22)) continue;
          if (enRio(X, Z, 3.2) || enLago(X, Z, 1.2) || cercaPin(X, Z, 3.4) || cercaTitulo(X, Z, 2) || (zCosta > -1e4 && Z < orillaJ(X) + 5)) continue;
          const h = alturaJ(X, Z);
          if (h < 0.12 || h > 1.1) continue;
          arboles.push([X, h * EXAG, Z, 0.75 + azarD(sem + 4) * 0.5]);
        }
      });
    });
    // sotos de ribera: alisos en hilera a ambas orillas del río, a tramos (donde el ruido lo deja), más tupidos
    // en el valle bajo y nunca por encima de la cota de los bosques
    if (rioUni) for (let Z = -42; Z > (zCosta > -1e4 ? zCosta + 7 : -400); Z -= 0.55) {
      for (const lado of [-1, 1]) {
        const sem = Math.round(Z * 37) * 2 + (lado > 0 ? 1 : 0);
        if (ruidoJ(Z * 0.09 + lado * 3.1, 1.7) < 0.48) continue;
        const X = rioXJ(Z) + lado * (anchoRio(Z) + 0.7 + azarD(sem) * 1.6), Zq = Z + (azarD(sem + 1) - 0.5) * 0.4;
        if (cercaPin(X, Zq, 3.4) || cercaTitulo(X, Zq, 2) || enLago(X, Zq, 1.2) || arboles.some((a) => Math.abs(a[0] - X) < 0.32 && Math.abs(a[2] - Zq) < 0.22)) continue;
        const h = alturaJ(X, Zq);
        if (h < 0.05 || h > 1.1) continue;
        arboles.push([X, h * EXAG, Zq, 0.6 + azarD(sem + 2) * 0.35]);
      }
    }
    // de lejos hacia cerca, para que los árboles de delante tapen a los de detrás
    arboles.sort((a, b) => a[2] - b[2]);

    // ---- la costa: faro con su haz, un pueblo en la desembocadura, estelas y espuma ----
    const faro = zCosta > -1e4 ? (() => {
      const X = -9, Z = orillaJ(-9) + 1.4;
      const def = nuevo("defs", {}, gDetalles.ownerSVGElement);
      const grad = nuevo("linearGradient", { id: "mapa-haz-grad", gradientUnits: "userSpaceOnUse" }, def);
      nuevo("stop", { offset: "0", class: "mapa-haz__luz" }, grad);
      nuevo("stop", { offset: "1", class: "mapa-haz__fin" }, grad);
      return {
        X, Z, grad,
        haz: nuevo("path", { class: "mapa-haz", fill: "url(#mapa-haz-grad)" }, gDetalles),
        el: nuevo("path", { class: "mapa-faro" }, gDetalles),
        bandas: nuevo("path", { class: "mapa-faro__bandas" }, gDetalles),
      };
    })() : null;
    // el pueblo: casas apiñadas a las dos orillas de la desembocadura y la iglesia junto al mar
    const casas = [];
    if (zCosta > -1e4) {
      // como Gijón: el grueso del pueblo al oeste de la ría y un barrio pequeño al otro lado
      const zb = zCosta + 4.5, xr = rioXJ(zb) < 1e3 ? rioXJ(zb) : 4;
      for (let q = 0; q < 400 && casas.length < 34; q++) {
        const xb = xr + (azarD(q * 31) < 0.75 ? -(anchoRio(zb) + 6.5) : anchoRio(zb) + 5.5);
        // sin casas perdidas: nada más allá de 1,6 sigmas del centro del barrio
        const g1 = Math.max(-1.6, Math.min(1.6, gauss(azarD(q * 11 + 3), azarD(q * 13 + 5)))), g2 = Math.max(-1.6, Math.min(1.6, gauss(azarD(q * 17 + 7), azarD(q * 19 + 9))));
        const X = xb + g1 * 2.6, Z = zb + g2 * 1.7;
        if (Z < orillaJ(X) + 1.4 || enRio(X, Z, anchoRio(Z) + 3.2) || cercaPin(X, Z, 5.5) || casas.some((c) => Math.abs(c[0] - X) < 0.95 && Math.abs(c[1] - Z) < 0.7)) continue;
        casas.push([X, Z, 0.75 + azarD(q * 3) * 0.45, azarD(q * 23) < 0.35 ? 1 : 0, azarD(q * 29) < 0.5 ? 1 : -1]);
      }
      // la iglesia, en el extremo del pueblo que da al mar
      if (casas.length) {
        // la casa del barrio grande (al oeste de la ría) más cercana al mar que deje sitio a la nave sin pisar el pin
        // (si el pin de contacto no deja hueco, se acepta un poco más cerca de él; y si aun así no cabe, en el otro barrio)
        const junto = (filtro) => casas.filter(filtro).sort((a, b) => (a[1] - orillaJ(a[0])) - (b[1] - orillaJ(b[0])))[0];
        const sitio = junto((c) => c[0] < xr && !cercaPin(c[0] - 1.6, c[1], 6.5)) || junto((c) => c[0] < xr && !cercaPin(c[0] - 1.6, c[1], 3.5)) || junto((c) => !cercaPin(c[0] - 1.6, c[1], 6.5));
        if (sitio) casas.push([sitio[0] - 1.6, Math.max(orillaJ(sitio[0] - 1.6) + 1.6, sitio[1] - 0.6), 1.1, 2, 1]);
      }
      casas.sort((a, b) => a[1] - b[1]);
    }
    for (const b of barcos) b.estela = nuevo("path", { class: "mapa-estela" }, gDetalles);
    const estrellas = Array.from({ length: 110 }, (_, k) => [azarD(k * 17 + 1), azarD(k * 29 + 2) * 0.5, azarD(k * 5 + 3) * 6.28, 0.5 + azarD(k * 13) * 0.9]);

    // ---- el tiempo que hace ahora en Gijón (Open-Meteo, sin datos del visitante); se guarda media hora ----
    // viento (fuerza y hacia dónde sopla: en el mapa el norte es -Z y el este +X), nubosidad, y lluvia o nieve
    let viento = 0, vientoS = 0, cubierta = 0.35, cubiertaS = 0.35, lluvia = 0, lluviaS = 0, nieva = false;
    const dirV = [0.94, -0.34];   // por defecto, del oeste-suroeste, el viento dominante en Gijón
    const leerTiempo = (d) => {
      const c = d?.current || {};
      viento = limitar((c.wind_speed_10m ?? 0) / 35);
      if (c.wind_direction_10m != null) { const a = (c.wind_direction_10m * Math.PI) / 180; dirV[0] = -Math.sin(a); dirV[1] = Math.cos(a); }
      cubierta = limitar((c.cloud_cover ?? 35) / 100);
      const cod = c.weather_code ?? 0;
      nieva = (cod >= 71 && cod <= 77) || cod === 85 || cod === 86;
      lluvia = (cod >= 51 && cod <= 67) || (cod >= 80 && cod <= 82) || nieva || cod >= 95 ? limitar(0.3 + (c.precipitation ?? 0) / 4) : 0;
    };
    // ?tiempo=lluvia | nieve | viento | sol, para ver cada caso sin esperar a que llueva
    const tiempoForzado = new URLSearchParams(location.search).get("tiempo");
    if (tiempoForzado) leerTiempo({ current: { lluvia: { wind_speed_10m: 22, wind_direction_10m: 280, cloud_cover: 95, weather_code: 63, precipitation: 3 }, nieve: { wind_speed_10m: 10, wind_direction_10m: 330, cloud_cover: 100, weather_code: 73, precipitation: 1 }, viento: { wind_speed_10m: 32, wind_direction_10m: 250, cloud_cover: 50, weather_code: 3 }, sol: { wind_speed_10m: 4, wind_direction_10m: 20, cloud_cover: 5, weather_code: 0 } }[tiempoForzado] });
    else if (!reducir) {
      let guardado = null;
      try { guardado = JSON.parse(sessionStorage.getItem("pn-tiempo") || "null"); } catch (e) {}
      if (guardado && Date.now() - guardado.t < 18e5) leerTiempo(guardado.d);
      else fetch("https://api.open-meteo.com/v1/forecast?latitude=43.54&longitude=-5.66&current=wind_speed_10m,wind_direction_10m,cloud_cover,weather_code,precipitation")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (!d) return; leerTiempo(d); try { sessionStorage.setItem("pn-tiempo", JSON.stringify({ t: Date.now(), d })); } catch (e) {} })
        .catch(() => {});
    }
    // de dónde entra el sol (en x: +1 desde el este al alba, -1 desde el oeste a la tarde) y nieve en las cumbres según el mes
    const SOL_X = { alba: 1, dia: 0.3, tarde: -1, noche: 0 }[luz] ?? 0.3;
    const NIEVE = [1, 1, 1, 0.6, 0.25, 0, 0, 0, 0, 0, 0.6, 1][new Date().getMonth()];
    // niebla de valle según la hora: mucha al amanecer, poca a mediodía
    const NEBLINA = { alba: 1, dia: 0.45, tarde: 0.65, noche: 0.55 }[luz] ?? 0.45;

    // ---- ratón: altímetro, sustos de los pájaros y ondas al hacer clic ----
    const altimetro = document.createElement("div");
    altimetro.className = "mapa-altimetro";
    capa.appendChild(altimetro);
    let sobreUI = true, ratonXY = null, ratonV = 0, ratonT = 0;
    const INTERACTIVO = "a, button, input, textarea, select, label, .burbuja, .cabecera, .mapa-riel, .mapa-pin, .portada__texto";
    addEventListener("pointermove", (e) => {
      // rapidez del ratón (px/s, suavizada): un gesto brusco asusta a los pájaros desde más lejos
      if (ratonXY && e.timeStamp > ratonT) ratonV = mezclar(ratonV, Math.hypot(e.clientX - ratonXY[0], e.clientY - ratonXY[1]) / Math.max(0.008, (e.timeStamp - ratonT) / 1000), 0.35);
      ratonT = e.timeStamp; ratonXY = [e.clientX, e.clientY]; sobreUI = e.pointerType !== "mouse" || !!e.target.closest?.(INTERACTIVO); }, { passive: true });
    document.addEventListener("pointerleave", () => { ratonXY = null; });
    const ondasClic = [];
    addEventListener("pointerdown", (e) => {
      if (reducir || e.button > 0 || e.target.closest?.(INTERACTIVO)) return;
      // si el clic cae sobre el terreno, la onda se apoya en él y sigue el relieve
      ondasClic.push({ x: e.clientX, y: e.clientY, t: performance.now(), W: cursorAlt != null ? cursorKm.slice() : null });
      if (ondasClic.length > 4) ondasClic.shift();
      pedir();
    }, { passive: true });
    const brujula = document.querySelector(".portada__bajar");
    let rumbo = 180, cajaBrujula = null, cuentaBrujula = 0;

    // desde la portada, lo que queda detrás de los Picos no se ve: se mira si la visual choca con el relieve real
    const tapadoPorPicos = (ojo, P) => {
      if (ojo[2] < -37.25 || P[2] > -30) return false;
      for (let i = 1; i < 18; i++) {
        const f = i / 18, z = mezclar(ojo[2], P[2], f);
        if (z > -8.75 || z < -37.25) continue;
        const x = mezclar(ojo[0], P[0], f);
        if (x > -25 && x < 25 && alturaJ(x, z) * EXAG + 0.15 > mezclar(ojo[1], P[1], f)) return true;
      }
      return false;
    };

    // junto al mar: ¿la visual hacia un punto del agua choca con la tierra (la meseta y el acantilado)? El perfil de la costa
    // se mide una vez (cada medio km a lo ancho, cada medio km tierra adentro) y luego basta con mirar la tabla
    let perfilCosta = null;
    const tapadoCosta = (ojo, P) => {
      if (zCosta < -1e4 || ojo[2] <= P[2]) return false;
      if (!perfilCosta) {
        perfilCosta = [];
        for (let i = 0; i <= 200; i++) {
          const X = -50 + i * 0.5, o = orillaJ(X), alt = new Float32Array(15);
          for (let k = 0; k < 15; k++) alt[k] = alturaJ(X, o + k * 0.5) * EXAG;
          perfilCosta.push({ o, alt });
        }
      }
      const ent = (x) => perfilCosta[Math.max(0, Math.min(200, Math.round((x + 50) * 2)))];
      const zMax = Math.min(ojo[2], ent(P[0]).o + 7);
      if (zMax <= P[2]) return false;
      for (let i = 1; i <= 12; i++) {
        const z = P[2] + ((zMax - P[2]) * i) / 12, t = (z - P[2]) / (ojo[2] - P[2]);
        const x = P[0] + t * (ojo[0] - P[0]), y = P[1] + t * (ojo[1] - P[1]), e = ent(x), k = (z - e.o) / 0.5;
        if (k < 0) continue;
        const k0 = Math.min(13, Math.floor(k)), f = Math.min(1, k - k0);
        if (e.alt[k0] + (e.alt[k0 + 1] - e.alt[k0]) * f + 0.02 > y) return true;
      }
      return false;
    };
    // manchas suaves (humo y nubes): un degradado redondo que se estira al tamaño de cada bocanada
    const mancha = (col) => {
      const c = document.createElement("canvas"); c.width = c.height = 64;
      const g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, col); gr.addColorStop(0.45, col); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.globalAlpha = 1; g.fillRect(0, 0, 64, 64);
      // el centro pleno y el borde que se apaga: se ve como una bola de algodón, no como un punto
      return c;
    };
    const manchaTinta = mancha(COL.tinta), manchaPapel = mancha(COL.papel);
    const lienzoNubes = document.createElement("canvas"), cN = lienzoNubes.getContext("2d");
    let datosNubes = null;
    const rgbDe = (col) => { const c = document.createElement("canvas"); c.width = c.height = 1; const g = c.getContext("2d"); g.fillStyle = col; g.fillRect(0, 0, 1, 1); return g.getImageData(0, 0, 1, 1).data; };
    const rgbTinta = rgbDe(COL.tinta), rgbPapel = rgbDe(COL.papel);
    // inversa de una matriz 4x4 (por columnas, como las de WebGL)
    const inversa4 = (m) => {
      const r = new Float32Array(16);
      r[0] = m[5]*m[10]*m[15]-m[5]*m[11]*m[14]-m[9]*m[6]*m[15]+m[9]*m[7]*m[14]+m[13]*m[6]*m[11]-m[13]*m[7]*m[10];
      r[4] = -m[4]*m[10]*m[15]+m[4]*m[11]*m[14]+m[8]*m[6]*m[15]-m[8]*m[7]*m[14]-m[12]*m[6]*m[11]+m[12]*m[7]*m[10];
      r[8] = m[4]*m[9]*m[15]-m[4]*m[11]*m[13]-m[8]*m[5]*m[15]+m[8]*m[7]*m[13]+m[12]*m[5]*m[11]-m[12]*m[7]*m[9];
      r[12] = -m[4]*m[9]*m[14]+m[4]*m[10]*m[13]+m[8]*m[5]*m[14]-m[8]*m[6]*m[13]-m[12]*m[5]*m[10]+m[12]*m[6]*m[9];
      r[1] = -m[1]*m[10]*m[15]+m[1]*m[11]*m[14]+m[9]*m[2]*m[15]-m[9]*m[3]*m[14]-m[13]*m[2]*m[11]+m[13]*m[3]*m[10];
      r[5] = m[0]*m[10]*m[15]-m[0]*m[11]*m[14]-m[8]*m[2]*m[15]+m[8]*m[3]*m[14]+m[12]*m[2]*m[11]-m[12]*m[3]*m[10];
      r[9] = -m[0]*m[9]*m[15]+m[0]*m[11]*m[13]+m[8]*m[1]*m[15]-m[8]*m[3]*m[13]-m[12]*m[1]*m[11]+m[12]*m[3]*m[9];
      r[13] = m[0]*m[9]*m[14]-m[0]*m[10]*m[13]-m[8]*m[1]*m[14]+m[8]*m[2]*m[13]+m[12]*m[1]*m[10]-m[12]*m[2]*m[9];
      r[2] = m[1]*m[6]*m[15]-m[1]*m[7]*m[14]-m[5]*m[2]*m[15]+m[5]*m[3]*m[14]+m[13]*m[2]*m[7]-m[13]*m[3]*m[6];
      r[6] = -m[0]*m[6]*m[15]+m[0]*m[7]*m[14]+m[4]*m[2]*m[15]-m[4]*m[3]*m[14]-m[12]*m[2]*m[7]+m[12]*m[3]*m[6];
      r[10] = m[0]*m[5]*m[15]-m[0]*m[7]*m[13]-m[4]*m[1]*m[15]+m[4]*m[3]*m[13]+m[12]*m[1]*m[7]-m[12]*m[3]*m[5];
      r[14] = -m[0]*m[5]*m[14]+m[0]*m[6]*m[13]+m[4]*m[1]*m[14]-m[4]*m[2]*m[13]-m[12]*m[1]*m[6]+m[12]*m[2]*m[5];
      r[3] = -m[1]*m[6]*m[11]+m[1]*m[7]*m[10]+m[5]*m[2]*m[11]-m[5]*m[3]*m[10]-m[9]*m[2]*m[7]+m[9]*m[3]*m[6];
      r[7] = m[0]*m[6]*m[11]-m[0]*m[7]*m[10]-m[4]*m[2]*m[11]+m[4]*m[3]*m[10]+m[8]*m[2]*m[7]-m[8]*m[3]*m[6];
      r[11] = -m[0]*m[5]*m[11]+m[0]*m[7]*m[9]+m[4]*m[1]*m[11]-m[4]*m[3]*m[9]-m[8]*m[1]*m[7]+m[8]*m[3]*m[5];
      r[15] = m[0]*m[5]*m[10]-m[0]*m[6]*m[9]-m[4]*m[1]*m[10]+m[4]*m[2]*m[9]+m[8]*m[1]*m[6]-m[8]*m[2]*m[5];
      const det = m[0]*r[0]+m[1]*r[4]+m[2]*r[8]+m[3]*r[12];
      for (let i = 0; i < 16; i++) r[i] /= det || 1;
      return r;
    };
    const deNoche = luz === "noche";
    // dónde hay nube: el mismo ruido que el shader usa para su sombra, para que cada nube vaya encima de su sombra
    const nubeJ = (X, Z, tt) => {
      const k = tt * (0.03 + 0.07 * vientoS), r = ruidoJ(X * 0.028 - dirV[0] * k, Z * 0.028 - dirV[1] * k);
      const a = 0.64 - 0.14 * cubiertaS, b = 0.84 - 0.1 * cubiertaS;
      return suave(limitar((r - a) / (b - a)));
    };

    // ---- sólidos sencillos en 3D (casas, iglesia, faro): vértices locales, caras y qué caras son muros ----
    // un sólido convexo se pinta solo con sus caras de cara a la cámara; la normal se orienta hacia fuera con su centro
    const SOL = [-0.45, 0.78, 0.43];       // de dónde viene la luz (arriba a la izquierda, como en un mapa)
    const local3D = (P, giro, v) => { const c = Math.cos(giro), s = Math.sin(giro); return [P[0] + v[0] * c - v[2] * s, P[1] + v[1], P[2] + v[0] * s + v[2] * c]; };
    const solido = (v, f, muros, extra) => {
      const c = [0, 1, 2].map((n) => v.reduce((a, p) => a + p[n], 0) / v.length);
      return { v, f, muros: new Set(muros), c, ...extra };
    };
    // muros y tejado a dos aguas; la cumbrera va a lo largo (eje x local); cada muro empieza por su arista de suelo
    const nave = (w, d, hw, hr, ox = 0) => solido(
      [[-w, 0, -d], [w, 0, -d], [w, 0, d], [-w, 0, d], [-w, hw, -d], [w, hw, -d], [w, hw, d], [-w, hw, d], [-w, hr, 0], [w, hr, 0]].map((p) => [p[0] + ox, p[1], p[2]]),
      [[0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 9, 5], [3, 0, 4, 8, 7], [4, 5, 9, 8], [6, 7, 8, 9]], [0, 1, 2, 3], { hw });
    const prisma = (x0, x1, y0, y1, z0, z1, punta) => {
      const v = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
      const f = [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
      if (punta != null) { v.push([(x0 + x1) / 2, punta, (z0 + z1) / 2]); f.push([4, 5, 8], [5, 6, 8], [6, 7, 8], [7, 4, 8]); } else f.push([4, 5, 6, 7]);
      return solido(v, f, [], {});
    };
    function casa3D(k, chimenea) {
      const w = 0.32 * k, d = 0.24 * k, hw = 0.26 * k, hr = 0.46 * k, lista = [nave(w, d, hw, hr)];
      if (chimenea) { const yb = hw + (hr - hw) * 0.4; lista.push(prisma(w * 0.38, w * 0.52, yb, hr + 0.08 * k, -d * 0.6, -d * 0.42)); }
      return lista;
    }
    function iglesia3D(k, lado) {
      const w = 0.62 * k, d = 0.3 * k, t = 0.2 * k, x = lado * (w + t * 1.05), alto = 1.25 * k, punta = 1.75 * k;
      return [nave(w, d, 0.42 * k, 0.68 * k), prisma(x - t, x + t, 0, alto, -t, t, punta),
        Object.assign(solido([[x, punta, 0]], [], [], {}), { cruz: [[x, punta, 0], [x, punta + 0.3 * k, 0], [x - 0.09 * k, punta + 0.21 * k, 0], [x + 0.09 * k, punta + 0.21 * k, 0]] })];
    }
    // las caras visibles en pantalla, con su sombra y, en los muros, el hueco de una ventana
    function solidoEnPantalla(vp, ojo, sol, P, giro) {
      if (!sol.f.length) return [];
      const W = sol.v.map((v) => local3D(P, giro, v)), C = local3D(P, giro, sol.c), Q = W.map((p) => enPantalla(vp, p));
      if (Q.some((q) => q[2] < 0.5)) return null;
      const caras = [];
      sol.f.forEach((f, i) => {
        const a = W[f[0]], b = W[f[1]], c = W[f[2]];
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        if (n[0] * (a[0] - C[0]) + n[1] * (a[1] - C[1]) + n[2] * (a[2] - C[2]) < 0) n = n.map((x) => -x);
        if (n[0] * (ojo[0] - a[0]) + n[1] * (ojo[1] - a[1]) + n[2] * (ojo[2] - a[2]) <= 0) return;
        const l = Math.hypot(...n) || 1, luzC = (n[0] * SOL[0] + n[1] * SOL[1] + n[2] * SOL[2]) / l;
        // los tejados, algo más oscuros que los muros (como la teja frente a la cal); la cara a la sombra, más
        const tejado = sol.hw && !sol.muros.has(i);
        const cara = { q: f.map((j) => Q[j]), sombra: tejado ? 0.16 + 0.26 * (1 - limitar(luzC)) : 0.24 * Math.pow(1 - limitar(luzC), 1.5), muro: sol.muros.has(i), i };
        if (cara.muro && sol.hw) {
          // ventana: en medio del muro, a media altura
          const m = [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2], e = [(b[0] - a[0]) * 0.16, (b[2] - a[2]) * 0.16], y0 = a[1] + sol.hw * 0.32, y1 = a[1] + sol.hw * 0.66;
          cara.ventana = [[m[0] - e[0], y0, m[1] - e[1]], [m[0] + e[0], y0, m[1] + e[1]], [m[0] + e[0], y1, m[1] + e[1]], [m[0] - e[0], y1, m[1] - e[1]]].map((p) => enPantalla(vp, p));
        }
        caras.push(cara);
      });
      return caras;
    }

    // envolvente convexa de puntos de pantalla (cadena monótona)
    const envolvente = (pts) => {
      const p = pts.map((q) => [q[0], q[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), x = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const lo = [], hi = [];
      for (const q of p) { while (lo.length > 1 && x(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
      for (const q of p.reverse()) { while (hi.length > 1 && x(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
      return lo.slice(0, -1).concat(hi.slice(0, -1));
    };
    // lo que va en el SVG (se llama con la cámara de cada fotograma)
    function extrasSVG(vp, ojo, niebla, n, presencia, tt, dt) {
      buscarPicos();
      vientoS += (viento - vientoS) * 0.02;
      cubiertaS += (cubierta - cubiertaS) * 0.02;
      lluviaS += (lluvia - lluviaS) * 0.02;
      const nieblaO = (P) => 1 - limitar((Math.hypot(P[0] - ojo[0], P[1] - ojo[1], P[2] - ojo[2]) - niebla * 0.5) / (niebla * 0.42));
      const fuera = (s) => s[2] < 0.5 || s[0] < -60 || s[0] > vw + 60 || s[1] < -60 || s[1] > vh + 60;

      // senda: tres trazos según la distancia, cortados donde no se ve
      const d = ["", "", ""], ultimo = [-9, -9, -9];
      for (let k = 0; k < senda.length; k++) {
        const s = senda[k];
        if (s.oculto || Math.abs(s.z - ojo[2]) > niebla * 1.05) continue;
        if (!s.y) s.y = alturaJ(s.x, s.z) * EXAG + 0.06;
        // lo que queda detrás de la sierra solo aparece cuando la cámara ya la ha cruzado
        const P = [s.x, s.y, s.z], o = nieblaO(P) * (s.z < -37.25 ? limitar((-20 - ojo[2]) / 17) : 1);
        if (o < 0.05 || tapadoPorPicos(ojo, P)) continue;
        const q = enPantalla(vp, P);
        if (fuera(q)) continue;
        const b = o > 0.66 ? 0 : o > 0.33 ? 1 : 2;
        d[b] += (ultimo[b] === k - 1 ? "L" : "M") + q[0].toFixed(1) + " " + q[1].toFixed(1);
        ultimo[b] = k;
      }
      sendaEl.forEach((el, k) => el.setAttribute("d", d[k] || "M0 0"));

      // puentes: de piedra, a la asturiana (como el de Cangas de Onís): tablero con lomo, un arco alto y pretil macizo.
      // el cuerpo va relleno de papel para tapar las líneas del cauce
      for (const pt of puentes) {
        const yA = alturaJ(...pt.A) * EXAG, yB = alturaJ(...pt.B) * EXAG, yd = Math.max(yA, yB) + 0.08;
        const yLecho = Math.min(alturaJ(...pt.M) * EXAG, yd - 0.45);
        const p3 = (E, y) => enPantalla(vp, [E[0], y, E[1]]);
        // el arco arranca junto al agua y su clave queda justo bajo el tablero
        const yS = yLecho + 0.08, a = p3(pt.A, yd), b = p3(pt.B, yd), aL = p3(pt.A, yS), bL = p3(pt.B, yS);
        const ctl = p3(pt.M, 2 * (yd - 0.14) - yS), o = nieblaO([pt.M[0], yd, pt.M[1]]);
        if (o < 0.05 || [a, b, aL, bL].some(fuera) || ctl[2] < 0.5 || Math.hypot(b[0] - a[0], b[1] - a[1]) > vw * 0.6) { pt.el.style.display = pt.bar.style.display = pt.lejos.style.display = "none"; continue; }
        pt.el.style.display = pt.bar.style.display = pt.lejos.style.display = "";
        const f = (q) => q[0].toFixed(1) + " " + q[1].toFixed(1);
        // el puente tiene anchura: se dibuja el pretil de este lado entero y, detrás, el tablero y el pretil del otro lado
        const pz = [-pt.u[1], pt.u[0]], cerca = Math.sign(pz[0] * (ojo[0] - pt.M[0]) + pz[1] * (ojo[2] - pt.M[1])) || 1, ANCHO = 0.36;
        const enL = (t, l) => [mezclar(pt.A[0], pt.B[0], t) + pz[0] * ANCHO * l, mezclar(pt.A[1], pt.B[1], t) + pz[1] * ANCHO * l];
        const en = (t) => enL(t, cerca);
        const lomo = 0.38, pretil = 0.24, N = 14;
        const yT = (t) => yd + lomo * Math.sin(Math.PI * t);
        const yClave = yd + lomo - 0.22, ARR = 0.13;
        // contorno: lo alto del pretil de orilla a orilla, baja al agua en el estribo, el arco de vuelta y el otro estribo
        let dC = "";
        for (let i = 0; i <= N; i++) { const t = i / N; dC += (i ? "L" : "M") + f(p3(en(t), yT(t) + pretil)); }
        dC += "L" + f(p3(en(1), yS)) + "L" + f(p3(en(1 - ARR), yS));
        for (let i = 1; i < N; i++) { const u = 1 - i / N, t = mezclar(ARR, 1 - ARR, u); dC += "L" + f(p3(en(t), yS + (yClave - yS) * Math.pow(Math.sin(Math.PI * u), 0.75))); }
        dC += "L" + f(p3(en(ARR), yS)) + "L" + f(p3(en(0), yS)) + "Z";
        pt.el.setAttribute("d", dC);
        let dL = "";
        for (let i = 0; i <= N; i++) { const t = i / N; dL += (i ? "L" : "M") + f(p3(en(t), yT(t) + pretil)); }
        for (let i = N; i >= 0; i--) { const t = i / N; dL += "L" + f(p3(enL(t, -cerca), yT(t) + pretil)); }
        pt.lejos.setAttribute("d", dL + "Z");
        // la línea del tablero (donde se pisa) por dentro del pretil
        let dB = "";
        for (let i = 0; i <= N; i++) { const t = i / N; dB += (i ? "L" : "M") + f(p3(en(t), yT(t))); }
        // dovelas: marcas cortas alrededor del arco, si el puente se ve lo bastante grande
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 70) {
          for (let k = 1; k < 8; k++) {
            const u = k / 8, t = mezclar(ARR, 1 - ARR, u), y0 = yS + (yClave - yS) * Math.pow(Math.sin(Math.PI * u), 0.75);
            dB += "M" + f(p3(en(t), y0)) + "L" + f(p3(en(mezclar(t, 0.5, -0.06)), y0 + 0.13));
          }
        }
        pt.bar.setAttribute("d", dB);
        pt.el.style.opacity = pt.bar.style.opacity = pt.lejos.style.opacity = (o * 0.9).toFixed(3);
      }

      // cotas: la tinta se apaga antes que las líneas, para que no floten sobre cimas que ya no se ven
      for (const c of cotas) {
        // las cimas de la portada se leen de perfil; vistas desde encima, la cota flotaría sobre la ladera
        const P = [c.X, c.h * EXAG + 0.15, c.Z], s = enPantalla(vp, P);
        const pend = (ojo[1] - P[1]) / Math.max(1, Math.hypot(ojo[0] - P[0], ojo[2] - P[2]));
        const o = nieblaO(P) * (c.portada ? 1 - suave(limitar((pend - 0.18) / 0.22)) : 1);
        // la etiqueta no cabe pegada al borde derecho: mejor no enseñarla a medias
        if (o < 0.08 || fuera(s) || s[0] > vw - 52 || s[0] < 8) { c.g.style.display = "none"; continue; }
        c.g.style.display = "";
        c.g.setAttribute("transform", `translate(${s[0].toFixed(1)} ${s[1].toFixed(1)})`);
        c.g.style.opacity = (o * o * 0.9).toFixed(3);
      }

      // rebecos: se giran hacia donde pasa la cámara
      for (const r of rebecos) {
        const h = alturaJ(r.X, r.Z), P = [r.X, h * EXAG - 0.1, r.Z], s = enPantalla(vp, P);
        const pend = (ojo[1] - P[1]) / Math.max(1, Math.hypot(ojo[0] - P[0], ojo[2] - P[2]));
        const o = nieblaO(P) * (1 - suave(limitar((pend - 0.18) / 0.22)));
        if (o < 0.15 || fuera(s)) { r.el.style.display = "none"; continue; }
        r.el.style.display = "";
        const t = Math.min(14, Math.max(9, 340 / s[2]));
        r.f = (r.f ?? 1) + ((ojo[0] > r.X ? 1 : -1) - (r.f ?? 1)) * 0.06;
        r.el.setAttribute("d", rebecoD(s[0], s[1], t, Math.abs(r.f) < 0.15 ? Math.sign(r.f || 1) * 0.15 : r.f));
        r.el.style.opacity = (o * o).toFixed(3);
      }
      // faro en 3D: torre troncocónica con dos bandas, galería, linterna y cúpula; el haz barre el mar y se apaga a lo lejos
      if (faro) {
        const h = alturaJ(faro.X, faro.Z) * EXAG, B = [faro.X, h, faro.Z], T = [faro.X, h + 1.5, faro.Z];
        const sb = enPantalla(vp, B), st = enPantalla(vp, T), o = nieblaO(B), H = sb[1] - st[1];
        const N = 18, anillo = (y, r) => Array.from({ length: N }, (_, i) => { const a = (i / N) * Math.PI * 2; return [faro.X + Math.cos(a) * r, h + y, faro.Z + Math.sin(a) * r]; });
        const radio = (y) => mezclar(0.3, 0.19, y / 1.17);
        const partes = [[anillo(0, 0.3), anillo(1.17, 0.19)], [anillo(1.17, 0.28), anillo(1.21, 0.28)], [anillo(1.21, 0.14), anillo(1.38, 0.14)], [anillo(1.38, 0.16), [[faro.X, h + 1.52, faro.Z]]]];
        const proy = partes.map((pp) => pp.flat().map((p) => enPantalla(vp, p)));
        if (o < 0.05 || fuera(sb) || fuera(st) || H > 260 || H < 3 || proy.some((l) => l.some((q) => q[2] < 0.5))) { faro.el.style.display = faro.bandas.style.display = faro.haz.style.display = "none"; }
        else {
          faro.el.style.display = faro.bandas.style.display = faro.haz.style.display = "";
          const f = (q) => q[0].toFixed(1) + " " + q[1].toFixed(1);
          faro.el.setAttribute("d", proy.map((l) => { const c = envolvente(l); return "M" + c.map(f).join("L") + "Z"; }).join(""));
          // bandas: solo las caras de la torre que miran a la cámara
          let dB = "";
          for (const [y0, y1] of [[0.3, 0.5], [0.72, 0.915]]) {
            const a0 = anillo(y0, radio(y0)), a1 = anillo(y1, radio(y1));
            for (let i = 0; i < N; i++) {
              const j = (i + 1) % N, am = (i + 0.5) / N * Math.PI * 2;
              if (Math.cos(am) * (ojo[0] - faro.X) + Math.sin(am) * (ojo[2] - faro.Z) <= 0.05) continue;
              dB += "M" + [a0[i], a0[j], a1[j], a1[i]].map((p) => f(enPantalla(vp, p))).join("L") + "Z";
            }
          }
          faro.bandas.setAttribute("d", dB || "M0 0");
          const lamp = [T[0], h + 1.5 * 0.86, T[2]], a = -Math.PI / 2 + Math.sin(tt * 0.35) * 1.25;
          const fin = (da) => enPantalla(vp, [lamp[0] + Math.cos(a + da) * 30, lamp[1] - 0.6, lamp[2] + Math.sin(a + da) * 30]);
          const sl = enPantalla(vp, lamp), f1 = fin(-0.06), f2 = fin(0.06);
          if (f1[2] > 0.5 && f2[2] > 0.5) {
            faro.haz.setAttribute("d", `M${sl[0].toFixed(1)} ${sl[1].toFixed(1)}L${f1[0].toFixed(1)} ${f1[1].toFixed(1)}L${f2[0].toFixed(1)} ${f2[1].toFixed(1)}Z`);
            faro.grad.setAttribute("x1", sl[0].toFixed(1)); faro.grad.setAttribute("y1", sl[1].toFixed(1));
            faro.grad.setAttribute("x2", ((f1[0] + f2[0]) / 2).toFixed(1)); faro.grad.setAttribute("y2", ((f1[1] + f2[1]) / 2).toFixed(1));
          } else faro.haz.style.display = "none";
          faro.el.style.opacity = faro.bandas.style.opacity = o.toFixed(3);
          faro.haz.style.opacity = o.toFixed(3);
        }
      }

      // estelas detrás de los veleros: una uve corta que se abre y se pierde
      for (const b of barcos) {
        const v = Math.cos(tt * 0.05 + b.t), sx = b.x + Math.sin(tt * 0.05 + b.t) * 3, dir = v >= 0 ? 1 : -1;
        // la uve nace en la popa: el casco se dibuja en píxeles, así que se pasa su largo a unidades del mapa
        const sB = enPantalla(vp, [sx, -0.1, b.z]), sU = enPantalla(vp, [sx + 1, -0.1, b.z]);
        const tB = Math.min(16, Math.max(3, 300 * b.t / Math.max(0.5, sB[2]))), popa = Math.min(3, (0.8 * tB) / Math.max(1, Math.abs(sU[0] - sB[0])));
        const P = [sx - dir * popa, -0.08, b.z], o = nieblaO(P) * (b.visible ?? 1);
        const s0 = enPantalla(vp, P), s1 = enPantalla(vp, [sx - dir * (popa + 3.4), -0.08, b.z - 0.75]), s2 = enPantalla(vp, [sx - dir * (popa + 3.4), -0.08, b.z + 0.75]);
        if (o < 0.05 || fuera(s0) || s1[2] < 0.5 || s2[2] < 0.5) { b.estela.style.display = "none"; continue; }
        b.estela.style.display = "";
        b.estela.setAttribute("d", `M${s1[0].toFixed(1)} ${s1[1].toFixed(1)}L${s0[0].toFixed(1)} ${s0[1].toFixed(1)}L${s2[0].toFixed(1)} ${s2[1].toFixed(1)}`);
        b.estela.style.opacity = (o * Math.min(1, Math.abs(v) * 2) * 0.55).toFixed(3);
      }

      // altímetro junto al cursor
      if (ratonXY && !sobreUI && cursorAlt != null && !reducir) {
        // cerca del mar el relieve está exagerado para que se lea: los metros se rebajan hasta la costa
        const fC = zCosta > -1e4 && cursorKm ? mezclar(0.3, 1, limitar((cursorKm[1] - zCosta) / 60)) : 1;
        altimetro.textContent = cursorAlt <= 0.005 ? "nivel del mar" : fmtM(Math.max(1, cursorAlt * 1000 * fC)) + " m";
        altimetro.style.transform = `translate(${(ratonXY[0] + 16).toFixed(0)}px, ${(ratonXY[1] + 14).toFixed(0)}px)`;
        altimetro.classList.add("visible");
      } else altimetro.classList.remove("visible");

      // brújula de la portada: apunta a la siguiente parada
      if (brujula && n <= 1) {
        if (!cajaBrujula || ++cuentaBrujula % 30 === 0) { const r = brujula.getBoundingClientRect(); cajaBrujula = [r.left + r.width / 2, r.top + r.height / 2]; }
        const sig = paradas[Math.min(paradas.length - 1, n + 1)];
        let obj = 180;
        if (sig.pose) {
          const s = enPantalla(vp, sig.pose.T);
          if (s[2] > 0.5) obj = (Math.atan2(s[0] - cajaBrujula[0], -(s[1] - cajaBrujula[1])) * 180) / Math.PI;
        }
        rumbo += ((((obj - rumbo) % 360) + 540) % 360 - 180) * 0.08;
        brujula.style.setProperty("--rumbo", rumbo.toFixed(1) + "deg");
      }
    }

    // lo que va en el lienzo de puntos (después de las figuras)
    function extrasLienzo(vp, ojo, niebla, n, presencia, tt) {
      const nieblaO = (P) => 1 - limitar((Math.hypot(P[0] - ojo[0], P[1] - ojo[1], P[2] - ojo[2]) - niebla * 0.5) / (niebla * 0.42));
      cP.fillStyle = COL.tinta; cP.strokeStyle = COL.tinta;

      // estrellas de noche, solo por encima del horizonte
      if (luz === "noche") {
        const hz = enPantalla(vp, [ojo[0], (n === 0 ? 2.8 : 1.6) * EXAG, ojo[2] - niebla * 0.9]);
        // en la portada, el cielo es la franja que queda sobre los Picos
        const techo = n === 0 ? vh * (movil ? 0.27 : 0.17) : hz[2] > 0.5 ? hz[1] - 14 : vh * 0.3;
        for (const [u, v, f, r] of estrellas) {
          const y = CABECERA + v * 2 * (techo - CABECERA);
          if (y > techo || techo <= CABECERA) continue;
          cP.globalAlpha = 0.7 * limitar((techo - y) / 24) * (0.55 + 0.45 * Math.sin(tt * 1.3 + f));
          cP.beginPath(); cP.arc(u * vw, y, r, 0, Math.PI * 2); cP.fill();
        }
      }

      // bosques: abetos de tinta (un triángulo y un tronco), en cuatro tandas según la niebla
      const tandas = [[], [], [], []];
      for (const a of arboles) {
        if (Math.abs(a[2] - ojo[2]) > niebla) continue;
        const o = nieblaO(a);
        if (o < 0.08) continue;
        const s = enPantalla(vp, a);
        if (s[2] < 0.5 || s[0] < -8 || s[0] > vw + 8 || s[1] < -8 || s[1] > vh + 12) continue;
        tandas[Math.min(3, Math.floor(o * 4))].push([s[0], s[1], Math.min(5.5, Math.max(0.9, (125 * a[3]) / s[2]))]);
      }
      cP.lineCap = "round";
      tandas.forEach((lista, k) => {
        if (!lista.length) return;
        cP.beginPath();
        // de cerca el abeto lleva dos pisos de ramas; de lejos basta un triángulo
        for (const [x, y, r] of lista) {
          if (r > 2.2) {
            cP.moveTo(x, y - r * 3.2); cP.lineTo(x - r * 0.72, y - r * 1.75); cP.lineTo(x + r * 0.72, y - r * 1.75); cP.closePath();
            cP.moveTo(x, y - r * 2.35); cP.lineTo(x - r, y - r * 0.55); cP.lineTo(x + r, y - r * 0.55); cP.closePath();
          } else { cP.moveTo(x, y - r * 3.1); cP.lineTo(x - r, y - r * 0.55); cP.lineTo(x + r, y - r * 0.55); cP.closePath(); }
        }
        cP.globalAlpha = 0.7 * (k + 0.5) / 4; cP.fill();
        cP.beginPath();
        for (const [x, y, r] of lista) { cP.moveTo(x, y - r * 0.55); cP.lineTo(x, y); }
        cP.lineWidth = 1; cP.stroke();
      });

      // pueblo en 3D: casas de muros y tejado a dos aguas (alguna con chimenea) y la iglesia con su torre y chapitel,
      // cada una girada a su aire; caras de papel con el canto en tinta, la cara a la sombra algo más oscura; de noche, ventanas encendidas
      if (casas.length && Math.abs(ojo[2] - zCosta) < niebla * 1.1) {
        cP.lineWidth = 0.9; cP.lineJoin = "round";
        const objs = [], humos = [];
        for (const c of casas) {
          const [X, Z, k, tipo] = c;
          const P = [X, alturaJ(X, Z) * EXAG - 0.03, Z], o = nieblaO(P);
          if (o < 0.08) continue;
          const s = enPantalla(vp, P);
          if (s[2] < 0.5 || s[0] < -60 || s[0] > vw + 60 || s[1] < -80 || s[1] > vh + 40) continue;
          if (c.giro == null) c.giro = (azarD(X * 13 + Z * 7) - 0.5) * 0.7 + (azarD(X * 5 + Z * 11) < 0.3 ? Math.PI / 2 : 0);
          if (tipo === 1) humos.push({ P: local3D(P, c.giro, [0.144 * k, 0.54 * k, -0.122 * k]), k, o, sem: X * 3.1 + Z });
          for (const sol of (c.solidos ||= tipo === 2 ? iglesia3D(k, c[4]) : casa3D(k, tipo === 1))) objs.push({ sol, P, giro: c.giro, o, d: Math.hypot(P[0] + sol.c[0] - ojo[0], P[2] + sol.c[2] - ojo[2]), X, Z });
        }
        // de lejos a cerca: lo de delante tapa lo de detrás
        objs.sort((a, b) => b.d - a.d);
        for (const ob of objs) {
          const caras = solidoEnPantalla(vp, ojo, ob.sol, ob.P, ob.giro);
          if (!caras) continue;
          cP.globalAlpha = ob.o;
          for (const cr of caras) {
            cP.beginPath(); cr.q.forEach((q, i) => (i ? cP.lineTo(q[0], q[1]) : cP.moveTo(q[0], q[1]))); cP.closePath();
            cP.fillStyle = COL.papel; cP.fill();
            if (cr.sombra > 0.02) { cP.globalAlpha = ob.o * cr.sombra; cP.fillStyle = COL.tinta; cP.fill(); cP.globalAlpha = ob.o; }
            cP.stroke();
            if (luz === "noche" && cr.muro && azarD(ob.X * 7 + ob.Z + cr.i) > 0.35) {
              const v = cr.ventana;
              if (v) { cP.fillStyle = COL.luz; cP.globalAlpha = ob.o * (0.75 + 0.25 * Math.sin(tt * 0.7 + ob.X * 3)); cP.beginPath(); v.forEach((q, i) => (i ? cP.lineTo(q[0], q[1]) : cP.moveTo(q[0], q[1]))); cP.fill(); cP.globalAlpha = ob.o; }
            }
          }
          if (ob.sol.cruz) {
            const a = enPantalla(vp, local3D(ob.P, ob.giro, ob.sol.cruz[0])), b = enPantalla(vp, local3D(ob.P, ob.giro, ob.sol.cruz[1])), m1 = enPantalla(vp, local3D(ob.P, ob.giro, ob.sol.cruz[2])), m2 = enPantalla(vp, local3D(ob.P, ob.giro, ob.sol.cruz[3]));
            cP.beginPath(); cP.moveTo(a[0], a[1]); cP.lineTo(b[0], b[1]); cP.moveTo(m1[0], m1[1]); cP.lineTo(m2[0], m2[1]); cP.stroke();
          }
        }
        // humo de las chimeneas: bocanadas que suben y se tumban hacia donde sopla el viento
        // bocanadas blandas que se hinchan al subir y se deshacen, no puntos
        if (!reducir) for (const h of humos) {
          for (let i = 0; i < 14; i++) {
            // sube en vertical y, cuanto más viento, antes se tumba (la curva crece con el cuadrado de la altura)
            const f = (((tt * 0.16 + i / 14 + h.sem) % 1) + 1) % 1, tumba = (0.2 + 1.6 * vientoS) * f * f, alto = (0.2 + 1.9 * f) * (1 - 0.45 * vientoS);
            const bam = Math.sin(tt * 0.9 + i * 2.3 + h.sem) * 0.12 * f;
            const Q = [h.P[0] + (dirV[0] * tumba - dirV[1] * bam) * h.k, h.P[1] + alto * h.k, h.P[2] + (dirV[1] * tumba + dirV[0] * bam) * h.k];
            const s = enPantalla(vp, Q), b = enPantalla(vp, [Q[0] + (0.07 + 0.42 * f) * h.k, Q[1], Q[2]]);
            if (s[2] < 0.5) continue;
            const r = Math.max(1.5, Math.hypot(b[0] - s[0], b[1] - s[1]));
            cP.globalAlpha = h.o * (deNoche ? 0.3 : 0.2) * Math.sin(Math.min(1, f * 4) * Math.PI / 2) * Math.pow(1 - f, 1.4);
            cP.drawImage(manchaTinta, s[0] - r, s[1] - r, 2 * r, 2 * r);
          }
        }
        cP.globalAlpha = 1;
        cP.fillStyle = COL.tinta;
      }

      // ---- el tiempo de Gijón sobre el mapa ----
      if (!reducir) {
        const fr = (x) => x - Math.floor(x);
        // viento: rachas, hilos finos que se deslizan pegados al terreno hacia donde sopla
        if (vientoS > 0.12) {
          const M = Math.round((movil ? 8 : 14) + (movil ? 14 : 26) * vientoS), L = 3 + 4 * vientoS, lat = [-dirV[1], dirV[0]];
          cP.lineWidth = 1; cP.lineCap = "round";
          for (let i = 0; i < M; i++) {
            const ciclo = tt * (0.18 + 0.22 * vientoS) + azarD(i * 7 + 1), vuelta = Math.floor(ciclo), f = ciclo - vuelta, sem = i * 31 + vuelta * 17;
            const X0 = ojo[0] + (azarD(sem) - 0.5) * 34, Z0 = ojo[2] - 4 - azarD(sem + 3) * 26;
            const o = Math.sin(f * Math.PI) * nieblaO([X0, 0, Z0]);
            if (o < 0.03) continue;
            cP.globalAlpha = o * 0.5;
            cP.beginPath();
            let primero = true;
            for (let k = 0; k <= 10; k++) {
              const d = (f - 0.5) * L * 2 + (k / 10) * L * 0.5, ond = Math.sin(d * 1.7 + i) * 0.12;
              const X = X0 + dirV[0] * d + lat[0] * ond, Z = Z0 + dirV[1] * d + lat[1] * ond;
              const s = enPantalla(vp, [X, alturaJ(X, Z) * EXAG + 0.22, Z]);
              if (s[2] < 0.5) { primero = true; continue; }
              if (primero) { cP.moveTo(s[0], s[1]); primero = false; } else cP.lineTo(s[0], s[1]);
            }
            cP.stroke();
          }
        }
        // lluvia (o nieve): cortinas que cruzan con el viento, más densas a ratos, y gotas que salpican el agua
        if (lluviaS > 0.02) {
          const N = Math.round((movil ? 110 : 240) * lluviaS), inc = Math.max(-0.6, Math.min(0.6, dirV[0] * (0.15 + 0.6 * vientoS)));
          const vel = nieva ? 60 : 900, largo = nieva ? 0 : 20;
          cP.lineWidth = nieva ? 1 : 0.9;
          for (let i = 0; i < N; i++) {
            const y = CABECERA + fr(azarD(i * 3 + 1) + (tt * vel * (0.8 + 0.4 * azarD(i))) / (vh - CABECERA)) * (vh - CABECERA);
            const x = fr(azarD(i * 5 + 2) + (nieva ? Math.sin(tt * 0.6 + i) * 0.004 : 0) + (inc * y) / vw - tt * 0.01 * dirV[0]) * vw;
            // las cortinas: una banda ancha y suave que avanza con el viento
            const cortina = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(x / vw * 5.2 - tt * 0.25 * Math.sign(dirV[0] || 1) + 1.3 * Math.sin(tt * 0.07)), 2);
            cP.globalAlpha = (nieva ? 0.7 : 0.42) * cortina * Math.min(1, lluviaS * 1.6);
            if (nieva) { cP.beginPath(); cP.arc(x, y, 1.3 + azarD(i * 9) * 1.2, 0, Math.PI * 2); cP.fill(); }
            else { cP.beginPath(); cP.moveTo(x, y); cP.lineTo(x - inc * largo, y - largo); cP.stroke(); }
          }
          if (!nieva) {
            cP.lineWidth = 0.8;
            for (let i = 0; i < (movil ? 16 : 30); i++) {
              const ciclo = tt * 1.1 + azarD(i * 11 + 4), vuelta = Math.floor(ciclo), f = ciclo - vuelta, sem = i * 19 + vuelta * 23;
              const X = ojo[0] + (azarD(sem) - 0.5) * 36, Z = ojo[2] - 5 - azarD(sem + 5) * 30;
              if (!(Z < orillaJ(X) - 0.8 || enRio(X, Z, 0.3))) continue;
              const Y = alturaJ(X, Z) * EXAG, r = 0.06 + 0.4 * f, c = enPantalla(vp, [X, Y, Z]), a = enPantalla(vp, [X + r, Y, Z]), b = enPantalla(vp, [X, Y, Z + r]);
              if (c[2] < 0.5 || a[2] < 0.5 || b[2] < 0.5 || tapadoCosta(ojo, [X, Y, Z])) continue;
              const rx = Math.hypot(a[0] - c[0], a[1] - c[1]), ry = Math.max(0.4, Math.abs(b[1] - c[1]));
              if (rx > 40) continue;
              cP.globalAlpha = (1 - f) * 0.7 * lluviaS * nieblaO([X, Y, Z]);
              cP.beginPath(); cP.ellipse(c[0], c[1], rx, ry, 0, 0, Math.PI * 2); cP.stroke();
            }
          }
        }
        cP.globalAlpha = 1;
      }

      // espuma: rayitas que rompen en la orilla y se retiran; con viento, más mar
      if (zCosta > -1e4 && Math.abs(ojo[2] - zCosta) < niebla * 1.2) {
        cP.lineCap = "round";
        for (let fila = 0; fila < 3; fila++) {
          cP.beginPath();
          let oE = 0, grosor = 0, nG = 0;
          for (let X = -46; X <= 46; X += 0.5) {
            const vaiven = 0.5 + 0.5 * Math.sin(tt * (0.8 + 0.5 * viento) + X * 0.37 + fila * 2.1);
            // cada rayita con su propio largo y su sitio: así no parece una línea discontinua
            const az = azarD(Math.round(X * 2) * 7 + fila * 131);
            if (vaiven < 0.22 || az < 0.22) continue;
            const zf = (x) => orillaJ(x) - 0.45 - fila * 1.05 - vaiven * (0.8 + 0.8 * viento) + (az - 0.5) * 0.5;
            const l = (0.05 + 0.1 * vaiven) * (0.5 + az), P = [X, -0.06, zf(X)], o = nieblaO(P);
            // lo que queda detrás del acantilado no se ve (antes se pintaba encima de la tierra)
            if (o < 0.08 || tapadoCosta(ojo, P)) continue;
            const a = enPantalla(vp, [X - l, -0.06, zf(X - l)]), b = enPantalla(vp, [X + l, -0.06, zf(X + l)]);
            if (a[2] < 0.5 || b[2] < 0.5 || Math.max(a[0], b[0]) < -4 || Math.min(a[0], b[0]) > vw + 4) continue;
            cP.moveTo(a[0], a[1]); cP.lineTo(b[0], b[1]);
            oE = Math.max(oE, o); grosor += Math.min(1.5, Math.max(0.6, 60 / a[2])); nG++;
          }
          if (!nG) continue;
          cP.lineWidth = grosor / nG; cP.globalAlpha = [0.5, 0.32, 0.18][fila] * oE; cP.stroke();
        }
      }

      // nubes: bancos blandos que flotan sobre la sierra y viajan con el viento real, cada uno encima de su sombra;
      // de día tapan las líneas como algodón, de noche se ven pálidas a la luz de la luna
      // (se calcula la densidad en cada píxel de un lienzo pequeño, a 1/8: la visual corta la capa de nubes y allí se mira
      // el campo; luego se amplía con suavizado, así salen bancos continuos de borde blando y no manchas sueltas)
      {
        const R8 = vw > 1200 ? 10 : 8, cw = Math.ceil(vw / R8), ch = Math.ceil(vh / R8);
        if (lienzoNubes.width !== cw || lienzoNubes.height !== ch) { lienzoNubes.width = cw; lienzoNubes.height = ch; datosNubes = null; }
        datosNubes ||= cN.createImageData(cw, ch);
        // de día: algodón (papel) con la panza hacia la sombra algo más oscura; de noche: pálidas (tinta) y la sombra se apaga
        const D = datosNubes.data, iv = inversa4(vp), rgb = deNoche ? rgbTinta : rgbPapel, rgbS = deNoche ? rgbPapel : rgbTinta;
        const H = 7, sx = (SOL[0] / SOL[1]) * H, sz = (SOL[2] / SOL[1]) * H;
        const k = tt * (0.03 + 0.07 * vientoS), a0 = 0.64 - 0.14 * cubiertaS, b0 = 0.84 - 0.1 * cubiertaS;
        // cada píxel deshace la proyección en el plano cercano y en el lejano (sin crear listas: va a miles por fotograma)
        const hc = (c, ny, nz) => iv[4 + c] * ny + iv[8 + c] * nz + iv[12 + c];
        const campoN = (x, z) => ruidoJ(x * 0.028 - dirV[0] * k, z * 0.028 - dirV[1] * k) + 0.14 * (ruidoJ(x * 0.11 + 5.3 - dirV[0] * k * 2, z * 0.11 - 2.1 - dirV[1] * k * 2) - 0.5);
        let hay = false;
        for (let j = 0; j < ch; j++) {
          const ny = 1 - ((j + 0.5) / ch) * 2;
          const n0 = hc(0, ny, -1), n1 = hc(1, ny, -1), n2 = hc(2, ny, -1), n3 = hc(3, ny, -1);
          const f0 = hc(0, ny, 1), f1 = hc(1, ny, 1), f2 = hc(2, ny, 1), f3 = hc(3, ny, 1);
          for (let i = 0; i < cw; i++) {
            const nx = ((i + 0.5) / cw) * 2 - 1, q = (j * cw + i) * 4;
            let al = 0;
            const wn = iv[3] * nx + n3, wf = iv[3] * nx + f3;
            const ax = (iv[0] * nx + n0) / wn, ay = (iv[1] * nx + n1) / wn, azz = (iv[2] * nx + n2) / wn;
            const dy = (iv[1] * nx + f1) / wf - ay;
            if (ay > H && dy < -1e-6) {
              const t = (H - ay) / dy, X = ax + t * ((iv[0] * nx + f0) / wf - ax), Z = azz + t * ((iv[2] * nx + f2) / wf - azz);
              const o = nieblaO([X, H, Z]);
              if (o > 0.02) {
                // el mismo campo que la sombra del shader (más un poco de detalle en el borde), medido bajo la nube
                const Sx = X - sx, Sz = Z - sz;
                const r = campoN(Sx, Sz), d = suave(limitar((r - a0) / (b0 - a0)));
                if (d > 0.005) {
                  // si hacia el sol hay más nube que aquí, este trozo queda a la sombra de su propio banco
                  const rL = campoN(Sx + SOL[0] * 3.5, Sz + SOL[2] * 3.5), sombra = limitar((rL - r) * 7) * 0.35 * d;
                  al = Math.pow(d, 0.75) * o;
                  D[q] = rgb[0] + (rgbS[0] - rgb[0]) * sombra; D[q + 1] = rgb[1] + (rgbS[1] - rgb[1]) * sombra; D[q + 2] = rgb[2] + (rgbS[2] - rgb[2]) * sombra;
                }
              }
            }
            D[q + 3] = al * 255;
            if (al > 0.01) hay = true;
          }
        }
        if (hay) {
          cN.putImageData(datosNubes, 0, 0);
          cP.globalAlpha = deNoche ? 0.28 : 0.68;
          cP.imageSmoothingEnabled = true; cP.imageSmoothingQuality = "high";
          cP.drawImage(lienzoNubes, 0, 0, cw * R8, ch * R8);
          cP.globalAlpha = 1;
        }
      }

      // firma en tinta sobre el acantilado, que se escribe al llegar a la costa
      const costaP = paradas[paradas.length - 1];
      firmaCaja = null;
      if (costaP.tipo === "costa") {
        const pres = presencia(costaP.n);
        if (pres > 0.02) {
          const X = 6, Z = zCosta - 3, P = [X, 2.6, Z];
          const s = enPantalla(vp, P), s2 = enPantalla(vp, [X + 8, P[1], Z]);
          if (s[2] > 0.5) {
            const ancho = Math.min(vw * (movil ? 0.5 : 0.22), Math.max(90, Math.abs(s2[0] - s[0]))), tam = ancho / 5.2;
            cP.save();
            cP.font = `400 ${tam.toFixed(0)}px "Segoe Script", "Brush Script MT", "Snell Roundhand", "Dancing Script", cursive`;
            const w = cP.measureText("Pelayo Naredo").width, escribe = reducir ? 1 : limitar(pres * 1.5 - 0.35);
            // ni pegada al rótulo del pin de la costa (al final del recorrido la cámara la acercaba a él)
            const pin = costaP.marca && costaP.marca.pant;
            if (pin && Math.abs(s[1] - tam * 0.35 - pin[1]) < tam * 1.6) {
              if (!costaP.marca.anchoT) costaP.marca.anchoT = costaP.marca.texto.getComputedTextLength() || 70;
              s[0] = Math.max(s[0], pin[0] + 14 + costaP.marca.anchoT + 28 + w / 2);
              if (s[0] > vw - w / 2 - 28) s[1] = Math.max(s[1], pin[1] + tam * 2.2);
            }
            s[0] = Math.min(Math.max(s[0], w / 2 + 18), vw - w / 2 - 28);
            firmaCaja = [s[0] - w / 2 - 12, s[1] - tam * 1.3, s[0] + w / 2 + 12, s[1] + tam * 0.6];
            cP.beginPath(); cP.rect(s[0] - w / 2 - 4, s[1] - tam * 1.4, (w + tam) * escribe, tam * 2.4); cP.clip();
            cP.globalAlpha = 0.9 * nieblaO(P);
            cP.textAlign = "center"; cP.textBaseline = "alphabetic";
            cP.fillText("Pelayo Naredo", s[0], s[1]);
            cP.lineWidth = Math.max(1, tam / 22); cP.lineCap = "round";
            cP.beginPath(); cP.moveTo(s[0] - w * 0.42, s[1] + tam * 0.32); cP.quadraticCurveTo(s[0], s[1] + tam * 0.12, s[0] + w * 0.5, s[1] + tam * 0.36); cP.stroke();
            cP.restore();
          }
        }
      }

      // ondas de puntos al hacer clic
      const ahora = performance.now();
      for (let k = ondasClic.length - 1; k >= 0; k--) {
        const o = ondasClic[k], e = (ahora - o.t) / 1400;
        if (e >= 1) { ondasClic.splice(k, 1); continue; }
        for (const [ret, nP] of [[0, 36], [0.18, 24]]) {
          const ee = limitar((e - ret) / (1 - ret));
          if (ee <= 0) continue;
          const crece = 1 - Math.pow(1 - ee, 3);
          cP.globalAlpha = 0.75 * (1 - ee);
          cP.beginPath();
          for (let q = 0; q < nP; q++) {
            const an = (q / nP) * Math.PI * 2 + ret * 3;
            let x, y, r = 1.6;
            if (o.W) {
              const R = 0.25 + 4 * crece, X = o.W[0] + Math.cos(an) * R, Z = o.W[1] + Math.sin(an) * R;
              const s = enPantalla(vp, [X, alturaJ(X, Z) * EXAG + 0.05, Z]);
              if (s[2] < 0.5) continue;
              x = s[0]; y = s[1]; r = Math.min(2.4, Math.max(1, 90 / s[2]));
            } else { const R = 6 + 120 * crece; x = o.x + Math.cos(an) * R; y = o.y + Math.sin(an) * R; }
            cP.moveTo(x + r, y); cP.arc(x, y, r, 0, Math.PI * 2);
          }
          cP.fill();
        }
      }
      if (ondasClic.length) pedir();
      cP.globalAlpha = 1;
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
    const enlacesCabecera = [...document.querySelectorAll('.cabecera a[href^="#"], .cabecera a[data-seccion]')];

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
      // en el móvil, un poco más lejos y hacia el pueblo, para que quepan el pin y las casas
      if (p.tipo === "costa") return conDesvio([movil ? 1.6 : 0, 0.4, p.z - 4], movil ? 37 : 28, movil ? 28 : 24, 18, 0, movil ? 0.05 : 0.1);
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
      b.el.style.height = "";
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
        // los hitos van en fila: todas las tarjetas con la misma altura
        const minis = p.burbujas.filter((b) => b.modo === "mini");
        if (minis.length) {
          const hM = Math.max(...minis.map((b) => b.h));
          minis.forEach((b) => { b.el.style.height = hM + "px"; b.h = hM; });
        }
        // con la burbuja abajo, el pin se planta en el hueco que queda encima de ella
        const abajo = p.burbujas.find((b) => b.modo === "ancho" || b.modo === "abajo");
        p.yPin = abajo ? Math.max(CABECERA + SITIO_PIN * 0.7, abajo.fy - 34) : null;
        p.pose = pose(p);
        const sobra = Math.max(0, ...p.burbujas.map((b) => b.sobra));
        // vuelos largos y paradas cortas (lo que sobra de contenido alarga la parada): la cámara no corre ni se atasca
        p.vuelo = n === 0 ? 0 : (p.tipo === "titulo" ? 1.0 : 0.9) * vh;
        p.estancia = (p.tipo === "portada" ? 0.35 : p.tipo === "hitos" ? 0.55 : 0.3) * vh + sobra + (n === paradas.length - 1 ? 0.15 * vh : 0);
        p.inicio = total;
        total += p.vuelo + p.estancia;
      });
      document.body.style.height = Math.round(total + vh) + "px";
      paradas.slice(1).forEach((p) => { p.rielMarca.style.setProperty("--pos", ((p.inicio + p.vuelo) / total).toFixed(5)); });
      if (antes && antes.n > 0) {
        const p = paradas[antes.n];
        irY(p.inicio + antes.q * (p.vuelo + p.estancia), "instant");
      }
      midiendo = false;
    }
    function irA(p, comportamiento, extra = 0) {
      irY(p.inicio + p.vuelo + (extra ? 0.12 * vh + extra : 2), comportamiento);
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
      else if (!id) irY(0, "instant");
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

      // cámara: de la parada anterior a esta, levantándose a mitad de vuelo. Para que el scroll lleve un ritmo parejo,
      // en cada parada la cámara no se para del todo: avanza despacio hacia la siguiente (DERIVA), y el vuelo arranca
      // y frena con esa misma velocidad en vez de partir de cero y acelerar de golpe a mitad de camino
      const DERIVA = reducir ? 0 : 0.05, PEND = reducir ? 0 : 0.18;
      const hermite = (t) => { const t2 = t * t, t3 = t2 * t; return (t3 - 2 * t2 + t) * PEND + (3 * t2 - 2 * t3) + (t3 - t2) * PEND; };
      let A = (paradas[n - 1] || p).pose, B = p.pose, e, arco;
      const sigP = paradas[n + 1];
      if (local >= p.vuelo && sigP) { A = p.pose; B = sigP.pose; e = DERIVA * limitar(estar / Math.max(1, p.estancia)); arco = 0; }
      else { const h = hermite(f); e = (n > 0 ? DERIVA : 0) + (1 - (n > 0 ? DERIVA : 0)) * h; arco = Math.sin(Math.PI * h); }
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
        // «Fotografía» lleva a su página, pero también marca la sección de la portada
        const es = !!sec && (a.getAttribute("href") === "#" + sec.id || a.dataset.seccion === sec.id);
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
        // los pines no tocan el terreno: ni rellano ni líneas apartadas
        bloques: [],
        margen: [2.6, 1.4],
        rojaA: n === 0 ? 1 : n === 1 ? 1 - f : 0,
        malla: (cam) => {
          const fondo = movil ? 120 : 150, paso = fondo / N_PERFILES;
          const ancho = movil ? 90 : 120, pasoX = ancho / (N_MUESTRAS - 1);
          // la rejilla avanza de dos en dos líneas (y de dos en dos muestras): la superficie que tapa lo de detrás pasa por una
          // de cada dos, y si avanzara de una en una cambiaría qué líneas quedan pegadas a ella y parpadearían al bajar
          return { cx: Math.round(cam[0] / (2 * pasoX)) * 2 * pasoX, cz: Math.round((cam[2] - fondo * (movil ? 0.18 : 0.34)) / (2 * paso)) * 2 * paso, ancho, fondo, paso };
        },
        anchoHoja: 48, escH: 1, costa: zCosta, rio: rioUni, lagos: lagosUni, viento: vientoS, cubierta: cubiertaS, dirV, solX: SOL_X, nieve: nieva ? 1 : NIEVE,
        neblina: NEBLINA * (1 - 0.75 * avance),
        // la sierra se levanta en cuanto se empieza a bajar, y ya está entera a mitad del primer vuelo
        sierra: suave(limitar(y / Math.max(1, paradas[1].inicio + paradas[1].vuelo * 0.6))),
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
      const tt = reducir ? 0 : seg;
      const nieblaO = (P) => { const l = Math.hypot(P[0] - ojo[0], P[1] - ojo[1], P[2] - ojo[2]); return 1 - limitar((l - niebla * 0.55) / (niebla * 0.4)); };
      extrasSVG(vp, ojo, niebla, n, presencia, tt);
      const ratonA = ratonXY && !reducir ? ratonXY : null;
      // los títulos ocupan en pantalla una caja: ahí los pájaros se desvanecen, para no cruzar las letras
      const taB = tituloAncho(), cajasT = [];
      for (const ti of titulos) {
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, ok = true;
        for (const X of [-taB / 2, taB / 2]) for (const Z of [ti.z - taB / 12.8, ti.z + taB / 12.8]) for (const Y of [0, 1.3 * EXAG]) {
          const q = enPantalla(vp, [X, Y, Z]);
          if (q[2] < 0.5) { ok = false; break; }
          x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]);
        }
        if (ok && x1 > 0 && x0 < vw && y1 > 0 && y0 < vh) cajasT.push([x0 - 24, y0 - 24, x1 + 24, y1 + 24]);
      }
      const fueraTitulo = (x, y) => {
        let f = 1;
        for (const c of cajasT) {
          const d = Math.min(x - c[0], c[2] - x, y - c[1], c[3] - y);
          if (d > -20) f = Math.min(f, limitar(-d / 20));
        }
        // tampoco cruzan por encima de la cabeza de un pin
        for (const mk of marcas) if (mk.pant && mk.visto) f = Math.min(f, limitar((Math.hypot(x - mk.pant[0], y - mk.pant[1]) - 16) / 22));
        // ni por encima de las figuras de puntos
        for (const fg of figuras) if (fg.caja) f = Math.min(f, limitar(-Math.min(x - fg.caja[0], fg.caja[2] - x, y - fg.caja[1], fg.caja[3] - y) / 20));
        // ni por encima de la firma de la costa
        if (firmaCaja) f = Math.min(f, limitar(-Math.min(x - firmaCaja[0], firmaCaja[2] - x, y - firmaCaja[1], firmaCaja[3] - y) / 20));
        return f;
      };
      // pájaros: una uve que bate las alas, a escala con la distancia
      // el ratón cerca (más lejos cuanto más brusco el gesto) los dispersa: cada uno huye en dirección contraria al cursor
      // y luego vuelve despacio a su sitio en la bandada; la bandada entera, asustada, acelera y bate más rápido
      ratonV *= 0.9;
      const radioSusto = 55 + Math.min(110, ratonV * 0.09);
      for (const bd of bandadas) {
        const R = bd.fijo ? 45 : 32;
        let dirB = 0;
        // avanzan con el viento de Gijón; si el ratón pasa cerca, se asustan: suben y aceleran
        const dtB = Math.min(0.1, Math.max(0, tt - (bd.tAnt ?? tt)));
        bd.tAnt = tt;
        bd.susto = (bd.susto || 0) * Math.pow(0.35, dtB);
        // con el viento a favor vuelan más deprisa; de cara, les cuesta
        bd.desp = (bd.desp || 0) + dtB * bd.v * (Math.max(0.35, 1 + 0.9 * vientoS * Math.sign(bd.v) * dirV[0]) + 2.4 * bd.susto);
        const cx = ((((bd.x0 + R + bd.desp) % (2 * R)) + 2 * R) % (2 * R)) - R;
        const borde = limitar((R - Math.abs(cx)) / 8);
        for (const av of bd.aves) {
          const T = bd.fijo || !bd.p.pose ? [0, 0, 0] : bd.p.pose.T;
          av.ex ??= 0; av.ey ??= 0; av.vx ??= 0; av.vy ??= 0;
          // muelle amortiguado que los devuelve a su hueco en la uve
          av.vx += (-av.ex * 1.6 - av.vx * 1.9) * dtB; av.vy += (-av.ey * 1.6 - av.vy * 1.9) * dtB;
          av.ex += av.vx * dtB; av.ey += av.vy * dtB;
          const P = [T[0] + cx + av.dx + av.ex, T[1] + (bd.y + av.dy + 0.25 * Math.sin(tt * 0.9 + av.fase) + bd.susto * 0.9) * (bd.gaviota ? 1 : EXAG * 0.5) + av.ey, T[2] + bd.z + av.dz];
          const s = enPantalla(vp, P);
          const dentro = s[2] > 0.5 && s[0] > -40 && s[0] < vw + 40 && s[1] > -40 && s[1] < vh + 40;
          const o = dentro ? nieblaO(P) * borde * fueraTitulo(s[0], s[1]) : 0;
          if (o <= 0.01) { if (av.vis !== false) { av.el.style.display = av.halo.style.display = "none"; av.vis = false; } continue; }
          if (av.vis !== true) { av.el.style.display = av.halo.style.display = ""; av.vis = true; }
          const dR = ratonA ? Math.hypot(s[0] - ratonA[0], s[1] - ratonA[1]) : 1e9;
          if (dR < radioSusto) {
            bd.susto = Math.max(bd.susto, 1 - dR / radioSusto * 0.5);
            // empujón alejándose del cursor (en pantalla: x a un lado, y hacia arriba si el ratón viene de abajo)
            const k = (1 - dR / radioSusto) * 26 * dtB * (s[2] / 60), ux = (s[0] - ratonA[0]) / (dR || 1), uy = (s[1] - ratonA[1]) / (dR || 1);
            av.vx += ux * k; av.vy += (-uy * 0.8 + 0.35) * k;
          }
          // hacia dónde avanza la bandada en pantalla (la cabeza mira hacia allí)
          if (!dirB) { const sb = enPantalla(vp, [P[0] + Math.sign(bd.v), P[1], P[2]]); dirB = sb[0] >= s[0] ? 1 : -1; }
          av.ala = (av.ala || 0) + dtB * (bd.gaviota ? 4.5 : 8.5) * (1 + 1.2 * bd.susto);
          // baten unas cuantas veces y planean un rato (las gaviotas, más); asustadas, no paran de batir
          const plano = limitar((Math.sin(tt * (bd.gaviota ? 0.3 : 0.42) + av.fase * 2.3) - (bd.gaviota ? -0.2 : 0.2)) * 2.5) * (1 - limitar(bd.susto * 2));
          const fA = av.ala + av.fase, alaIn = (1 - plano) * Math.sin(fA) + plano * (bd.gaviota ? 0.32 : 0.18);
          // la mano del ala va con retraso respecto al brazo: al bajar se queda arriba y al subir, abajo
          const alaOut = (1 - plano) * Math.sin(fA - 0.75) + plano * (bd.gaviota ? -0.45 : -0.1);
          // al subir, cabecea hacia arriba; al bajar, hacia abajo
          const sube = av.vy + 0.225 * Math.cos(tt * 0.9 + av.fase) + bd.susto * 0.6;
          const gira = -dirB * Math.max(-0.3, Math.min(0.3, sube * 0.35));
          const t = Math.min(16, Math.max(7, (bd.gaviota ? 380 : 340) / s[2]));
          const d = rutaAve(s[0], s[1], t, dirB, gira, alaIn, alaOut, bd.gaviota);
          av.el.setAttribute("d", d);
          av.halo.setAttribute("d", d);
          av.el.style.opacity = av.halo.style.opacity = (o * 0.9).toFixed(3);
        }
      }
      // veleros: casco y vela, meciéndose
      for (const b of barcos) {
        const P = [b.x + Math.sin(tt * 0.05 + b.t) * 3, -0.1, b.z];
        const s = enPantalla(vp, P);
        // si pasa por detrás de la firma, el velero se desvanece para no tachar las letras
        b.visible = firmaCaja ? 1 - limitar(Math.min(s[0] - firmaCaja[0], firmaCaja[2] - s[0], s[1] - firmaCaja[1], firmaCaja[3] - s[1]) / 24 + 1) : 1;
        const o = s[2] > 0.5 && !tapadoCosta(ojo, P) ? nieblaO(P) * b.visible : 0;
        if (o <= 0.01) { b.el.style.display = "none"; continue; }
        b.el.style.display = "";
        const t = Math.min(16, Math.max(3, 300 * b.t / s[2])), x = s[0], y = s[1] + Math.sin(tt * 1.3 + b.t * 4) * t * 0.06, ld = Math.sin(tt * 0.9 + b.t) * t * 0.06;
        b.el.setAttribute("d", `M${(x - t).toFixed(1)} ${y.toFixed(1)}L${(x + t).toFixed(1)} ${y.toFixed(1)}L${(x + t * 0.7).toFixed(1)} ${(y + t * 0.3).toFixed(1)}L${(x - t * 0.75).toFixed(1)} ${(y + t * 0.3).toFixed(1)}ZM${(x - t * 0.1 + ld).toFixed(1)} ${(y - t * 1.7).toFixed(1)}L${(x - t * 0.1).toFixed(1)} ${(y - t * 0.12).toFixed(1)}L${(x + t * 0.75).toFixed(1)} ${(y - t * 0.12).toFixed(1)}Z`);
        b.el.style.opacity = o.toFixed(3);
      }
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
      // minipuntos
      const dpr = Math.min(2, devicePixelRatio || 1);
      if (lienzoP.width !== Math.round(vw * dpr) || lienzoP.height !== Math.round(vh * dpr)) { lienzoP.width = Math.round(vw * dpr); lienzoP.height = Math.round(vh * dpr); }
      cP.setTransform(dpr, 0, 0, dpr, 0, 0);
      cP.clearRect(0, 0, vw, vh);
      const raton = pNdc && !reducir ? [((pNdc[0] + 1) / 2) * vw, ((1 - pNdc[1]) / 2) * vh] : null;
      for (const fg of figuras) {
        fg.caja = null;
        const pres = presencia(fg.parada);
        if (pres <= 0.01) continue;
        const s = enPantalla(vp, fg.P);
        if (s[2] < 0.5) continue;
        const o = pres * nieblaO(fg.P);
        if (o <= 0.01) continue;
        const s2 = enPantalla(vp, [fg.P[0] + fg.W, fg.P[1], fg.P[2]]);
        const tam = Math.min(movil ? vw * 0.62 : vw * 0.24, Math.hypot(s2[0] - s[0], s2[1] - s[1])), junta = reducir ? 1 : suave(limitar(pres * 1.4 - 0.25)), r = Math.max(0.7, tam / (fg.W < 10 ? 170 : 230));
        if (o > 0.1) fg.caja = [s[0] - tam * 0.55, s[1] - tam * 0.3, s[0] + tam * 0.55, s[1] + tam * 0.3];
        // primero un velo de papel bajo los puntos, para que no se mezclen con las curvas de nivel
        for (const papel of [true, false]) {
          cP.beginPath();
          for (const d of fg.pts) {
            const x = s[0] + d.u * tam + d.sx * (1 - junta) * tam * 0.7 + (reducir ? 0 : Math.sin(tt * 1.1 + d.fase) * 0.6);
            const y = s[1] + d.v * tam + d.sy * (1 - junta) * tam * 0.7 + (reducir ? 0 : Math.cos(tt * 0.9 + d.fase) * 0.6);
            if (papel) { const R = r * 2.2; cP.moveTo(x + d.ox + R, y + d.oy); cP.arc(x + d.ox, y + d.oy, R, 0, Math.PI * 2); continue; }
            if (raton) {
              const dx = x + d.ox - raton[0], dy = y + d.oy - raton[1], dist = Math.hypot(dx, dy);
              if (dist < 90) { const f = ((1 - dist / 90) * 2.4) / Math.max(dist, 1); d.vx += dx * f; d.vy += dy * f; }
            }
            d.vx = (d.vx - d.ox * 0.05) * 0.86; d.vy = (d.vy - d.oy * 0.05) * 0.86;
            d.ox += d.vx; d.oy += d.vy;
            cP.moveTo(x + d.ox + r, y + d.oy); cP.arc(x + d.ox, y + d.oy, r, 0, Math.PI * 2);
          }
          cP.fillStyle = papel ? COL.papel : COL.tinta;
          cP.globalAlpha = o * (papel ? 0.75 : 0.92);
          cP.fill();
        }
      }
      cP.globalAlpha = 1;
      extrasLienzo(vp, ojo, niebla, n, presencia, tt);
      // la ruta roja que une los hitos de la trayectoria
      const hitos = paradas.find((p) => p.tipo === "hitos");
      if (hitos) {
        const o = presencia(hitos.n);
        gRuta.style.opacity = o.toFixed(3);
        if (o > 0.01) {
          // la ruta va por el suelo de pin a pin, subiendo y bajando con la loma
          const pts = [];
          hitos.marcas.forEach((mk, k) => {
            const sig = hitos.marcas[k + 1];
            for (let q = 0; q < (sig ? 12 : 1); q++) {
              const x = sig ? mezclar(mk.x, sig.x, q / 12) : mk.x, z = mk.z;
              const s = enPantalla(vp, [x, alturaJ(x, z) * EXAG + 0.05, z]);
              if (s[2] > 0.5) pts.push(s[0].toFixed(1) + "," + s[1].toFixed(1));
            }
          });
          gRuta.setAttribute("points", pts.join(" "));
          gRuta.style.strokeDashoffset = (-seg * 14).toFixed(1);
        }
      }
      // burbujas
      const M = Math.max(20, vw * 0.035);
      for (const p of paradas) {
        const a = presencia(p.n);
        // hitos: una fila alineada encima de los pines, sin solaparse
        let fila = null;
        if (a > 0.002 && p.tipo === "hitos") {
          const minis = p.burbujas.filter((b) => b.modo === "mini" && b.marca.pant);
          if (minis.length) {
            const y = Math.max(CABECERA + 12, Math.min(...minis.map((b) => b.marca.pant[1])) - minis[0].h - 56);
            const xs = minis.map((b) => b.marca.pant[0] - b.w / 2);
            for (let k = 0; k < xs.length; k++) xs[k] = Math.max(xs[k], k ? xs[k - 1] + minis[k - 1].w + 14 : M);
            for (let k = xs.length - 1; k >= 0; k--) xs[k] = Math.min(xs[k], k < xs.length - 1 ? xs[k + 1] - minis[k].w - 14 : vw - M - minis[k].w);
            fila = new Map(minis.map((b, k) => [b, [xs[k], y]]));
          }
        }
        p.burbujas.forEach((b, nb) => {
          if (a <= 0.002) {
            if (b.a !== 0) {
              b.el.style.opacity = "0"; b.el.style.pointerEvents = "none"; b.el.classList.add("dormida");
              if (b.linea) { b.linea.style.opacity = "0"; b.punta.style.opacity = "0"; }
              b.a = 0;
            }
            return;
          }
          // los hitos se despliegan uno detrás de otro, siguiendo la ruta
          const aa = b.modo === "mini" ? limitar(a * 3 - nb * 0.45) : a;
          b.a = aa;
          const ea = masSuave(aa);
          const mk = b.marca || p.marca || (p.marcas && p.marcas[2]);
          const ancla = mk && mk.pant ? mk.pant : [vw / 2, vh * 0.42];
          let fx = b.fx, fy = b.fy;
          if (b.modo === "lado") fx = p.lado > 0 ? vw - M - b.w : M;
          else if (b.modo === "mini" && fila && fila.has(b)) [fx, fy] = fila.get(b);
          else if (b.modo === "mini") { fx = Math.min(vw - M - b.w, Math.max(M, ancla[0] - b.w / 2)); fy = Math.max(CABECERA + 6, ancla[1] - b.h - 34 - (nb % 2) * 30); }
          // flotan un poco, cada una a su ritmo
          const fl = b.modo === "mini" ? [0, Math.cos(seg * 0.6 + p.n) * 3] : [Math.sin(seg * 0.8 + p.n * 1.7 + nb) * 3, Math.cos(seg * 0.6 + p.n + nb) * 4];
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
    return { medir, fotograma, altura: alturaJ };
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

    const ir = (el, comportamiento) => irY(Math.max(0, medida(el)[1] - 96), comportamiento);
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
      if (yEl < scrollY + 90 || yEl > scrollY + vh - 120) irY(yEl - vh * 0.4, "instant");
    });
    new ResizeObserver(() => { medir(); pedir(); }).observe(hoja);

    function fotograma() {
      const centro = scrollY + vh / 2;
      // en el móvil la hoja se lee casi de frente: con poca anchura, la inclinación sólo emborrona el texto
      const leerI = movil ? 84 : 68, leerK = movil ? 0.94 : 0.74;
      let dist = (vh * s) / (2 * Math.tan(fov / 2) * leerK);
      let incl = leerI, rumbo = movil ? -1.5 : -4, tx = 0;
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
      const fuerte = movil ? 0.35 : 1;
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
          return { cx: 0, cz: Math.round((cam[2] - 1.1 * vh * s) / (2 * paso)) * 2 * paso, ancho: Math.max(2.8 * anchoKm, fondo * (movil ? 0.6 : 1)), fondo, paso };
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
          malla: (cam) => { const fondo = 150, paso = fondo / N_PERFILES; return { cx: 0, cz: Math.round((cam[2] - 50) / (2 * paso)) * 2 * paso, ancho: 130, fondo, paso }; },
          anchoHoja: 48, escH: 1, despues() {},
        };
      },
    };
  }

  // ---------- puntero ----------
  let pNdc = null, fuerza = 0, cursorKm = [0, 0], cursorAlt = null;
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

  // los colores salen de la hoja de estilos: de noche el papel es oscuro y la tinta clara
  const colorVar = (n, def) => {
    const m = /^#([0-9a-f]{6})$/i.exec(getComputedStyle(html).getPropertyValue(n).trim());
    return m ? [0, 2, 4].map((i) => parseInt(m[1].substr(i, 2), 16) / 255) : def;
  };
  const PAPEL = colorVar("--caliza", [0.933, 0.941, 0.922]), TINTA = colorVar("--tinta", [0.106, 0.129, 0.118]);
  const ROJO = colorVar("--ruta", [0.812, 0.165, 0.122]), AGUA = colorVar("--agua-lineas", [0.11, 0.29, 0.45]);
  const est = { c: null, px: 0, py: 0 };

  tamLienzo();
  const director = modo === "mapa" ? directorMapa() : modo === "hoja" ? directorHoja() : directorQuieto();
  director.medir();
  addEventListener("resize", () => { tamLienzo(); director.medir(); pedir(); });

  function bucle(ahora) {
    enCurso = false;
    if (document.hidden) return;
    const seg = (ahora - t0) / 1000;
    relojFot = ahora;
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
    // en el móvil (vertical) la portada desplaza la imagen hacia arriba, como un objetivo descentrable:
    // los Picos suben sin cambiar la perspectiva y no queda un tercio de cielo vacío; al bajar se recupera el centro
    const proy = perspectiva(fov, vw / vh, 0.8, 700);
    if (portada && movil && vh > vw) proy[9] = -0.26 * (1 - limitar(scrollY / (vh * 0.7)));
    const vp = mult(proy, cam.m);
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
      if (dir[1] < -1e-3 || director.altura) {
        let tt = dir[1] < -1e-3 ? (0.4 - ojo[1]) / dir[1] : -1;
        cursorAlt = null;
        if (director.altura) {
          // el rayo del ratón contra el relieve: pasos que crecen y luego bisección
          const en = (t) => [ojo[0] + dir[0] * t, ojo[1] + dir[1] * t, ojo[2] + dir[2] * t];
          const debajo = (t) => { const p = en(t); return p[1] <= director.altura(p[0], p[2]) * EXAG; };
          let a = 0, b = -1;
          cursorAlt = null;
          for (let t = 1; t < 260; t *= 1.06) { if (debajo(t)) { b = t; break; } a = t; }
          if (b > 0) {
            for (let k = 0; k < 10; k++) { const m = (a + b) / 2; if (debajo(m)) b = m; else a = m; }
            tt = b; const p = en(b); cursorAlt = director.altura(p[0], p[2]);
          }
        }
        if (tt > 0) { cursorKm = [ojo[0] + dir[0] * tt, ojo[2] + dir[2] * tt]; objF = 1; }
      }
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
      gl.uniform1f(P.u.uSierra ?? null, esc.sierra ?? 1);
      gl.uniform1f(P.u.uCosta ?? null, esc.costa ?? -1e5);
      if (esc.rio) gl.uniform2fv(P.u.uRio ?? null, esc.rio);
      if (esc.lagos) gl.uniform3fv(P.u.uLagos ?? null, esc.lagos);
      gl.uniform1i(P.u.uNL ?? null, esc.lagos ? esc.lagos.length / 3 : 0);
      gl.uniform1f(P.u.uViento ?? null, esc.viento ?? 0);
      gl.uniform1f(P.u.uCubierta ?? null, esc.cubierta ?? 0.35);
      gl.uniform2f(P.u.uDirV ?? null, esc.dirV?.[0] ?? 0.94, esc.dirV?.[1] ?? -0.34);
      gl.uniform1f(P.u.uSolX ?? null, esc.solX ?? 0);
      gl.uniform1f(P.u.uNieve ?? null, esc.nieve ?? 0);
      gl.uniform1f(P.u.uNeblina ?? null, reducir ? 0 : esc.neblina ?? 0);
      gl.uniform1i(P.u.uNR ?? null, esc.rio ? esc.rio.length / 2 : 0);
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
    gl.uniform3fv(PP.u.uAgua ?? null, AGUA);
    gl.uniform1f(PP.u.uPaso, malla.paso);
    gl.uniform2f(PP.u.uPx ?? null, lienzo.width / 2, lienzo.height / 2);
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
