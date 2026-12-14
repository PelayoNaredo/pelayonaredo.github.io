/*
 * Fotografía: la réflex del plano, en tres dimensiones.
 *
 * El mismo dibujo de js/plano.js (mismas cotas: eje óptico, registro, sensor DX), pero como maqueta de
 * trazo técnico: la cámara entera en el conjunto, cortada por el plano del eje en las figuras (las paredes
 * quedan rayadas y se ve dentro) y despiezada al final. Sigue las láminas igual que el plano: el estado
 * lo pone plano.js en window.__plano y aquí solo se pinta. Se puede girar arrastrando.
 */
(() => {
  "use strict";
  const C = window.C3D, plano = document.querySelector(".plano");
  const escena = plano && plano.querySelector(".plano__escena"), ventana = plano && plano.querySelector(".plano__ventana");
  if (!C || !ventana) return;
  const { M4, Malla, girar, extruir, anillo, poliedro, cascara, redondear, rect, apilar, meter } = C;
  const TAU = Math.PI * 2, RAD = Math.PI / 180, EJE = 360;
  const html = document.documentElement;
  const reducir = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ancho = matchMedia("(min-width: 900px)");
  const suave = (t) => t * t * (3 - 2 * t), limitar = (t) => Math.min(1, Math.max(0, t)), mezclar = (a, b, t) => a + (b - a) * t;
  // el plano mide la altura hacia abajo; la maqueta, hacia arriba y desde el eje óptico
  const Y = (y) => EJE - y;

  /* ---------- piezas de construcción ---------- */
  const tubo = (x0, x1, r0, r1, seg = 56) => girar([[x0, r0], [x1, r0], [x1, r1], [x0, r1]], seg);
  const disco = (x0, x1, r, seg = 32) => girar([[x0, 0], [x1, 0], [x1, r], [x0, r]], seg);
  // la misma lente del plano: caras parabólicas, bi / bd es lo que se abomba cada una
  const lente = (x, h, t, bi, bd, seg = 56) => {
    const n = 9, p = [];
    for (let k = 0; k <= n; k++) { const q = k / n; p.push([x - bi * (1 - q * q), h * q]); }
    for (let k = n; k >= 0; k--) { const q = k / n; p.push([x + t + bd * (1 - q * q), h * q]); }
    return girar(p, seg);
  };
  const caja = (x0, x1, ya, yb, z0, z1) => extruir(rect(x0, Y(yb), x1, Y(ya)), z0, z1);          // alturas del plano
  const caja3 = (x0, x1, y0, y1, z0, z1) => extruir(rect(x0, y0, x1, y1), z0, z1);
  const enXY = (poli, z0, z1) => extruir(poli.map(([x, y]) => [x, Y(y)]), z0, z1);                // perfil del plano, a lo ancho
  const enPlanta = (poli, y0, y1) => extruir(poli, y0, y1).mapa((x, z, y) => [x, y, z]);          // planta (x, z), en altura
  const enFrente = (poli, x0, x1) => extruir(poli, x0, x1).mapa((z, y, x) => [x, y, z]);          // alzado (z, y), en fondo
  const anilloFrente = (ext, int, x0, x1) => anillo(ext, int, x0, x1).mapa((z, y, x) => [x, y, z]);
  const anilloPlanta = (ext, int, y0, y1) => anillo(ext, int, y0, y1).mapa((x, z, y) => [x, y, z]);
  const cilX = (x0, x1, cy, cz, r, seg = 20) => disco(x0, x1, r, seg).mover(0, cy, cz);
  const cilY = (cx, cz, y0, y1, r, seg = 20) => disco(y0, y1, r, seg).mapa((h, a, b) => [cx + a, h, cz + b]);
  const cilZ = (cx, cy, z0, z1, r, seg = 20) => disco(z0, z1, r, seg).mapa((h, a, b) => [cx + a, cy + b, h]);
  const tornoY = (cx, cz, perfil, seg = 32) => girar(perfil, seg).mapa((h, a, b) => [cx + a, h, cz + b]);
  // adornos: aros y estrías alrededor del eje X
  const aroX = (m, x, r, cy = 0, cz = 0, n = 48) => { const p = []; for (let k = 0; k < n; k++) { const a = (k / n) * TAU; p.push([x, cy + r * Math.cos(a), cz + r * Math.sin(a)]); } return m.ruta(p, true); };
  const estriasX = (m, x0, x1, r, n) => { for (let k = 0; k < n; k++) { const a = ((k + 0.5) / n) * TAU, c = r * Math.cos(a), s = r * Math.sin(a); m.linea([x0, c, s], [x1, c, s]); } return m; };
  const marcoX = (m, x, z0, y0, z1, y1) => m.ruta([[x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0]], true);
  const marcoZ = (m, z, x0, y0, x1, y1) => m.ruta([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], true);
  const marcoY = (m, y, x0, z0, x1, z1) => m.ruta([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], true);
  const aletas = (m, x0, x1, r0, r1) => { for (let x = x0; x <= x1; x += 6) m.mas(tubo(x, x + 1.6, r0, r1, 40)); return m; };

  /* ---------- la cámara, pieza a pieza ---------- */
  const piezas = [], R = {};
  // mat: material · corte: la parte el plano del eje · vid: vidrio (entero en el despiece) · lado: 1 si solo existe en la mitad que se retira
  // d: a dónde se va en el despiece · t0: cuándo arranca · n: número de pieza del plano (se marca en rojo con su lámina)
  // el objetivo se dibuja a partir del plano y se ensancha hasta el grosor de uno de verdad (64 mm) frente a un cuerpo de 135,5
  const KL = 1.25, ES_LENTE = /^(f-|m-|d-|t-|parasol|aro-filtro|filtro-uv|laminillas|motor-af|montura$|tornillos-montura)/;
  const ancha = (m) => m.mapa((x, y, z) => [x, y * KL, z * KL]);
  const P = (nombre, malla, o) => { const p = Object.assign({ nombre, malla: ES_LENTE.test(nombre) ? ancha(malla) : malla, mat: "metal", corte: 0, vid: 0, lado: 0, d: [0, 0, 0], t0: 0, ray: 1 }, o); piezas.push(p); R[nombre] = p; return p; };
  const D = {
    parasol: [-480, 0, 0], filtro: [-400, 0, 0], frontal: [-300, 0, 0], medio: [-205, 0, 0], dia: [-128, 0, 0], tras: [-66, 0, 0], montura: [-26, 0, 0],
    joroba: [0, 300, 0], zapata: [0, 350, 0], prisma: [0, 168, 0], pantalla: [0, 66, 0], condensador: [0, 92, 0],
    obt: [52, 0, 0], pasoBajo: [112, 0, 0], sensor: [166, 0, 0], placa: [232, 0, 0], tapa: [336, 0, 0], lcd: [404, 0, 0], sd: [150, 0, 0], flash: [0, 384, 0],
    bateria: [0, -340, 0], diales: [0, 56, 0], base: [0, -46, 0],
  };

  // letra de palo para grabar rótulos en las piezas: cada signo son trazos en una rejilla de 4 × 6
  const LETRA = {
    A: [[[0, 0], [0, 4], [2, 6], [4, 4], [4, 0]], [[0, 2.4], [4, 2.4]]], D: [[[0, 0], [0, 6], [2.5, 6], [4, 4.5], [4, 1.5], [2.5, 0], [0, 0]]],
    E: [[[4, 0], [0, 0], [0, 6], [4, 6]], [[0, 3], [3, 3]]], F: [[[0, 0], [0, 6], [4, 6]], [[0, 3], [3, 3]]], N: [[[0, 0], [0, 6], [4, 0], [4, 6]]],
    O: [[[1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 1], [3, 0], [1, 0]]], R: [[[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]], [[2, 3], [4, 0]]],
    X: [[[0, 0], [4, 6]], [[0, 6], [4, 0]]], m: [[[0, 0], [0, 4]], [[0, 3], [1, 4], [2, 3], [2, 0]], [[2, 3], [3, 4], [4, 3], [4, 0]]],
    1: [[[1, 5], [2, 6], [2, 0]]], 2: [[[0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [0, 0], [4, 0]]], 5: [[[4, 6], [0, 6], [0, 3.4], [3, 3.4], [4, 2.6], [4, 1], [3, 0], [0, 0]]],
    8: [[[1, 3], [0, 4], [0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3], [1, 3], [0, 2], [0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [3, 3]]],
    ":": [[[2, 1], [2, 1.7]], [[2, 3.3], [2, 4]]], ".": [[[2, 0], [2, 0.7]]], "/": [[[0.5, 0], [3.5, 6]]],
  };
  LETRA[0] = LETRA.O;
  // escribe en la malla; en(u, v) lleva cada punto del renglón a su sitio en la pieza
  const escribir = (m, texto, s, en) => {
    [...texto].forEach((c, i) => { for (const tr of LETRA[c] || []) m.ruta(tr.map(([u, v]) => en((i * 5.6 + u) * s, v * s))); });
    return m;
  };
  const anchoTexto = (texto, s) => (texto.length * 5.6 - 1.6) * s;

  function construir() {
    let m;
    // ---- objetivo: grupo frontal ----
    m = tubo(192, 204, 110, 126).mas(tubo(204, 300, 108, 120));
    for (const x of [194, 196.5, 199, 201.5]) aroX(m, x, 109.7);                       // rosca de filtros
    aroX(m, 191.7, 111.4); estriasX(m, 292, 299, 120.3, 40);
    // grabado del aro frontal, para leerlo de frente
    for (const [txt, giro] of [["NAREDO 50mm 1:1.8", 0], ["DX AF", Math.PI]]) { const s = 1.15, a0 = giro - anchoTexto(txt, s) / 2 / 118; escribir(m, txt, s, (u, v) => { const a = a0 + u / 118, r = 114.6 + v; return [191.7, r * Math.cos(a), r * Math.sin(a)]; }); }
    P("f-barril", m, { corte: 1, d: D.frontal, n: 1 });
    P("f-interior", aletas(tubo(206, 212, 100, 108).mas(tubo(226, 246, 102, 108), tubo(246, 300, 100, 108)), 268, 296, 90, 100), { corte: 1, ray: -1, d: D.frontal, n: 1, t0: 0.04 });
    P("f-goma", estriasX(tubo(214, 290, 120, 127), 216, 288, 127.3, 64), { mat: "goma", corte: 1, d: D.frontal, n: 1 });
    P("f-vidrio", lente(212, 108, 14, 10, 4).mas(lente(248, 100, 10, 6, -8)), { mat: "vidrio", corte: 1, vid: 1, d: D.frontal, n: 1, t0: 0.08 });
    // accesorios que solo aparecen en el despiece
    const acc = (E) => limitar(E.e * 3 - 0.25);
    P("parasol", tubo(96, 104, 131, 136).mas(girar([[104, 135], [191, 130], [191, 126.6], [104, 131.6]], 56)), { corte: 1, vid: 1, d: D.parasol, alfa: acc, mat: "papel" });
    P("aro-filtro", estriasX(tubo(178, 191, 110, 126), 180, 189, 126.3, 48), { corte: 1, vid: 1, ray: -1, d: D.filtro, alfa: acc });
    P("filtro-uv", disco(182, 186, 110, 56), { mat: "vidrio", corte: 1, vid: 1, d: D.filtro, alfa: acc });

    // ---- grupo de enfoque ----
    m = tubo(302, 368, 110, 118).mas(caja3(318, 356, 117.4, 126, -17, 17));
    for (const [x, h] of [[324, 3.6], [330, 2.4], [337, 3.6], [344, 2.4], [350, 3.6]]) m.linea([x, 126.3, -12], [x, 126.3, -12 + h * 4]);
    marcoY(m, 126.3, 321, -14, 353, 14);
    P("m-barril", m, { corte: 1, d: D.medio });
    {
      const p = [[306, 104], [364, 104]]; let alto = true;
      for (let x = 364; x >= 305.99; x -= 2.9) { p.push([x, alto ? 110 : 105.2]); alto = !alto; }
      P("m-interior", tubo(306, 364, 92, 104).mas(girar(p, 56)), { corte: 1, ray: -1, d: D.medio, t0: 0.04 });
    }
    P("m-vidrio", lente(316, 92, 10, 8, -4).mas(lente(326, 92, 12, 4, 8), lente(346, 92, 14, -5, -3)), { mat: "vidrio", corte: 1, vid: 1, d: D.medio, t0: 0.08 });

    // ---- diafragma ----
    m = tubo(372, 381, 86, 118).mas(tubo(391, 400, 86, 118), tubo(381, 391, 115, 118), caja3(384, 388, -127, -117.6, -3, 3), caja3(384, 400, -127, -124, -3, 3));
    P("d-caja", m, { corte: 1, d: D.dia, n: 2 });
    P("laminillas", laminillas(64, 0), { mat: "oscuro", d: D.dia, n: 2, dinamica: 1 });

    // ---- grupo trasero y bayoneta ----
    P("t-barril", girar([[404, 88], [404, 118], [410, 118], [428, 88]], 56).mas(tubo(404, 556, 74, 88)), { corte: 1, d: D.tras });
    P("t-interior", aletas(aletas(tubo(412, 440, 66, 74).mas(tubo(454, 476, 62, 74), tubo(502, 522, 56, 74)), 482, 496, 62, 74), 528, 546, 60, 74), { corte: 1, ray: -1, d: D.tras, t0: 0.04 });
    P("t-goma", estriasX(tubo(432, 504, 88, 95), 434, 502, 95.3, 56), { mat: "goma", corte: 1, d: D.tras });
    P("t-vidrio", lente(416, 66, 10, 7, -3, 48).mas(lente(426, 66, 10, 3, 6, 48), lente(458, 62, 14, 8, -4, 48), lente(506, 56, 12, 4, 8, 48)), { mat: "vidrio", corte: 1, vid: 1, d: D.tras, t0: 0.08 });
    m = tubo(548, 560, 88, 108).mas(caja3(512, 534, 87.6, 94, -9, 9));
    aroX(m, 547.7, 98); estriasX(m, 549, 559, 108.3, 36);
    P("t-bayoneta", m, { corte: 1, ray: -1, d: D.tras });
    m = caja3(508, 542, -101, -87.6, -14, 14).mas(cilZ(525, -94.5, 14, 18, 4.4, 12));
    for (const x of [512, 516, 534, 538]) m.linea([x, -91, 14.3], [x, -98, 14.3]);
    P("motor-af", m, { mat: "papel", d: D.tras, t0: 0.02 });

    // ---- cuerpo: carcasa hueca, partida en delantera y tapa trasera por x = 800 ----
    // medidas de una Nikon D7500 (135,5 × 104 × 72,5 mm), a la escala que fija el registro de la montura F: 46,5 mm de la brida al sensor
    // vista desde arriba: empuñadura adelantada a la derecha, hueco para los dedos, torre de la montura y frontal retirado a la izquierda
    const planta = redondear([[612, 238], [858, 238], [858, -365], [535, -365], [535, -214], [598, -188], [566, -160], [566, 158], [612, 186]], [24, 18, 44, 48, 30, 10, 14, 14, 14], 5);
    const plantaInt = meter(planta, 10);
    // hombros y base achaflanados: el mismo contorno, metido hacia dentro arriba y abajo
    m = cascara(apilar([[meter(planta, 5), -205], [planta, -198], [planta, 147], [meter(planta, 11), 165]]).mapa((x, z, y) => [x, y, z]), enPlanta(plantaInt, -193, 155));
    m.ruta([[800, 165.4, 227.2], [800, 147, 238.4], [800, -198, 238.4], [800, -205.4, 233.2], [800, -205.4, -360.2], [800, -198, -365.4], [800, 147, -365.4], [800, 165.4, -354.2]], true);   // junta de la tapa trasera
    marcoZ(m, -365.4, 742, -110, 846, 110); m.linea([748, -8, -365.4], [840, -8, -365.4]);                      // puerta de las tarjetas
    marcoZ(m, 238.4, 660, -120, 768, 110); m.linea([660, -14, 238.4], [768, -14, 238.4]); m.linea([660, 46, 238.4], [768, 46, 238.4]);   // tapas de goma de los conectores
    marcoY(m, -205.4, 540, -358, 730, -258);                                                                  // tapa de la batería
    marcoX(m, 611.6, 190, 100, 224, 120); escribir(m, "DX", 2, (u, v) => [611.6, 104 + v, 207 - anchoTexto("DX", 2) / 2 + u]);   // placa del frontal
    { const p = []; for (let k = 0; k < 20; k++) { const a = (k / 20) * TAU; p.push([565.6, 126 + 9 * Math.cos(a), -130 + 9 * Math.sin(a)]); } m.ruta(p, true); }   // luz de ayuda al enfoque
    marcoX(m, 534.6, -338, -178, -240, 128);                                                                  // goma de la empuñadura
    for (let y = -166; y <= 116; y += 14) m.linea([534.6, y, -334], [534.6, y, -244]);
    marcoY(m, 165.4, 708, -290, 796, -134);                                                                   // pantalla superior, con lo que marca
    escribir(m, "1/125", 3, (u, v) => [782 - v, 165.4, -148 - u]); escribir(m, "F8", 3, (u, v) => [782 - v, 165.4, -242 - u]);
    m.linea([746, 165.4, -150], [746, 165.4, -238]); for (let k = 0; k < 9; k++) m.linea([738, 165.4, -152 - k * 10.5], [738 - (k % 4 ? 5 : 10), 165.4, -152 - k * 10.5]);
    m.ruta([[730, 165.4, -250], [730, 165.4, -276], [718, 165.4, -276], [718, 165.4, -250]], true); m.linea([727, 165.4, -276], [727, 165.4, -279]); m.linea([721, 165.4, -276], [721, 165.4, -279]);
    marcoX(m, 858.4, -356, -150, -292, 100);                                                                  // apoyo del pulgar
    const huecosCarcasa = huecos([556, 592, 140.8], [[598, 150, -62, 734, 171, 62], [845, 100.8, -30.6, 880, 124, 30.6], [693.5, -209, -12.5, 718.5, -180, 12.5]]);
    P("carcasa", m, { mat: "papel", corte: 1, cx: 1, px: 800, huecos: huecosCarcasa });
    P("tapa-trasera", m, { mat: "papel", corte: 1, cx: -1, px: 800, huecos: huecosCarcasa, d: D.tapa });

    // cubierta del pentaprisma, por secciones en planta apiladas (como la carcasa): hombros en rampa, la cara del logo
    // tendida hacia atrás con su alero sobre la montura, el asiento de la zapata detrás y la cola que baja hasta el ocular.
    // La lista de capas baja primero por el hueco y sube luego por fuera: una sola piel cerrada, abierta por abajo
    const arcos = (poli, r, k = 3) => { const n = poli.length, out = []; for (let i = 0; i < n; i++) { const p = poli[i], a = poli[(i + n - 1) % n], b = poli[(i + 1) % n], ux = a[0] - p[0], uy = a[1] - p[1], vx = b[0] - p[0], vy = b[1] - p[1], lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy), d = Math.min(Array.isArray(r) ? r[i] : r, lu * 0.45, lv * 0.45), s = [p[0] + ux / lu * d, p[1] + uy / lu * d], e = [p[0] + vx / lv * d, p[1] + vy / lv * d]; for (let j = 0; j <= k; j++) { const t = j / k, c0 = (1 - t) * (1 - t), c1 = 2 * t * (1 - t), c2 = t * t; out.push([c0 * s[0] + c1 * p[0] + c2 * e[0], c0 * s[1] + c1 * p[1] + c2 * e[1]]); } } return out; };
    const sec8 = (xf, wf, xk, wm, xb, wb) => arcos([[xf, -wf], [xf, -30], [xf, 30], [xf, wf], [xk, wm], [xb, wb], [xb, -wb], [xk, -wm]], [18, 0.5, 0.5, 18, 14, 16, 16, 14]);
    // por encima de la junta la cubierta abraza al flash: la misma planta con una muesca delante, donde encaja la tapa
    const secU = (xt, wt, wn, xk, wm, xb, wb) => arcos([[xt, -wt], [722, -wn], [722, wn], [xt, wt], [xk, wm], [xb, wb], [xb, -wb], [xk, -wm]], [3, 3, 3, 3, 14, 16, 16, 14]);
    const sec4 = (xf, xb, wf, wb, rf, rb) => arcos([[xf, -wf], [xf, wf], [xb, wb], [xb, -wb]], [rf, rf, rb, rb]);
    m = apilar([
      [sec8(578, 48, 640, 76, 838, 70), 212], [sec8(566, 56, 630, 92, 846, 86), 190], [sec8(580, 66, 624, 102, 846, 92), 165],
      [sec8(540, 84, 620, 114, 858, 106), 165], [sec8(534, 80, 620, 112, 858, 104), 172], [sec8(547, 72, 630, 106, 858, 100), 200], [sec8(558, 66, 640, 98, 856, 92), 222],
      [secU(573, 67.5, 57, 641, 97, 855, 91), 222], [secU(580, 64, 56, 648, 85, 853, 79), 236], [secU(604, 61.5, 55, 662, 68, 850, 60), 244]]).mapa((x, z, y) => [x, y, z]);
    { const px = (y) => 533.4 + (y - 172) * 0.48, w = anchoTexto("NAREDO", 2.6); m.ruta([[px(180), 180, -46], [px(180), 180, 46], [px(214), 214, 46], [px(214), 214, -46]], true); escribir(m, "NAREDO", 2.6, (u, v) => [px(188 + v), 188 + v, -w / 2 + u]); }   // placa del nombre: es fija, el flash sale de encima
    P("joroba", m, { mat: "papel", corte: 1, ray: -1, d: D.joroba });
    P("boton-flash", cilZ(590, 190, 90, 99, 8, 14), { mat: "goma", lado: 1, d: D.joroba });
    // zapata: 23 × 26 mm, al fondo de la cubierta, con sus guías y contactos
    m = caja3(728, 840, 244, 248, -52, 52).mas(caja3(728, 840, 248, 255, 40, 52), caja3(728, 840, 248, 255, -52, -40), caja3(728, 840, 255, 258, 28, 52), caja3(728, 840, 255, 258, -52, -28));
    { const p = []; for (let k = 0; k < 20; k++) { const a = (k / 20) * TAU; p.push([790 + 9 * Math.cos(a), 248.3, 9 * Math.sin(a)]); } m.ruta(p, true); for (const [x, z] of [[768, -12], [768, 12], [812, 0]]) m.ruta([[x - 4, 248.3, z - 4], [x + 4, 248.3, z - 4], [x + 4, 248.3, z + 4], [x - 4, 248.3, z + 4]], true); }
    P("zapata", m, { corte: 1, d: D.zapata, t0: 0.1 });
    // flash abatible: solo la tapa de arriba, fina, que sigue las caras de la cubierta; gira por detrás, delante de la zapata
    {
      m = apilar([[sec4(576, 710, 50, 44, 8, 2), 242], [sec4(566, 712, 56, 47, 8, 2), 222], [sec4(556.5, 720.5, 65.5, 55.5, 14, 2), 222], [sec4(568, 720.5, 60, 53, 14, 2), 246], [sec4(576, 718, 54, 49, 10, 2), 250]]).mapa((x, z, y) => [x, y, z]);
      m.ruta([[708, 250.4, -46], [708, 250.4, 46]]);   // bisagra
      P("flash-tapa", m, { mat: "papel", corte: 1, ray: -1, d: D.flash, t0: 0.04 });
      P("flash", cilZ(586, 233, -40, 40, 5, 12), { mat: "vidrio", corte: 1, vid: 1, d: D.flash, t0: 0.04 });
    }

    // montura, con sus tornillos
    m = tubo(560, 580, 88, 112);
    aroX(m, 559.7, 104);
    for (let k = 0; k < 5; k++) { const a = (k / 5) * TAU + 0.4; aroX(m, 559.7, 3.4, 100 * Math.cos(a), 100 * Math.sin(a), 10); }
    P("montura", m, { corte: 1, ray: -1, d: D.montura });
    P("boton-objetivo", cilX(600, 612, -6, 206, 14, 20), { mat: "goma", lado: 1 });
    // dos de sus tornillos, que en el despiece salen por delante, y el punto rojo que marca dónde encaja el objetivo
    {
      let t = new Malla();
      for (const k of [3, 4]) { const a = (k / 5) * TAU + 0.4, cy = 100 * Math.cos(a), cz = 100 * Math.sin(a); t = t.mas(cilX(553, 558, cy, cz, 5.4, 12), cilX(558, 578, cy, cz, 2.3, 8)); t.linea([552.7, cy - 3.6, cz], [552.7, cy + 3.6, cz]); }
      P("tornillos-montura", t, { d: [-50, 0, 0], t0: 0.02, alfa: acc });
      t = new Malla();
      for (const [x, z] of [[630, -60], [780, -60], [790, -300], [650, -150]]) { t = t.mas(cilY(x, z, -209, -205.5, 5.4, 12), cilY(x, z, -205.5, -185, 2.3, 8)); t.linea([x - 3.6, -209.3, z], [x + 3.6, -209.3, z]); }
      P("tornillos-base", t, { d: [0, -84, 0], t0: 0.06, alfa: acc });
    }
    P("indice", cilX(562, 567.6, 74, -128, 5.6, 14), { mat: "papel", rojo: 1 });

    // mandos de arriba
    m = tornoY(590, -258, [[165, 0], [165, 40], [171, 40], [171, 26], [180, 26], [183, 20], [183, 0]], 32);
    P("disparador", m, { d: D.diales, t0: 0.1 });
    // rueda de modos, a la izquierda del visor, con la de disparo debajo
    m = tornoY(0, 0, [[134, 0], [134, 60], [145, 60], [145, 53], [168, 53], [172, 49], [172, 0]], 48);
    for (let k = 0; k < 48; k++) { const a = (k / 48) * TAU, c = Math.cos(a), s = Math.sin(a); m.linea([53.3 * c, 149, 53.3 * s], [53.3 * c, 166, 53.3 * s]); if (k % 2) m.linea([60.3 * c, 136, 60.3 * s], [60.3 * c, 143, 60.3 * s]); }
    { const p = [], q = []; for (let k = 0; k < 32; k++) { const a = (k / 32) * TAU; p.push([37 * Math.cos(a), 172.3, 37 * Math.sin(a)]); q.push([11 * Math.cos(a), 172.3, 11 * Math.sin(a)]); } m.ruta(p, true); m.ruta(q, true); for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU; m.linea([40 * Math.cos(a), 172.3, 40 * Math.sin(a)], [47 * Math.cos(a), 172.3, 47 * Math.sin(a)]); } }
    m.mapa((x, y, z) => [x * 0.9, 165 + (y - 134) * 1.3, z * 0.9]);   // 24 mm de diámetro y 11 de alto entre las dos ruedas
    P("dial", m, { lado: 1, d: D.diales, t0: 0.14, anim: (E) => M4.mul(M4.tras(752, 0, 171), M4.rotY(E.dial)) });
    // diales de mando: el secundario asoma por delante de la empuñadura y el principal por detrás
    const moleta = (cx, cz, y0, y1, r) => { const w = cilY(cx, cz, y0, y1, r, 24); for (let k = 0; k < 24; k++) { const a = (k / 24) * TAU; w.linea([cx + (r + 0.3) * Math.cos(a), y0 + 2, cz + (r + 0.3) * Math.sin(a)], [cx + (r + 0.3) * Math.cos(a), y1 - 2, cz + (r + 0.3) * Math.sin(a)]); } return w; };
    P("dial-delantero", moleta(542, -276, 112, 128, 18), { mat: "goma", d: [-44, 0, 0], t0: 0.1 });
    P("dial-trasero", moleta(850, -286, 126, 142, 22), { mat: "goma", d: D.tapa, t0: 0.03 });
    P("botones-sup", cilY(652, -220, 165, 170, 8, 16).mas(cilY(666, -268, 165, 170, 10, 16), cilY(644, -315, 165, 170, 8, 16)), { mat: "goma", d: D.diales, t0: 0.18 });
    const aroCorrea = (x, y, z) => girar(C.circulo(0, 11, 1.8, 8), 20).mapa((h, a, b) => [x + a, y + b, z + h]);
    P("enganche-d", caja3(775, 795, 124, 142, -373, -365).mas(aroCorrea(785, 116, -373)), {});
    P("enganche-i", caja3(726, 746, 124, 142, 238, 246).mas(aroCorrea(736, 116, 246)), { lado: 1 });

    // trasera: pantalla, ocular y botones (se van con la tapa)
    m = enFrente(redondear(rect(-166, -190, 166, 80), 8), 858, 866);   // pantalla de 3,2 pulgadas, centrada bajo el ocular
    marcoX(m, 866.4, -150, -160, 150, 40); { const w = anchoTexto("NAREDO", 1.5); escribir(m, "NAREDO", 1.5, (u, v) => [866.4, -181 + v, w / 2 - u]); }
    {
      // lo que enseña la pantalla: el monte de la portada, con el recuadro de enfoque y los datos del disparo
      const pa = (u, v) => [866.4, -160 + v * 1.327, 150 - u * 1.327], tr = (pts, cerrar) => m.ruta(pts.map(([u, v]) => pa(u, v)), !!cerrar);
      tr([[0, 50], [26, 70], [44, 60], [76, 112], [92, 94], [106, 104], [138, 62], [158, 76], [190, 52], [226, 68]]);
      tr([[0, 34], [38, 50], [66, 40], [118, 58], [166, 38], [226, 46]]);
      tr([[66, 96], [76, 112], [84, 102]]); tr([[70, 104], [76, 100], [80, 105]]);
      { const p = []; for (let k = 0; k < 20; k++) { const a = (k / 20) * TAU; p.push([182 + 10 * Math.cos(a), 122 + 10 * Math.sin(a)]); } tr(p, true); }
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) tr([[113 + sx * 22, 80 + sy * 8], [113 + sx * 22, 80 + sy * 15], [113 + sx * 14, 80 + sy * 15]]);
      tr([[0, 22], [226, 22]]);
      escribir(m, "F8", 1.5, (u, v) => pa(10 + u, 7 + v)); escribir(m, "1/125", 1.5, (u, v) => pa(40 + u, 7 + v));
      tr([[190, 8], [214, 8], [214, 16], [190, 16]], true); tr([[214, 10], [217, 10], [217, 14], [214, 14]]); tr([[194, 8], [194, 16]]); tr([[199, 8], [199, 16]]); tr([[204, 8], [204, 16]]);
    }
    P("lcd", m, { mat: "papel", corte: 1, d: D.lcd, t0: 0.05 });
    P("visera", anilloFrente(redondear(rect(-90, 84, 90, 172), 22), rect(-36, 96, 36, 130), 858, 880), { mat: "goma", corte: 1, d: D.lcd, t0: 0.05 });
    P("canal-visor", anilloFrente(rect(-30, 101.4, 30, 123.6), rect(-28.6, 102.8, 28.6, 122.2), 764, 858), { corte: 1, d: D.tapa });
    P("oculares", lente(770, 9.2, 5, 2, 2, 24).mas(lente(812, 9.2, 4, -1.5, 2.5, 24)).mover(0, 113, 0), { mat: "vidrio", corte: 1, vid: 1, d: D.tapa });
    m = cilX(858, 863, -15, -220, 38, 36).mas(cilX(863, 866, -15, -220, 14, 16)); aroX(m, 863.3, 30, -15, -220, 28);   // cruceta
    for (const [y, z, r] of [[132, -178, 13], [-113, -257, 11], [-156, -219, 13]]) m.mas(cilX(858, 862, y, z, r, 14));
    P("botonera", m, { mat: "goma", d: D.tapa, t0: 0.03 });
    m = new Malla(); for (const y of [57, 4, -48, -100, -153]) m.mas(cilX(858, 862, y, 202, 13, 14)); m.mas(cilX(858, 862, 129, 183, 11, 14)); m.mas(cilX(858, 862, 134, 131, 11, 14));
    P("botonera-i", m, { mat: "goma", lado: 1, d: D.tapa });

    // base: rosca del trípode y tacos de goma
    m = tornoY(706, 0, [[-205, 8], [-180, 8], [-180, 12], [-205, 12]], 24);
    P("rosca-tripode", m, { corte: 1, ray: -1, d: D.base });
    P("tacos", caja(604, 674, 565, 569, -56, 56).mas(caja(762, 842, 565, 569, -56, 56)), { mat: "goma", corte: 1, d: D.base });

    // ---- caja del espejo ----
    m = cascara(caja(578, 728, 446, 476, -62, 62), caja(672, 724, 450, 472, -34, 34));
    for (let x = 586; x <= 664; x += 5) m.linea([x, Y(446) + 0.4, -60], [x, Y(446) + 0.4, 60]);            // estrías contra los reflejos
    P("bancada", m, { corte: 1, ray: -1 });
    m = caja(676, 720, 452, 470, -30, 30);
    marcoY(m, Y(452) + 0.3, 686, -12, 709, 12);
    P("modulo-af", m, { mat: "papel" });
    P("ejes", cilZ(706, Y(326), -58, 58, 3.2, 12).mas(cilZ(628.4, Y(402.6), -58, -46, 2.6, 10)), {});
    {
      // muelle de retorno: una hélice junto a la bisagra
      const a = [710, Y(321), -56], b = [720.4, Y(293.4), -56], n = 96, p = [];
      for (let k = 0; k <= n; k++) { const t = k / n, f = t * 9 * TAU; p.push([a[0] + (b[0] - a[0]) * t + 3 * Math.cos(f) * 0.93, a[1] + (b[1] - a[1]) * t - 3 * Math.cos(f) * 0.35, a[2] + 3 * Math.sin(f)]); }
      P("muelle", new Malla().ruta(p, false, 1), {});
    }
    const anguloEspejo = (esp) => (135 + 62 * esp) * RAD;
    m = caja3(0, 100, -1.6, 1.6, -52, 52);
    marcoY(m, 1.9, 4, -48, 96, 48);
    P("espejo", m, { mat: "espejo", n: 3, anim: (E) => M4.mul(M4.tras(706, Y(326), 0), M4.rotZ(-anguloEspejo(E.esp))) });
    P("espejo-2", caja3(0, 36, -1, 1, -22, 22), { mat: "espejo", n: 3, anim: (E) => {
      const th = anguloEspejo(E.esp), th2 = th - Math.PI / 2 * (1 - limitar(E.esp * 1.6));
      return M4.mul(M4.tras(706 + 30 * Math.cos(th), Y(326) - 30 * Math.sin(th), 0), M4.rotZ(-th2));
    } });

    // ---- visor ----
    P("marco-pantalla", anilloPlanta(rect(629, -57, 715, 57), rect(636, -50, 708, 50), Y(283), Y(274)), { corte: 1, d: D.pantalla, n: 4, t0: 0.05 });
    P("pantalla-enfoque", caja(636, 708, 277, 281, -50, 50), { mat: "vidrio", corte: 1, vid: 1, d: D.pantalla, n: 4, t0: 0.05 });
    {
      const p = [[638, 275], [706, 275]];
      for (let k = 1; k < 10; k++) { const t = k / 10; p.push([(1 - t) * (1 - t) * 706 + 2 * t * (1 - t) * 672 + t * t * 638, (1 - t) * (1 - t) * 275 + 2 * t * (1 - t) * 264 + t * t * 275]); }
      P("condensador", enXY(p, -48, 48), { mat: "vidrio", corte: 1, vid: 1, d: D.condensador, n: 4, t0: 0.08 });
    }
    {
      // pentaprisma de techo: el techo son dos caras a dos aguas sobre la arista que sigue el eje
      const w = 46, P0 = [628, 264], P1 = [716, 264], P2 = [716, 214.2], P3 = [644, 184.4], P4 = [609, 218], Q2 = [716, 240.2], Q3 = [625.1, 202.5];
      const v = (p, z) => [p[0], Y(p[1]), z];
      P("prisma", poliedro([
        [v(P0, -w), v(P1, -w), v(P1, w), v(P0, w)],
        [v(P1, -w), v(P1, w), v(Q2, w), v(P2, 0), v(Q2, -w)],
        [v(P2, 0), v(Q2, w), v(Q3, w), v(P3, 0)], [v(P2, 0), v(P3, 0), v(Q3, -w), v(Q2, -w)],
        [v(P3, 0), v(Q3, w), v(P4, w), v(P4, -w), v(Q3, -w)],
        [v(P4, -w), v(P4, w), v(P0, w), v(P0, -w)],
        [v(P0, w), v(P1, w), v(Q2, w), v(Q3, w), v(P4, w)], [v(P0, -w), v(P1, -w), v(Q2, -w), v(Q3, -w), v(P4, -w)],
      ]), { mat: "vidrio", corte: 1, vid: 1, d: D.prisma, n: 4 });
    }
    P("fotometro", caja(724.4, 727.8, 218, 230, -7, 7).mas(cilX(719.6, 722.4, Y(224), 0, 5, 12)), { mat: "papel", d: D.prisma, t0: 0.06 });

    // ---- obturador de plano focal ----
    m = anilloFrente(rect(-64, -64, 64, 76), rect(-49, -34, 49, 34), 727, 729.5).mas(anilloFrente(rect(-64, -64, 64, 76), rect(-49, -34, 49, 34), 741.5, 744), caja(729.5, 741.5, 284, 312, -64, 64), caja(729.5, 741.5, 398, 424, -64, 64));
    P("obturador", m, { n: 5, d: D.obt });
    // dos cortinillas de cuatro láminas: la primera se recoge abajo, la segunda baja desde arriba
    for (let k = 0; k < 4; k++) {
      P("cortina-a" + k, caja3(731 + (k % 2) * 2.2, 732.6 + (k % 2) * 2.2, -21, 0, -60, 60), { mat: "oscuro", n: 5, d: D.obt, anim: (E) => M4.tras(0, Y(mezclar(320 + k * 19.7, 400 + k * 1.2, E.cortA)), 0) });
      P("cortina-b" + k, caja3(736.4 + (k % 2) * 2.2, 738 + (k % 2) * 2.2, -21, 0, -60, 60), { mat: "oscuro", n: 5, d: D.obt, anim: (E) => M4.tras(0, Y(mezclar(288 + k * 1.2, 320 + k * 19.7, E.cortB)), 0) });
    }
    // motor de carga y tren de engranajes
    const engranaje = (r, n) => { const p = [], d = TAU / n; for (let k = 0; k < n; k++) for (const [f, q] of [[0, r - 2.4], [0.18, r], [0.5, r], [0.68, r - 2.4]]) p.push([q * Math.cos((k + f) * d), q * Math.sin((k + f) * d)]); return p; };
    const rueda = (nombre, cx, cy, r, n, k) => {
      const g = extruir(engranaje(r, n), 24, 30);
      { const p = []; for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; p.push([r * 0.3 * Math.cos(a), r * 0.3 * Math.sin(a), 30.3]); } g.ruta(p, true); g.linea([-r * 0.3, 0, 30.3], [r * 0.3, 0, 30.3]); }
      P(nombre, g, { d: D.obt, n: 5, t0: 0.05, anim: (E) => M4.mul(M4.tras(cx, Y(cy), 0), M4.rotZ(E.giro * k)) });
    };
    rueda("rueda-1", 746, 452, 12, 18, 1); rueda("rueda-2", 763.9, 455.3, 8, 12, -1.5); rueda("rueda-3", 772.1, 448.4, 5, 8, 2.4);
    P("motor", cilZ(746, Y(452), -44, 24, 9.5, 20), { mat: "papel", d: D.obt, n: 5, t0: 0.05 });

    // ---- sensor y electrónica ----
    P("paso-bajo", caja(746, 750, 324, 396, -50, 50), { mat: "vidrio", n: 6, d: D.pasoBajo });
    m = caja(753, 760, 328, 392, -47.2, 47.2);
    for (let k = 1; k < 12; k++) { const z = -47.2 + k * 94.4 / 12; m.linea([752.6, Y(328), z], [752.6, Y(392), z]); }
    for (let k = 1; k < 8; k++) { const y = Y(328) - k * 8; m.linea([752.6, y, -47.2], [752.6, y, 47.2]); }
    P("sensor", m, { mat: "sensor", n: 6, d: D.sensor });
    m = caja(760, 767, 318, 402, -58, 58).mas(caja(771, 776, 288, 432, -78, 78));
    for (const [y, z] of [[300, -66], [300, 66], [420, -66], [420, 66]]) m.mas(cilX(767, 771, Y(y), z, 3.4, 10));
    P("placa-sensor", m, { mat: "papel", n: 6, d: D.sensor, t0: 0.03 });
    P("chips-sensor", caja(776, 784, 300, 318, -30, 10).mas(caja(776, 786, 338, 372, -24, 24), caja(776, 784, 392, 408, 18, 50)), { mat: "oscuro", d: D.sensor, t0: 0.03 });
    m = caja(842, 846, 272, 464, -200, 160);
    // pistas del circuito
    for (const r of [[[300, -150], [300, -90], [326, -70]], [[340, -12], [340, 30], [322, 44]], [[384, -40], [420, -40], [420, 60]], [[296, 12], [286, 12], [286, 120], [330, 120]], [[405, -104], [405, -80], [384, -70]], [[440, 40], [440, 90], [404, 110]], [[350, -70], [350, -130], [400, -150]], [[448, -60], [456, -100], [456, -170]]])
      m.ruta(r.map(([y, z]) => [841.6, Y(y), z]));
    for (const [y, z] of [[282, -190], [282, 150], [454, -190], [454, 150]]) aroX(m, 841.6, 4, Y(y), z, 10);
    P("placa-base", m, { mat: "papel", d: D.placa });
    m = caja(833, 842, 326, 384, -70, -12).mas(caja(835, 842, 296, 322, 12, 70), caja(836, 842, 396, 414, -150, -104), caja(836, 842, 404, 430, 60, 120), caja(834, 842, 440, 456, -60, 40));
    marcoX(m, 832.6, -62, Y(376), -20, Y(334));
    P("chips", m, { mat: "oscuro", d: D.placa, t0: 0.03 });
    P("condensadores", cilX(830, 842, Y(300), -120, 7, 14).mas(cilX(830, 842, Y(300), -144, 7, 14), cilX(832, 842, Y(352), -172, 6, 14), cilX(832, 842, Y(380), 140, 6, 14)), { mat: "papel", d: D.placa, t0: 0.05 });
    {
      // cinta flexible del sensor a la placa
      const c = [[773.5, 288], [773.5, 271], [775, 267.4], [779, 265], [836, 265], [840, 267.4], [841.4, 271], [841.4, 273]], g = 0.8, izq = [], der = [];
      for (let i = 0; i < c.length; i++) {
        const a = c[Math.max(0, i - 1)], b = c[Math.min(c.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
        izq.push([c[i][0] + nx * g, c[i][1] + ny * g]); der.push([c[i][0] - nx * g, c[i][1] - ny * g]);
      }
      P("cinta", enXY(izq.concat(der.reverse()), -14, 26), { mat: "papel", d: D.placa, t0: 0.06 });
    }
    // tarjeta SD (24 × 32 mm): entra de lado, por la puerta de la empuñadura
    m = enFrente([[-330, -62], [-200, -62], [-188, -50], [-188, 45], [-330, 45]], 822, 831);
    for (let k = 0; k < 8; k++) m.linea([831.4, -52 + k * 12, -194], [831.4, -52 + k * 12, -212]);
    marcoX(m, 821.6, -318, -40, -214, 26);
    P("tarjeta-sd", m.mover(0, 0, -22), { mat: "papel", d: D.sd, t0: 0.1 });
    // batería EN-EL15a: 40 × 56 × 20,5 mm, de pie dentro de la empuñadura
    m = caja(546, 724, 304, 551, -331, -240);
    marcoZ(m, -239.6, 562, Y(530), 708, Y(346)); m.linea([596, Y(322), -239.6], [612, Y(322), -239.6]); m.linea([604, Y(314), -239.6], [604, Y(330), -239.6]); m.linea([656, Y(322), -239.6], [672, Y(322), -239.6]);
    for (const z of [-316, -286, -256]) m.linea([560, Y(304) + 0.3, z], [710, Y(304) + 0.3, z]);
    P("bateria", m.mover(0, 0, -22), { mat: "papel", d: D.bateria, t0: 0.08 });

    // lo que se fotografía y el ojo que mira por el visor: los mismos dibujos del plano, de pie en el plano del corte
    const montada = (E) => 1 - limitar(E.e * 3);
    plano.querySelectorAll(".plano__sujeto").forEach((g, i) => P("sujeto-" + i, trazosDe(g), { alfa: (E) => E["s" + i] * montada(E) }));
    const gOjo = plano.querySelector(".plano__ojo");
    if (gOjo) P("ojo", trazosDe(gOjo), { alfa: (E) => E.ojo * montada(E) });
  }

  // pasa a líneas los trazos de un grupo del plano (tramo a tramo: cada M empieza uno)
  function trazosDe(grupo, paso = 3) {
    const m = new Malla(), tmp = document.createElementNS("http://www.w3.org/2000/svg", "path");
    for (const e of grupo.querySelectorAll("path, circle, ellipse")) {
      if ((e.getAttribute("fill") || "").startsWith("url")) continue;
      const tramos = e.tagName === "path" ? e.getAttribute("d").split(/(?=M)/).filter(Boolean) : [null];
      for (const d of tramos) {
        let g = e;
        if (d !== null) { tmp.setAttribute("d", d); g = tmp; }
        const L = g.getTotalLength(), n = Math.max(1, Math.ceil(L / paso)), pts = [];
        for (let k = 0; k <= n; k++) { const q = g.getPointAtLength((L * k) / n); pts.push([q.x, Y(q.y), 0]); }
        m.ruta(pts, false, e.classList.contains("plano__fino") ? 2 : 1);
      }
    }
    return m;
  }
  // agujeros que se recortan al pintar: un cilindro en torno al eje y hasta cuatro cajas
  function huecos(cil, cajas) {
    const h = { cil: cil ? [cil[0], cil[1], cil[2], 1] : [0, 0, 0, 0], cmin: new Float32Array(12), cmax: new Float32Array(12), nc: cajas.length };
    cajas.forEach((c, i) => { h.cmin.set(c.slice(0, 3), i * 3); h.cmax.set(c.slice(3), i * 3); });
    return h;
  }
  // el iris: siete hojas, cada una tapa lo que queda más allá de un lado del heptágono
  function laminillas(a, giro) {
    const m = new Malla(), Rr = 100, d = a * Math.cos(Math.PI / 7), al = Math.acos(d / Rr);
    for (let k = 0; k < 7; k++) {
      const u = (k / 7) * TAU + giro, pts = [];
      for (let i = 0; i <= 10; i++) { const t = u - al + (2 * al * i) / 10; pts.push([Rr * Math.cos(t), Rr * Math.sin(t)]); }
      const x = 383.2 + k * 0.8;
      m.mas(extruir(pts, x, x + 0.5).mapa((y, z, xx) => [xx, y, z]));
    }
    return m;
  }
  const RADIO_AP = (ap) => mezclar(14, 64, ap);

  /* ---------- rótulos: sobre la maqueta, en una capa SVG ---------- */
  // p: punto de la pieza · o: hacia dónde sale la línea, en píxeles · v: cuándo se ve
  const enFig = (clave) => (E) => Math.min(E.cer, E[clave]) * (1 - limitar(E.e * 3));
  const enDespiece = (E) => limitar(E.glo * 2 - 1);
  const ROTULOS = [
    { n: 1, t: "GRUPO FRONTAL", pieza: "f-barril", p: [226, 120, 0], o: [-34, -62] },
    { n: 2, t: "DIAFRAGMA", pieza: "d-caja", p: [386, 118, 0], o: [26, -74] },
    { n: 3, t: "ESPEJO", pieza: "espejo", p: [62, 0, 30], o: [-62, 66] },
    { n: 4, t: "PENTAPRISMA", pieza: "prisma", p: [682, Y(200), 0], o: [70, -58] },
    { n: 5, t: "OBTURADOR", pieza: "obturador", p: [735, Y(424), 40], o: [-44, 84] },
    { n: 6, t: "SENSOR", pieza: "sensor", p: [757, Y(392), 40], o: [58, 96] },
    { t: "ROSCA DE FILTRO", pieza: "f-barril", p: [198, 118, 0], o: [-46, -34], v: enFig("a1") },
    { t: "ANILLO DE ENFOQUE", pieza: "f-goma", p: [252, -127, 0], o: [-10, 62], v: enFig("a1") },
    { t: "HELICOIDE", pieza: "m-interior", p: [335, -107, 0], o: [8, 84], v: enFig("a1") },
    { t: "MOTOR AF", pieza: "motor-af", p: [525, -101, 0], o: [16, 62], v: enFig("a1") },
    { t: "PANTALLA DE ENFOQUE", pieza: "pantalla-enfoque", p: [640, Y(279), 0], o: [-74, -8], v: enFig("a4"), ancla: "end" },
    { t: "OCULAR", pieza: "oculares", p: [791, 113, 0], o: [26, -86], v: enFig("a4") },
    { t: "MÓDULO AF", pieza: "modulo-af", p: [690, Y(461), 0], o: [-70, 46], v: enFig("a4") },
    { t: "FOTÓMETRO", pieza: "fotometro", p: [726, Y(222), 0], o: [64, -60], v: enFig("a4") },
    { t: "MOTOR DE CARGA", pieza: "motor", p: [746, Y(452), 26], o: [-76, 44], v: enFig("a5") },
    { t: "CORTINILLAS", pieza: "obturador", p: [728, Y(300), 50], o: [-60, -50], v: enFig("a5") },
    { t: "f/2,8", id: "f", pieza: "d-caja", p: [386, -118, 0], o: [40, 70], v: enFig("a2") },
    { t: "PARASOL", pieza: "parasol", p: [150, 132, 0], o: [0, -44], v: enDespiece },
    { t: "FILTRO UV", pieza: "aro-filtro", p: [184, -126, 0], o: [0, 50], v: enDespiece },
    { t: "HELICOIDE DE ENFOQUE", pieza: "m-barril", p: [335, -118, 0], o: [0, 60], v: enDespiece },
    { t: "GRUPO TRASERO", pieza: "t-goma", p: [470, 95, 0], o: [0, -52], v: enDespiece },
    { t: "MONTURA", pieza: "montura", p: [570, -112, 0], o: [-10, 64], v: enDespiece },
    { t: "ZAPATA", pieza: "zapata", p: [784, 258, 0], o: [40, -34], v: enDespiece },
    { t: "FLASH", pieza: "flash-tapa", p: [630, 250, 0], o: [-50, -30], v: enDespiece, ancla: "end" },
    { t: "PANTALLA DE ENFOQUE", pieza: "marco-pantalla", p: [632, Y(278), 0], o: [-64, -12], v: enDespiece, ancla: "end" },
    { t: "FILTRO DE PASO BAJO", pieza: "paso-bajo", p: [748, Y(324), 0], o: [-20, -66], v: enDespiece },
    { t: "PLACA BASE", pieza: "placa-base", p: [844, Y(272), 60], o: [20, -84], v: enDespiece },
    { t: "TAPA TRASERA", pieza: "tapa-trasera", p: [846, 165, -120], o: [30, -52], v: enDespiece },
    { t: "PANTALLA", pieza: "lcd", p: [866, -190, 20], o: [30, 56], v: enDespiece },
    { t: "TARJETA SD", pieza: "tarjeta-sd", p: [826, -62, -322], o: [40, 60], v: enDespiece },
    { t: "BATERÍA", pieza: "bateria", p: [634, -191, -262], o: [-44, 44], v: enDespiece, ancla: "end" },
  ];

  // los rótulos de las piezas del objetivo se ensanchan con él
  for (const r of ROTULOS) if (ES_LENTE.test(r.pieza)) r.p = [r.p[0], r.p[1] * KL, r.p[2] * KL];

  /* ---------- encuadres, uno por lámina: giro, inclinación, a dónde mira y qué trozo tiene que caber ---------- */
  const VISTAS = [
    { yaw: -40, pitch: 13, obj: [540, 22, -40], w: 1020, h: 740 },
    { yaw: -16, pitch: 11, obj: [330, 0, 0], w: 800, h: 520 },
    { yaw: 16, pitch: 9, obj: [748, 30, 0], w: 540, h: 480 },
    { yaw: -44, pitch: 10, obj: [742, -8, 10], w: 340, h: 310 },
    { yaw: -56, pitch: 9, obj: [340, 0, 10], w: 620, h: 480 },
    { yaw: -46, pitch: 24, obj: [455, 110, -20], w: 1800, h: 1260 },
  ];
  const VISTAS_M = [
    { yaw: -40, pitch: 13, obj: [570, -10, -40], w: 1120, h: 800 },
    { yaw: -16, pitch: 11, obj: [330, 0, 0], w: 760, h: 480 },
    { yaw: 16, pitch: 9, obj: [748, 30, 0], w: 500, h: 440 },
    { yaw: -44, pitch: 10, obj: [742, -8, 10], w: 320, h: 280 },
    { yaw: -56, pitch: 9, obj: [340, 0, 10], w: 580, h: 440 },
    { yaw: -46, pitch: 24, obj: [455, 90, -20], w: 1760, h: 1180 },
  ];
  const NOMBRES = ["Conjunto", "Fig. 1 · Óptica", "Fig. 2 · Visor", "Fig. 3 · Obturador", "Fig. 4 · Diafragma", "Despiece"];
  const FOV = 20 * RAD;

  /* ---------- puesta en marcha ---------- */
  const lienzo = document.createElement("canvas");
  lienzo.className = "plano__3d";
  lienzo.setAttribute("role", "img");
  lienzo.setAttribute("aria-label", "Maqueta en tres dimensiones de una cámara réflex. Se gira arrastrando.");
  const NS = "http://www.w3.org/2000/svg";
  const capa = document.createElementNS(NS, "svg");
  capa.setAttribute("class", "plano__rot3d");
  let motor = null, hS, hV, hP, hE, listo = false;
  let raton = null, sobre = null, etq = null, hC, triedro = null, toque = 0, firmaAnt = "";
  // cotas del conjunto, en milímetros: dónde va el número de cada una
  const COTAS = [{ t: "72,5", p: [696, -205, 300] }, { t: "135,5", p: [926, 165, 110] }, { t: "104", p: [858, 26, 278] }];
  // cómo se llama cada pieza cuando se le pasa el ratón por encima
  const NOMBRE_PIEZA = {
    "f-barril": "Barril frontal", "f-interior": "Portalentes frontal", "f-goma": "Anillo de enfoque", "f-vidrio": "Lentes del grupo frontal",
    parasol: "Parasol", "aro-filtro": "Aro del filtro", "filtro-uv": "Filtro UV", "m-barril": "Barril de enfoque", "m-interior": "Helicoide", "m-vidrio": "Lentes de enfoque",
    "d-caja": "Caja del diafragma", laminillas: "Laminillas del diafragma", "t-barril": "Barril trasero", "t-interior": "Portalentes trasero", "t-goma": "Anillo de diafragmas",
    "t-vidrio": "Lentes del grupo trasero", "t-bayoneta": "Bayoneta", "motor-af": "Motor de enfoque", carcasa: "Carcasa", "tapa-trasera": "Tapa trasera", joroba: "Cubierta del pentaprisma",
    zapata: "Zapata del flash", flash: "Tubo del flash", "flash-tapa": "Flash", "boton-flash": "Botón del flash", "dial-delantero": "Dial secundario", "dial-trasero": "Dial principal", montura: "Montura", "tornillos-montura": "Tornillos de la montura", "tornillos-base": "Tornillos de la base", indice: "Índice de montaje",
    "boton-objetivo": "Botón de desbloqueo", disparador: "Disparador", dial: "Dial de modos", "botones-sup": "Botones", "enganche-d": "Enganche de la correa", "enganche-i": "Enganche de la correa",
    lcd: "Pantalla", visera: "Visera del ocular", "canal-visor": "Canal del visor", oculares: "Lentes del ocular", botonera: "Botonera", "botonera-i": "Botonera", "rosca-tripode": "Rosca del trípode",
    tacos: "Tacos de apoyo", bancada: "Caja del espejo", "modulo-af": "Módulo de enfoque", ejes: "Ejes del espejo", muelle: "Muelle del espejo", espejo: "Espejo principal", "espejo-2": "Espejo secundario",
    "marco-pantalla": "Marco de la pantalla de enfoque", "pantalla-enfoque": "Pantalla de enfoque", condensador: "Lente condensadora", prisma: "Pentaprisma", fotometro: "Fotómetro",
    obturador: "Marco del obturador", "cortina-a": "Primera cortinilla", "cortina-b": "Segunda cortinilla", rueda: "Engranajes de carga", motor: "Motor de carga", "paso-bajo": "Filtro de paso bajo",
    sensor: "Sensor", "placa-sensor": "Placa del sensor", "chips-sensor": "Electrónica del sensor", "placa-base": "Placa base", chips: "Procesador", condensadores: "Condensadores",
    cinta: "Cinta flexible", "tarjeta-sd": "Tarjeta SD", bateria: "Batería",
  };
  const nombreDe = (p) => p.nom || (p.nom = NOMBRE_PIEZA[p.nombre] || NOMBRE_PIEZA[p.nombre.replace(/-?\d+$/, "")] || "");
  const COL = {}, MAT = {};

  function leerColores() {
    const cs = getComputedStyle(html);
    const hex = (v) => { const s = cs.getPropertyValue(v).trim(), n = parseInt(s.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
    const mz = (a, b, t) => [mezclar(a[0], b[0], t), mezclar(a[1], b[1], t), mezclar(a[2], b[2], t)];
    const papel = hex("--caliza"), tinta = hex("--tinta"), ruta = hex("--ruta"), agua = hex("--agua");
    Object.assign(COL, { papel, tinta, ruta, agua });
    const mat = (c, s, t, ray) => ({ c, s, t, ray, cA: mz(c, ruta, 0.1), sA: mz(s, ruta, 0.16), tA: mz(t, ruta, 0.08) });
    MAT.papel = mat(papel, mz(papel, tinta, 0.1), papel, [7, 1, 0.5]);
    MAT.metal = mat(mz(papel, tinta, 0.025), mz(papel, tinta, 0.14), papel, [7, 1, 0.5]);
    MAT.goma = mat(mz(papel, tinta, 0.2), mz(papel, tinta, 0.34), mz(papel, tinta, 0.1), [3.6, 1, 0.62]);
    MAT.vidrio = mat(mz(papel, agua, 0.1), mz(papel, agua, 0.2), mz(papel, agua, 0.2), [0, 0, 0]);
    MAT.espejo = mat(mz(papel, agua, 0.18), mz(papel, agua, 0.3), papel, [0, 0, 0]);
    MAT.oscuro = mat(mz(papel, tinta, 0.42), mz(papel, tinta, 0.58), papel, [7, 1, 0.5]);
    MAT.sensor = mat(mz(papel, tinta, 0.3), mz(papel, tinta, 0.44), papel, [7, 1, 0.5]);
  }

  function arrancar() {
    if (listo) return true;
    try {
      motor = new C.Motor(lienzo);
      construir();
      const cache = new Map();
      for (const p of piezas) {
        let h = cache.get(p.malla);
        if (!h) { h = motor.pieza(p.malla, (p.corte ? [[2, 0, 3]] : []).concat(p.cx ? [[0, p.px, 5]] : []), !!p.dinamica); cache.set(p.malla, h); }
        p.h = h; p.malla = null;
      }
      hS = motor.lineas(40); hV = motor.lineas(80); hP = motor.lineas(40); hE = motor.lineas(8);
      // líneas de cota: largo, ancho y alto, con sus líneas de referencia y la rayita de cada extremo
      hC = motor.lineas(24);
      {
        const L = (A, B) => { hC.datos.set([A[0], A[1], A[2], B[0], B[1], B[2], 0, 0, 0, 0, 0, 0, 2], hC.nL * 13); hC.nL++; };
        const cota = (A, B, r, refs) => { L(A, B); for (const P of [A, B]) L([P[0] - r[0], P[1] - r[1], P[2] - r[2]], [P[0] + r[0], P[1] + r[1], P[2] + r[2]]); for (const [P, Q] of refs) L(P, Q); };
        cota([535, -205, 300], [858, -205, 300], [5, 0, 5], [[[535, -205, -214], [535, -205, 312]]]);
        cota([926, 165, -365], [926, 165, 238], [5, 0, 5], [[[868, 165, -365], [938, 165, -365]], [[868, 165, 238], [938, 165, 238]]]);
        cota([858, -205, 278], [858, 258, 278], [0, 5, 5], [[[858, -205, 240], [858, -205, 312]], [[790, 258, 54], [790, 258, 278]], [[790, 258, 278], [870, 258, 278]]]);
        motor.subirLineas(hC);
      }
      leerColores();
      new MutationObserver(leerColores).observe(html, { attributes: true, attributeFilter: ["data-luz"] });
      crearRotulos();
      listo = true;
    } catch (err) {
      console.error("camara3d:", err);
      motor = null;
    }
    return listo;
  }

  /* ---------- rótulos ---------- */
  const el = (tag, at, padre) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); padre.appendChild(e); return e; };
  function crearRotulos() {
    for (const r of ROTULOS) {
      r.g = el("g", { class: "rot3d" + (r.n ? " rot3d--globo" : "") }, capa);
      r.linea = el("line", { class: "rot3d__guia" }, r.g);
      r.punto = el("circle", { class: "rot3d__punto", r: 2.4 }, r.g);
      r.caja = el("g", {}, r.g);
      if (r.n) {
        el("circle", { class: "rot3d__aro", r: 13 }, r.caja);
        el("text", { class: "rot3d__num", y: 4.8, "text-anchor": "middle" }, r.caja).textContent = r.n;
        r.texto = el("text", { class: "rot3d__texto", x: 21, y: 4 }, r.caja); r.texto.textContent = r.t;
      } else {
        r.texto = el("text", { class: "rot3d__texto rot3d__texto--menor" }, r.caja);
        r.texto.textContent = r.t;
      }
      r.vis = -1;
    }
    etq = el("text", { class: "rot3d__texto rot3d__sobre" }, capa); etq.style.display = "none";
    for (const c of COTAS) { c.e = el("text", { class: "rot3d__texto rot3d__texto--menor rot3d__cota", "text-anchor": "middle" }, capa); c.e.textContent = c.t; c.e.style.display = "none"; }
    // triedro: hacia dónde miran los tres ejes de la maqueta
    triedro = el("g", { class: "rot3d__triedro" }, capa);
    triedro.ejes = ["X", "Y", "Z"].map((n) => { const l = el("line", { class: "rot3d__guia", x1: 0, y1: 0 }, triedro), t = el("text", { class: "rot3d__texto rot3d__texto--menor", "text-anchor": "middle" }, triedro); t.textContent = n; return [l, t]; });
    el("circle", { class: "rot3d__punto", r: 1.8 }, triedro);
  }

  /* ---------- un fotograma ---------- */
  let W = 1, H = 1, dpr = 1, t0 = performance.now(), intro = 0, tPrev = 0;
  let girY = 0, girP = 0, arrastrando = false, lamAnt = -1, apAnt = -1;
  const E = {};
  // lo que tapa la esquina baja de la ventana (cajetín y botones): los rótulos no se meten debajo
  let tapas = [], cuentaT = 0;
  const medirTapas = () => {
    const v = ventana.getBoundingClientRect();
    tapas = [...ventana.closest(".plano__escena, .plano")?.querySelectorAll(".plano__cajetin, .plano__modo") || []]
      .map((e) => e.getBoundingClientRect()).filter((r) => r.width)
      .map((r) => [r.left - v.left - 6, r.top - v.top - 6, r.right - v.left + 6, r.bottom - v.top + 6]);
  };
  function medir() {
    const r = ventana.getBoundingClientRect();
    W = Math.max(1, r.width); H = Math.max(1, r.height); dpr = Math.min(2, window.devicePixelRatio || 1);
    lienzo.width = Math.round(W * dpr); lienzo.height = Math.round(H * dpr);
    capa.setAttribute("viewBox", `0 0 ${W} ${H}`);
  }
  // un tramo de rayo, con la distancia recorrida para que el trazo corra en el sentido de la luz
  function tramo(h, A, B, l0) {
    const d = h.datos, i = h.nL * 13, l1 = l0 + Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
    d[i] = A[0]; d[i + 1] = A[1]; d[i + 2] = A[2]; d[i + 3] = B[0]; d[i + 4] = B[1]; d[i + 5] = B[2];
    d[i + 6] = l0; d[i + 7] = l1; d[i + 8] = 0; d[i + 9] = 0; d[i + 10] = 0; d[i + 11] = 0; d[i + 12] = 4;
    h.nL++;
    return l1;
  }
  // un rayo por sus puntos; si el diafragma no lo deja pasar, se queda en las laminillas
  function rayo(h, pts, a, xd, fase, xTope) {
    let l = fase;
    for (let i = 1; i < pts.length; i++) {
      const A = pts[i - 1]; let B = pts[i], fin = false;
      if ((A[0] - xd) * (B[0] - xd) < 0) {
        const s = (xd - A[0]) / (B[0] - A[0]), q = [xd, A[1] + (B[1] - A[1]) * s, A[2] + (B[2] - A[2]) * s];
        if (Math.hypot(q[1], q[2]) > a * KL) { B = q; fin = true; }
      }
      if (!fin && xTope && (A[0] - xTope) * (B[0] - xTope) < 0) { const s = (xTope - A[0]) / (B[0] - A[0]); B = [xTope, A[1] + (B[1] - A[1]) * s, A[2] + (B[2] - A[2]) * s]; fin = true; }
      l = tramo(h, A, B, l);
      if (fin) break;
    }
  }
  const PUNTOS = [[[127, 290], [155.5, 428]], [[154, 300], [154, 420]], [[146.2, EJE - 38], [146.2, EJE + 38]]];
  const TECHO = (x) => 196 + 0.4142 * (x - 672);
  const CARA = (x1, y1) => { const s = (x1 - 621 - 0.4142 * (y1 - 247)) / 1.4142; return [x1 - s, y1 + s]; };
  const CRUCE = [672, EJE];
  const enEspejo = (A, B) => { const t = (CRUCE[0] + CRUCE[1] - A[0] - A[1]) / ((B[0] - A[0]) + (B[1] - A[1])); return [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]; };
  const reflejar = (p) => [CRUCE[0] - (p[1] - CRUCE[1]), CRUCE[1] - (p[0] - CRUCE[0])];
  const p3 = (p, z = 0.8) => [p[0], Y(p[1]), z];

  function rayos(a) {
    const xd = 386 + D.dia[0] * E.eMov;
    hS.nL = hV.nL = hP.nL = 0;
    // los rayos salen de lo que se fotografía: los puntos cambian con el sujeto
    const peso = E.s0 + E.s1 + E.s2, Pt = [0, 1].map((i) => [0, 1].map((c) => (peso ? (PUNTOS[0][i][c] * E.s0 + PUNTOS[1][i][c] * E.s1 + PUNTOS[2][i][c] * E.s2) / peso : PUNTOS[0][i][c])));
    if (E.rS > 0.01) {
      const tope = E.abierto > 0.5 ? 0 : 731;
      let k = 0;
      for (let i = 0; i < 2; i++) {
        const I = [753, Y(EJE + (i ? -22 : 22)), 0.8], O = p3(Pt[i]);
        const aro = i ? [[0, 72], [0, 0], [0, -72]] : [[0, 72], [72, 0], [0, 0], [0, -72]];
        for (const [z, y] of aro) rayo(hS, [O, [216, y * KL, z * KL || 0.8], I], a, xd, k++ * 11, tope);
      }
    }
    if (E.rV > 0.01) {
      const IV = [[753, EJE + 8], [753, EJE - 8]], F = [EJE - 72 * KL, EJE, EJE + 72 * KL];
      let k = 0;
      for (let i = 0; i < 2; i++) F.forEach((fy, j) => {
        const A = [216, fy], S = reflejar(IV[i]), xs = S[0] + (j - 1) * 2, R1 = [xs, TECHO(xs)], R2 = CARA(R1[0], R1[1]);
        rayo(hV, [Pt[i], A, enEspejo(A, IV[i]), S, R1, R2, [816, R2[1]], [912, 247 + (R2[1] - 247) * 0.35]].map((q) => p3(q)), a, xd, k++ * 9);
      });
      rayo(hV, [p3(CRUCE), p3([697.6, EJE]), p3([697.6, 452])], 1e9, xd, 0);
    }
    if (E.rP > 0.01) {
      let k = 0;
      const I = [753, 0, 0.8];
      for (const [r, n] of [[76, 8], [32, 6], [0, 1]]) for (let j = 0; j < n; j++) {
        const an = (j / n) * TAU + (r > 50 ? 0.39 : 0), y = r * KL * Math.cos(an), z = r * KL * Math.sin(an);
        rayo(hP, [[120, y, z], [216, y, z], I], a, xd, k++ * 7);
      }
    }
    motor.subirLineas(hS); motor.subirLineas(hV); motor.subirLineas(hP);
  }

  const ID = M4.id();
  function cuadro(ahora) {
    pedido = 0;
    if (!activo()) return;
    const base = window.__plano;
    if (!base) { pedir(); return; }
    const t = (ahora - t0) / 1000, dt = Math.min(0.1, t - tPrev); tPrev = t;
    const s = base.s, pesos = base.pesos, mov = reducir ? 0 : 1;
    // mientras el plano siga cambiando de lámina, hay que seguir pintando aunque no haya bucles
    { const firma = pesos.map((x) => x.toFixed(3)).join(); if (firma !== firmaAnt) { firmaAnt = firma; pedir(); } }
    if (intro < 1) intro = Math.min(1, intro + dt / (reducir ? 0.01 : 1.5));
    Object.assign(E, s);
    E.corte = suave(limitar(1 - pesos[0]));
    E.eMov = Math.max(s.e, (1 - suave(intro)) * 0.16);
    E.dial = pesos.reduce((x, p, i) => x + p * i, 0) * 0.7;
    // figura del diafragma: el iris respira para que se vea cómo cierra
    const w2 = suave(limitar((s.a2 - 0.5) * 2)) * mov;
    E.apV = mezclar(s.ap, 0.1 + 0.9 * (0.5 + 0.5 * Math.sin(t * 0.8)), w2);
    // figura del obturador: un disparo a cámara lenta, en bucle
    const w5 = suave(limitar((s.a5 - 0.5) * 2)) * mov, tc = t % 4.4;
    const pa = (x0, x1) => suave(limitar((tc - x0) / (x1 - x0)));
    const cA = pa(1.0, 1.45) - pa(2.7, 3.5), cB = pa(1.3, 1.75) - pa(2.9, 3.7);
    E.cortA = mezclar(s.obt, cA, w5); E.cortB = mezclar(0, cB, w5);
    E.abierto = mezclar(s.obt, cA * (1 - cB) > 0.6 ? 1 : 0, w5);
    E.giro = w5 * (pa(2.7, 3.7) * TAU * 1.5);
    const a = RADIO_AP(E.apV);
    if (Math.abs(a - apAnt) > 0.04) { apAnt = a; motor.rehacer(R.laminillas.h, ancha(laminillas(a, E.apV * 0.5 - Math.PI / 2))); }

    // cámara: mezcla de los encuadres de las láminas, más lo que se haya girado a mano
    const V = ancho.matches ? VISTAS : VISTAS_M;
    let yaw = 0, pitch = 0, vw = 0, vh = 0; const obj = [0, 0, 0];
    pesos.forEach((p, i) => { const v = V[i]; yaw += p * v.yaw; pitch += p * v.pitch; vw += p * v.w; vh += p * v.h; obj[0] += p * v.obj[0]; obj[1] += p * v.obj[1]; obj[2] += p * v.obj[2]; });
    if (base.n !== lamAnt) { lamAnt = base.n; }
    if (!arrastrando && (Math.abs(base.t - Math.round(base.t)) > 0.3 || reducir)) { girY *= Math.exp(-dt * 3); girP *= Math.exp(-dt * 3); }
    yaw += girY + mov * 5 * Math.sin(t * 0.32) * (arrastrando ? 0 : 1); pitch += girP + mov * 1.2 * Math.sin(t * 0.23);
    pitch = Math.max(-25, Math.min(70, pitch));
    const asp = W / H, dist = Math.max(vh, vw / asp) / (2 * Math.tan(FOV / 2)) * (1 + (1 - suave(intro)) * 0.12);
    const cy = Math.cos(yaw * RAD), sy = Math.sin(yaw * RAD), cp = Math.cos(pitch * RAD), sp = Math.sin(pitch * RAD);
    const ojo = [obj[0] + dist * sy * cp, obj[1] + dist * sp, obj[2] + dist * cy * cp];
    const cerca = Math.max(dist * 0.25, dist - 1700), lejos = dist + 1900;
    const vp = M4.mul(M4.persp(FOV, asp, cerca, lejos), M4.mirar(ojo, obj, [0, 1, 0]));
    // luz: de arriba y de la izquierda de quien mira
    let lx = -cy * 0.55 + sy * cp * 0.4, ly = 0.72 + sp * 0.4, lz = sy * 0.55 + cy * cp * 0.4; const ll = Math.hypot(lx, ly, lz);

    // qué se pinta: cada pieza con su sitio, su corte y su color
    const lista = [];
    const eCorte = E.corte, medio = 260 * suave(eCorte);
    for (const p of piezas) {
      const alfa = (p.alfa ? p.alfa(E) : 1) * (intro >= 1 ? 1 : suave(intro));
      if (alfa <= 0.02) { p.m = null; continue; }
      // en el despiece las piezas se mecen un poco a lo largo de su eje; las que salen juntas, a la vez
      const k = suave(limitar((E.eMov - p.t0) / (1 - p.t0))) * (1 + mov * 0.022 * suave(limitar(E.e * 2 - 1)) * Math.sin(t * 0.85 + p.d[0] * 0.011 + p.d[1] * 0.017 + p.d[2] * 0.013));
      let m = k > 0 ? M4.tras(p.d[0] * k, p.d[1] * k, p.d[2] * k) : ID;
      if (p.anim) m = M4.mul(m, p.anim(E, t));
      p.m = m;
      const act = p.rojo || (p.n && E["a" + p.n] > 0.5), mt = MAT[p.mat];
      const d0 = { h: p.h, pz: p, m, alfa, color: act ? mt.cA : mt.c, sombra: act ? mt.sA : mt.s, linea: act ? COL.ruta : COL.tinta, tinta: act ? COL.ruta : COL.tinta, ray: [mt.ray[0], mt.ray[1] * p.ray, mt.ray[2]], huecos: p.huecos, cx: p.cx || 0, px: p.px || 0, tapaX: !!p.cx && E.e > 0.004 };
      const tapa = act ? mt.tA : mt.t;
      if (p.lado) {
        if (eCorte < 0.999) lista.push(Object.assign(d0, { m: eCorte > 0 ? M4.mul(m, M4.tras(0, 0, medio)) : m, alfa: alfa * (1 - eCorte) }));
        continue;
      }
      const c = p.corte ? eCorte * (p.vid ? 1 - suave(limitar(E.e * 1.7)) : 1) : 0;
      if (c <= 0.001) { lista.push(Object.assign(d0, { tapa: d0.tapaX ? tapa : null })); continue; }
      if (c < 0.999) lista.push(Object.assign({}, d0, { m: M4.mul(m, M4.tras(0, 0, 260 * suave(c))), cz: -1, alfa: alfa * (1 - c), tapa }));
      lista.push(Object.assign(d0, { cz: 1, tapa }));
    }
    const montada = 1 - limitar(E.e * 3);
    rayos(a);
    const haz = (h, al) => { if (al > 0.02 && h.nL) lista.push({ h, m: ID, alfa: al, linea: COL.ruta, grueso: 1.1 }); };
    haz(hS, E.rS * montada); haz(hV, E.rV * montada * (1 - limitar(E.esp * 2))); haz(hP, E.rP * montada);
    // ejes del despiece, de raya y punto: por dónde sale cada grupo de piezas
    hE.nL = 0;
    if (E.e > 0.02) {
      const k = E.eMov, eje = (A, B) => { hE.datos.set([A[0], A[1], A[2], B[0], B[1], B[2], 0, Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]), 0, 0, 0, 0, 6], hE.nL * 13); hE.nL++; };
      eje([96 + D.parasol[0] * k - 44, 0, 0], [892 + D.lcd[0] * k + 44, 0, 0]);
      eje([676, 120, 0], [676, 250 + D.zapata[1] * k + 34, 0]);
      eje([634, -120, -308], [634, -205 + D.bateria[1] * k - 50, -308]);
      motor.subirLineas(hE);
      lista.push({ h: hE, m: ID, alfa: limitar(E.e * 3), linea: COL.tinta, grueso: 1 });
    }
    // cotas: solo con la cámara entera y montada
    const aCota = (1 - E.corte) * (1 - limitar(E.e * 4)) * suave(intro) * (1 - limitar((Math.abs(girY) + Math.abs(girP) - 6) / 24));   // al girar la maqueta se retiran
    if (aCota > 0.02) lista.push({ h: hC, m: ID, alfa: aCota, linea: COL.tinta, grueso: 1.15 });
    for (const c of COTAS) {
      if (aCota <= 0.02) { if (c.vis !== 0) { c.e.style.display = "none"; c.vis = 0; } continue; }
      const q = M4.punto(vp, c.p);
      if (c.vis === 0 || c.vis === undefined) c.e.style.display = "";
      c.vis = 1; c.e.style.opacity = aCota.toFixed(3);
      c.e.setAttribute("x", ((q[0] / q[3] * 0.5 + 0.5) * W).toFixed(1)); c.e.setAttribute("y", ((0.5 - q[1] / q[3] * 0.5) * H + 3.6).toFixed(1));
    }
    if (triedro) {
      const ve = ancho.matches;
      if (triedro.ve !== ve) { triedro.ve = ve; triedro.style.display = ve ? "" : "none"; }
      if (ve) {
        triedro.setAttribute("transform", `translate(${(W - 52).toFixed(1)} 62)`);
        [[cy, sy * sp], [0, -cp], [-sy, cy * sp]].forEach(([x, y], i) => { const [l, tx] = triedro.ejes[i]; l.setAttribute("x2", (x * 20).toFixed(1)); l.setAttribute("y2", (y * 20).toFixed(1)); tx.setAttribute("x", (x * 29).toFixed(1)); tx.setAttribute("y", (y * 29 + 3.6).toFixed(1)); });
      }
    }
    // la pieza bajo el ratón se pinta de rojo, con todas las que se llaman igual
    const LUZ = [lx / ll, ly / ll, lz / ll];
    if (raton && !arrastrando) { const i = motor.elegir({ vp, ojo, luz: LUZ, lista }, (raton[0] / W) * 2 - 1, 1 - (raton[1] / H) * 2), d = i >= 0 ? lista[i] : null; sobre = d && d.pz ? nombreDe(d.pz) : null; }
    else sobre = null;
    if (sobre) for (const d of lista) if (d.pz && d.pz.nom === sobre) { const mt = MAT[d.pz.mat]; d.color = mt.cA; d.sombra = mt.sA; d.linea = d.tinta = COL.ruta; if (d.tapa) d.tapa = mt.tA; }
    if (etq) {
      if (!sobre) { if (etq.style.display !== "none") etq.style.display = "none"; }
      else {
        if (etq.textContent !== sobre.toUpperCase()) etq.textContent = sobre.toUpperCase();
        const der = raton[0] > W - 190;
        etq.setAttribute("x", (raton[0] + (der ? -14 : 16)).toFixed(1)); etq.setAttribute("y", Math.max(16, raton[1] - 12).toFixed(1)); etq.setAttribute("text-anchor", der ? "end" : "start");
        etq.style.display = "";
      }
    }

    const kG = Math.min(1.3, Math.max(1, W / 700));
    motor.pintar({ vp, ojo, luz: LUZ, tinta: COL.tinta, t: t * 46 * mov, grosor: 1.7 * dpr * kG, sesgo: 2.4e-4, lista });

    // rótulos: en las figuras salen hacia donde se les dijo; en el despiece, en abanico desde el centro. Después se apartan unos de otros
    const estrecho = !ancho.matches, esc = estrecho ? 0.62 : 1, vivos = [];
    const abanico = limitar(E.glo * 2 - 1);
    let xc = 0, yc = 0;
    for (const r of ROTULOS) {
      const p = R[r.pieza];
      let vis = r.n ? Math.max(E.glo, E["a" + r.n]) : r.v(E);
      if (estrecho && !r.n) vis = 0;
      if (!p || !p.m) vis = 0;
      vis *= intro;
      if (vis <= 0.01) { if (r.vis !== 0) { r.g.style.display = "none"; r.vis = 0; } continue; }
      if (r.vis === 0 || r.vis === -1) r.g.style.display = "";
      r.vis = vis; r.g.style.opacity = vis.toFixed(3);
      const q = M4.punto(vp, M4.punto(p.m, r.p));
      r.x = (q[0] / q[3] * 0.5 + 0.5) * W; r.y = (0.5 - q[1] / q[3] * 0.5) * H;
      xc += r.x; yc += r.y; vivos.push(r);
    }
    xc /= vivos.length || 1; yc /= vivos.length || 1;
    for (const r of vivos) {
      const x = r.x, y = r.y;
      let ox = r.o[0] * esc, oy = r.o[1] * esc;
      // desde el centro de los rótulos hacia fuera; los de en medio, con la línea más larga, para salir del barullo
      if (abanico > 0) { const dx = x - xc, dy = (y - yc) * 1.25, dl = Math.hypot(dx, dy) || 1, lr = ((r.n ? 64 : 50) + 70 * (1 - limitar(dl / (W * 0.3)))) * esc; ox = mezclar(ox, dx / dl * lr, abanico); oy = mezclar(oy, dy / dl * lr, abanico); }
      if (r.id === "f") { const nf = 2.8 * 64 / a, txt = "f/" + (nf < 10 ? nf.toFixed(1).replace(".", ",") : String(Math.round(nf))); if (r.texto.textContent !== txt) { r.texto.textContent = txt; r.w = 0; } }
      if (!r.w) r.w = r.texto.getComputedTextLength() || r.t.length * 6.6;
      if (r.n) r.b = [-14, -14, 24 + r.w, 14];
      else {
        const lado = r.ancla === "end" && abanico < 0.5 ? -1 : ox < -22 * esc ? -1 : ox > 22 * esc ? 1 : 0, ty = oy < -10 * esc ? -6 : oy > 10 * esc ? 13 : 3.6, clave = lado + "|" + ty;
        if (r.clave !== clave) { r.clave = clave; r.texto.setAttribute("text-anchor", lado < 0 ? "end" : lado > 0 ? "start" : "middle"); r.texto.setAttribute("x", lado * 6); r.texto.setAttribute("y", ty); }
        r.b = [lado < 0 ? -8 - r.w : lado > 0 ? 2 : -r.w / 2 - 2, ty - 10, lado < 0 ? -2 : lado > 0 ? 8 + r.w : r.w / 2 + 2, ty + 3];
      }
      r.cx = x + ox; r.cy = y + oy;
    }
    for (let it = 0; it < 12; it++) {
      let movido = false;
      for (let i = 0; i < vivos.length; i++) for (let j = i + 1; j < vivos.length; j++) {
        const A = vivos[i], B = vivos[j];
        const sx = Math.min(A.cx + A.b[2], B.cx + B.b[2]) - Math.max(A.cx + A.b[0], B.cx + B.b[0]);
        const sy = Math.min(A.cy + A.b[3], B.cy + B.b[3]) - Math.max(A.cy + A.b[1], B.cy + B.b[1]);
        if (sx <= -5 || sy <= -3) continue;
        const sube = A.cy + (A.b[1] + A.b[3]) / 2 <= B.cy + (B.b[1] + B.b[3]) / 2 ? -1 : 1, e = (sy + 3) / 2;
        A.cy += sube * e; B.cy -= sube * e; movido = true;
      }
      if (!movido) break;
    }
    if (cuentaT++ % 30 === 0) medirTapas();
    for (const r of vivos) {
      r.cx = Math.max(6 - r.b[0], Math.min(W - 6 - r.b[2], r.cx)); r.cy = Math.max(8 - r.b[1], Math.min(H - 8 - r.b[3], r.cy));
      for (const t of tapas) if (r.cx + r.b[2] > t[0] && r.cx + r.b[0] < t[2] && r.cy + r.b[3] > t[1] && r.cy + r.b[1] < t[3]) r.cy = t[1] - r.b[3];
      const ox = r.cx - r.x, oy = r.cy - r.y, L = Math.hypot(ox, oy) || 1, rr = r.n ? (estrecho ? 10 : 13) : 0;
      r.linea.setAttribute("x1", r.x.toFixed(1)); r.linea.setAttribute("y1", r.y.toFixed(1));
      r.linea.setAttribute("x2", (r.cx - ox / L * rr).toFixed(1)); r.linea.setAttribute("y2", (r.cy - oy / L * rr).toFixed(1));
      r.punto.setAttribute("cx", r.x.toFixed(1)); r.punto.setAttribute("cy", r.y.toFixed(1));
      r.caja.setAttribute("transform", `translate(${r.cx.toFixed(1)} ${r.cy.toFixed(1)})`);
      r.g.classList.toggle("rot3d--activo", !!r.n && E["a" + r.n] > 0.5);
    }
    if (mov || intro < 1 || arrastrando || Math.abs(girY) > 0.05 || Math.abs(girP) > 0.05) pedir();
  }

  /* ---------- modo: plano o maqueta ---------- */
  let pedido = 0, visible = true;
  const activo = () => listo && html.classList.contains("plano-3d") && visible && !document.hidden;
  function pedir() { if (!pedido && activo()) pedido = requestAnimationFrame(cuadro); }
  const cajetinB = plano.querySelector(".plano__cajetin b");
  const textoPlano = cajetinB ? cajetinB.textContent : "";
  const modo = document.createElement("div");
  modo.className = "plano__modo";
  modo.setAttribute("role", "group");
  modo.setAttribute("aria-label", "Cómo ver la cámara");
  modo.innerHTML = '<button type="button" data-modo="2d">Plano</button><button type="button" data-modo="3d">3D</button><span class="plano__modo-pista">Arrastra para girarla</span>';
  function poner(m, guardar) {
    let tres = m === "3d";
    if (tres && !arrancar()) tres = false;
    html.classList.toggle("plano-3d", tres);
    for (const b of modo.querySelectorAll("button")) b.setAttribute("aria-pressed", String((b.dataset.modo === "3d") === tres));
    if (cajetinB) cajetinB.textContent = tres ? "Réflex DX · maqueta" : textoPlano;
    if (guardar) try { localStorage.setItem("plano-modo", tres ? "3d" : "2d"); } catch (e) { /* sin almacenamiento */ }
    if (tres) { medir(); intro = 0; tPrev = (performance.now() - t0) / 1000; pedir(); }
    dispatchEvent(new Event("scroll"));
  }
  modo.addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (b) poner(b.dataset.modo, true); });
  ventana.appendChild(lienzo);
  ventana.appendChild(capa);
  escena.appendChild(modo);

  // girar arrastrando; en táctil, solo en horizontal para no robar el desplazamiento
  let px = 0, py = 0;
  lienzo.addEventListener("pointerleave", (ev) => { if (raton && ev.pointerType === "mouse") { raton = null; pedir(); } });
  let x0 = 0, y0 = 0;
  lienzo.addEventListener("pointerdown", (ev) => { x0 = ev.clientX; y0 = ev.clientY; clearTimeout(toque); arrastrando = true; raton = null; px = ev.clientX; py = ev.clientY; try { lienzo.setPointerCapture(ev.pointerId); } catch (e) { /* un puntero que ya no existe: se gira igual */ } html.classList.add("plano-girada"); pedir(); });
  lienzo.addEventListener("pointermove", (ev) => {
    if (!arrastrando) {
      if (ev.pointerType === "mouse") { const r = lienzo.getBoundingClientRect(); raton = [ev.clientX - r.left, ev.clientY - r.top]; pedir(); }
      return;
    }
    girY -= (ev.clientX - px) * 0.32; if (ev.pointerType === "mouse") girP += (ev.clientY - py) * 0.22;
    girY = Math.max(-200, Math.min(200, girY)); girP = Math.max(-40, Math.min(55, girP));
    px = ev.clientX; py = ev.clientY; pedir();
  });
  const soltar = () => { arrastrando = false; };
  lienzo.addEventListener("pointerup", (ev) => {
    soltar();
    // con el dedo no hay ratón que pasar por encima: un toque sin arrastrar nombra la pieza un momento
    if (ev.pointerType !== "mouse" && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 8) {
      const r = lienzo.getBoundingClientRect(); raton = [ev.clientX - r.left, ev.clientY - r.top]; pedir();
      toque = setTimeout(() => { raton = null; pedir(); }, 2400);
    }
  });
  lienzo.addEventListener("pointercancel", soltar);

  addEventListener("scroll", pedir, { passive: true });
  addEventListener("resize", () => { medir(); pedir(); });
  document.addEventListener("visibilitychange", pedir);
  if (window.ResizeObserver) new ResizeObserver(() => { medir(); pedir(); }).observe(ventana);
  if (window.IntersectionObserver) new IntersectionObserver((es) => { visible = es[0].isIntersecting; pedir(); }).observe(escena);

  // por defecto la maqueta, si el navegador puede; ?vista=2d o el botón la cambian
  const pide = /[?&]vista=(2d|3d)/.exec(location.search);
  let inicial = "3d";
  try { inicial = localStorage.getItem("plano-modo") || "3d"; } catch (e) { /* sin almacenamiento */ }
  poner(pide ? pide[1] : inicial, false);
  if (!motor && !listo) modo.hidden = !document.createElement("canvas").getContext("webgl2");
})();
