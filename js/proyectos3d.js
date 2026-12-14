/*
 * Proyectos: un banco de maquetas.
 *
 * Cada proyecto es una maqueta de trazo técnico encima de su colina (las colinas con pin de la portada),
 * con las capturas de verdad en sus pantallas. Al bajar, la cámara vuela de una a otra y, al llegar, la
 * maqueta se despieza: cada capa lleva el nombre de aquello con lo que está hecha. Usa el motor de
 * js/c3d-motor.js. Se gira arrastrando; al pasar por encima, cada pieza dice su nombre; las pantallas abren
 * su captura en el visor.
 */
(() => {
  "use strict";
  const C = window.C3D, raiz = document.querySelector(".taller");
  const escena = raiz && raiz.querySelector(".plano__escena"), ventana = raiz && raiz.querySelector(".plano__ventana");
  const html = document.documentElement;
  if (!ventana) return;
  const sin3d = () => { html.classList.add("sin-3d"); };
  if (!C) { sin3d(); return; }
  const { M4, Malla, girar, extruir, anillo, redondear, rect, circulo, meter } = C;
  const TAU = Math.PI * 2, RAD = Math.PI / 180;
  const reducir = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ancho = matchMedia("(min-width: 900px)");
  const suave = (t) => t * t * (3 - 2 * t), limitar = (t) => Math.min(1, Math.max(0, t)), mezclar = (a, b, t) => a + (b - a) * t;
  const ID = M4.id();

  /* ---------- piezas de construcción (y hacia arriba; las maquetas miran hacia +z) ---------- */
  const disco = (x0, x1, r, seg = 24) => girar([[x0, 0], [x1, 0], [x1, r], [x0, r]], seg);
  const caja = (x0, x1, y0, y1, z0, z1) => extruir(rect(x0, y0, x1, y1), z0, z1);
  const losa = (x0, y0, x1, y1, r, z0, z1) => extruir(redondear(rect(x0, y0, x1, y1), r), z0, z1);
  const planta = (poli, y0, y1) => extruir(poli, y0, y1).mapa((x, z, y) => [x, y, z]);
  const cilY = (cx, cz, y0, y1, r, seg = 24) => disco(y0, y1, r, seg).mapa((h, a, b) => [cx + a, h, cz + b]);
  const cilZ = (cx, cy, z0, z1, r, seg = 24) => disco(z0, z1, r, seg).mapa((h, a, b) => [cx + a, cy + b, h]);
  // una barra redonda de A a B
  const palo = (A, B, r, seg = 12) => {
    const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L = Math.hypot(d[0], d[1], d[2]), x = d.map((v) => v / L);
    const up = Math.abs(x[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let z = [x[1] * up[2] - x[2] * up[1], x[2] * up[0] - x[0] * up[2], x[0] * up[1] - x[1] * up[0]]; const lz = Math.hypot(z[0], z[1], z[2]); z = z.map((v) => v / lz);
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    return disco(0, L, r, seg).aplicar(new Float32Array([x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, A[0], A[1], A[2], 1]));
  };
  // adornos: contornos en un plano z, en un plano y
  const marcoZ = (m, z, x0, y0, x1, y1, tipo = 2) => m.ruta([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], true, tipo);
  const aroZ = (m, z, cx, cy, r, n = 24, tipo = 2) => m.ruta(circulo(cx, cy, r, n).map(([x, y]) => [x, y, z]), true, tipo);
  const aroY = (m, y, cx, cz, r, n = 24, tipo = 2) => m.ruta(circulo(cx, cz, r, n).map(([x, z]) => [x, y, z]), true, tipo);
  const rejilla = (m, z, x0, y0, x1, y1, nx, ny) => { for (let i = 1; i < nx; i++) { const x = mezclar(x0, x1, i / nx); m.linea([x, y0, z], [x, y1, z]); } for (let j = 1; j < ny; j++) { const y = mezclar(y0, y1, j / ny); m.linea([x0, y, z], [x1, y, z]); } return m; };
  const mm = (...ms) => ms.reduce((a, b) => M4.mul(a, b));

  /* ---------- dónde está cada maqueta: en zigzag, como el sendero de la portada ---------- */
  const SITIOS = [null, [0, 0, 800], [900, 0, -800], [1800, 0, 800], [2700, 0, -800], [3600, 0, 800], [4500, 0, -800]];
  const BASE = SITIOS.map((s) => s && M4.tras(s[0], s[1], s[2]));
  const NOMBRES = ["", "Glassbar", "PocketCode", "Luces y sombras", "NanamiTV", "AGP", "Las primeras webs"];
  const ANOS = ["2023–2026", "2026", "2025–2026", "2026", "2026", "2025", "2023"];
  const ALTO = [0, 560, 560, 600, 460, 470, 500];      // hasta dónde llega cada maqueta: ahí va su globo

  /* ---------- capturas ---------- */
  const IMG = "../images/proyectos/";
  const TEX = {
    escritorio: IMG + "glassbar-escritorio.webp", barra: IMG + "glassbar-barra.webp", isla: IMG + "glassbar-isla.webp", centro: IMG + "glassbar-centro-control.webp",
    editor: IMG + "pocketcode-editor.webp", chat: IMG + "pocketcode-chat.webp", terminal: IMG + "pocketcode-terminal.webp",
    antes: IMG + "luces-antes.webp", despues: IMG + "luces-despues.webp", mockup: IMG + "agp-mockup.webp",
    et: IMG + "proy-et.webp", playas: IMG + "proy-playas.webp", turismo: IMG + "proy-turist.webp", shifts: IMG + "proy-shifts.webp",
    tele: null, video: null,
  };
  // una cara con imagen, de (x0, y0) a (x1, y1) en el plano z; rec recorta la imagen (0-1); la trama, una celda cada 8 unidades
  const cara = (t, x0, y0, x1, y1, z, rec) => ({ t, o: [x0, y0, z], u: [x1 - x0, 0, 0], v: [0, y1 - y0, 0], rec: rec || [0, 0, 1, 1], rej: [(x1 - x0) / 8, (y1 - y0) / 8] });
  // recorte centrado de una imagen de aspecto a para llenar un hueco de aspecto b
  const llenar = (a, b) => (a > b ? [(1 - b / a) / 2, 0, 1 - (1 - b / a) / 2, 1] : [0, (1 - a / b) / 2, 1, 1 - (1 - a / b) / 2]);

  /* ---------- las maquetas, pieza a pieza ---------- */
  const piezas = [], R = {};
  // k: de qué proyecto es · d: hacia dónde sale en el despiece (en las coordenadas de su marco) · t0: cuándo arranca
  // marco: dónde está la pieza dentro de la maqueta · giro: [eje, grados, pivote] al despiezarse · pose(s, t): su sitio, a mano
  // tex: capturas · visor: el enlace que abre al pulsarla · alfa(e): si solo existe despiezada
  const P = (k, nombre, nom, malla, o = {}) => { const p = Object.assign({ k, nombre, nom, malla, mat: "papel", d: [0, 0, 0], t0: 0 }, o); piezas.push(p); R[nombre] = p; return p; };
  const aparece = (e) => limitar(e * 3.2 - 0.15);

  // 1 · Glassbar: un monitor de 27", con la barra, la isla y el centro de control despegándose de la pantalla
  {
    const k = 1;
    const pie = planta(redondear(rect(-150, -112, 150, 78), 30), 0, 10).mas(caja(-34, 34, 10, 20, -92, -40));
    aroY(pie, 10.3, 0, -20, 46, 32);
    P(k, "g-pie", "Pie", pie, { mat: "metal" });
    const brazo = losa(-30, 18, 30, 276, 8, -86, -60);
    brazo.ruta([[-12, 60, -59.7], [12, 60, -59.7], [12, 180, -59.7], [-12, 180, -59.7]], true);
    P(k, "g-brazo", "Brazo", brazo, { mat: "metal" });
    const carc = losa(-326, 112, 326, 488, 10, -14, 6).mas(losa(-214, 168, 214, 424, 48, -46, -14));
    for (let i = 0; i < 9; i++) carc.linea([-120 + i * 30, 380, -46.3], [-120 + i * 30, 404, -46.3]);
    carc.ruta([[-14, 121, 6.3], [14, 121, 6.3]], false, 2);
    P(k, "g-carcasa", "AppBar · Win32 · Rust", carc, { mat: "metal", d: [0, 0, -150] });
    P(k, "g-pantalla", "Escritorio de Windows 11", caja(-312, 312, 145, 463, 6, 7.5), { mat: "vidrio", d: [0, 0, 36], tex: [cara("escritorio", -310, 147, 310, 461, 7.8)], visor: "glassbar-escritorio" });
    P(k, "g-barra", "Barra · Direct2D", caja(-310, 310, 445.5, 461, 7.8, 9.2), { mat: "oscuro", d: [0, 78, 210], t0: 0.12, alfa: aparece, tex: [cara("barra", -310, 445.5, 310, 461, 9.5)], visor: "glassbar-escritorio" });
    P(k, "g-isla", "Isla dinámica", losa(-76, 358, 76, 428, 8, 7.8, 11), { d: [0, 116, 330], t0: 0.22, alfa: aparece, tex: [cara("isla", -76, 358, 76, 428, 11.3)], visor: "glassbar-isla" });
    P(k, "g-centro", "Centro de control", losa(176, 262, 298, 442, 8, 7.8, 11), { d: [92, 36, 270], t0: 0.16, alfa: aparece, tex: [cara("centro", 176, 262, 298, 442, 11.3)], visor: "glassbar-centro-control" });
  }

  // 2 · PocketCode: un móvil en su soporte; la pantalla se abre en tres y dentro van la placa y los dos chips que lo hacen ir sin conexión
  {
    const k = 2, MF = mm(M4.tras(0, 24, 30), M4.rotX(-12 * RAD), M4.tras(0, 243, 12));
    const borde = redondear(rect(-112.5, -243, 112.5, 243), 34, 4);
    const sop = planta(redondear(rect(-122, -96, 122, 84), 16), 0, 12).mas(planta(redondear(rect(-104, 26, 104, 84), 6), 12, 24));
    sop.mas(palo([0, 12, -64], [0, 150, -40], 8), losa(-50, 120, 50, 170, 8, -36, -12).aplicar(MF));
    P(k, "p-soporte", "Soporte", sop, { mat: "metal" });
    const marco = anillo(borde, meter(borde, 5), -8, 9).mas(caja(112.5, 116, 70, 130, -3, 3), caja(112.5, 116, -10, 40, -3, 3));
    P(k, "p-marco", "Marco", marco, { mat: "metal", marco: MF, d: [-116, 0, -70] });
    const tapa = extruir(borde, -12, -8).mas(losa(-96, 146, -22, 222, 18, -17, -12));
    aroZ(tapa, -17.3, -72, 198, 13); aroZ(tapa, -17.3, -46, 170, 13); aroZ(tapa, -17.3, -46, 198, 5);
    P(k, "p-tapa", "Tapa trasera", tapa, { mat: "metal", marco: MF, d: [-440, 0, -280] });
    P(k, "p-bateria", "Batería", losa(-86, -212, 86, 36, 8, -8, -3), { mat: "oscuro", marco: MF, d: [-336, 0, -210] });
    const placa = caja(-94, 94, 56, 228, -8, -4);
    rejilla(placa, -3.7, -94, 56, 94, 228, 6, 5);
    P(k, "p-placa", "Kotlin · Compose · Hilt", placa, { marco: MF, d: [-232, 0, -150] });
    // los chips, en la franja de la placa que queda a la vista al despiezar
    const chip = (cy) => { const c = caja(-88, -40, cy - 24, cy + 24, -4, 2); marcoZ(c, 2.3, -80, cy - 16, -48, cy + 16); for (let i = 0; i < 4; i++) { c.linea([-88, cy - 15 + i * 10, -1], [-93, cy - 15 + i * 10, -1]); c.linea([-40, cy - 15 + i * 10, -1], [-35, cy - 15 + i * 10, -1]); } return c; };
    P(k, "p-wasm", "Python, Ruby y PHP en WebAssembly", chip(188), { mat: "oscuro", marco: MF, d: [-232, 30, -140], t0: 0.08 });
    P(k, "p-node", "Node.js y C dentro del APK", chip(108), { mat: "oscuro", marco: MF, d: [-232, 30, -140], t0: 0.08 });
    const pv = meter(borde, 1.5);
    P(k, "p-pantalla", "Editor con LSP", extruir(pv, 9, 12), { mat: "vidrio", marco: MF, d: [20, 0, 40], tex: [cara("editor", -103.5, -230.5, 103.5, 230.5, 12.3)], visor: "pocketcode-editor" });
    P(k, "p-chat", "Asistente de IA", losa(-103.5, -230.5, 103.5, 230.5, 22, 2, 4), { marco: MF, d: [255, 0, 105], t0: 0.1, alfa: aparece, tex: [cara("chat", -103.5, -230.5, 103.5, 230.5, 4.3)], visor: "pocketcode-chat" });
    P(k, "p-terminal", "Terminal, SSH y Git", losa(-103.5, -230.5, 103.5, 230.5, 22, 2, 4), { marco: MF, d: [490, 0, 170], t0: 0.16, alfa: aparece, tex: [cara("terminal", -103.5, -230.5, 103.5, 230.5, 4.3)], visor: "pocketcode-terminal" });
  }

  // 3 · Luces y sombras: la ventana del navegador en un caballete; la capa de luz se separa del juego y una lámpara la alumbra
  {
    const k = 3, MV = mm(M4.tras(0, 76, 56), M4.rotX(-11 * RAD));
    const cab = new Malla().mas(palo([-236, 0, 20], [-118, 520, -40], 7), palo([236, 0, 20], [118, 520, -40], 7), palo([0, 0, -270], [0, 500, -46], 7));
    cab.mas(caja(-28, 28, 500, 532, -56, -30), caja(-286, 286, 62, 76, 26, 84), caja(-286, 286, 76, 88, 74, 84), palo([-190, 150, 6], [190, 150, 6], 5));
    P(k, "l-caballete", "Caballete", cab, { mat: "metal" });
    const ven = losa(-280, 0, 280, 352, 12, -10, 0);
    ven.ruta([[-280, 318, 0.3], [280, 318, 0.3]]);
    for (const x of [-258, -244, -230]) aroZ(ven, 0.3, x, 335, 4, 12);
    ven.ruta([[-212, 318, 0.3], [-202, 346, 0.3], [-86, 346, 0.3], [-76, 318, 0.3]]);
    marcoZ(ven, 0.3, -56, 326, 210, 342);
    P(k, "l-ventana", "Extensión del navegador", ven, { mat: "metal", marco: MV, d: [-150, 0, -140] });
    P(k, "l-juego", "Juego original", caja(-270, 270, 8, 312, 0, 2), { marco: MV, tex: [cara("antes", -270, 8, 270, 312, 2.3)], visor: "luces-antes" });
    // la capa de luz no tiene relleno: solo su borde y la imagen, que montada cubre hasta la costura
    const capa = new Malla().ruta([[-270, 8, 4.4], [270, 8, 4.4], [270, 312, 4.4], [-270, 312, 4.4]], true, 1);
    P(k, "l-capa", "Capa WebGL: luz, sombra y agua", capa, { marco: MV, d: [180, 70, 180], tex: [cara("despues", -270, 8, 270, 312, 4.3)], visor: "luces-despues" });
    P(k, "l-costura", "Antes y después", caja(-1.3, 1.3, 8, 312, 4, 5.6), { marco: MV, rojo: true, alfa: (e) => 1 - limitar(e * 4) });
    const bombilla = girar([[0, 0], [5, 12], [18, 22], [33, 21], [44, 12], [49, 0]], 24).mapa((h, a, b) => [a, -h, b]);
    const pantallaL = girar([[0, 20], [2, 20], [40, 62], [36, 64]], 28).mapa((h, a, b) => [a, 26 - h, b]);
    const lampara = new Malla().mas(bombilla, pantallaL, palo([0, 24, 0], [0, 230, 0], 1.6, 6));
    P(k, "l-lampara", "Shaders de luz en tiempo real", lampara.mover(40, 640, 330), { mat: "metal", alfa: (e) => limitar(e * 2.4 - 0.5) });
  }

  // 4 · NanamiTV: la tele, su mando y el backend que le manda el vídeo
  {
    const k = 4;
    const pies = new Malla();
    for (const x of [-250, 250]) pies.mas(palo([x - 14, 4, 74], [x * 0.93, 70, 0], 5), palo([x - 14, 4, -56], [x * 0.93, 70, 0], 5), caja(x - 24, x - 4, 0, 6, 62, 84), caja(x - 24, x - 4, 0, 6, -66, -46));
    P(k, "t-pies", "Patas", pies, { mat: "metal" });
    const carc = losa(-322, 60, 322, 432, 6, -12, 3).mas(losa(-226, 118, 226, 362, 22, -42, -12));
    for (let i = 0; i < 7; i++) carc.linea([-150 + i * 50, 140, -42.3], [-150 + i * 50, 186, -42.3]);
    carc.ruta([[-8, 64, 3.3], [8, 64, 3.3]]);
    P(k, "t-carcasa", "Carcasa", carc, { mat: "metal", d: [-170, 0, -190] });
    const placa = caja(-190, 190, 168, 336, -11, -5);
    rejilla(placa, -4.7, -190, 168, 190, 336, 7, 4);
    P(k, "t-placa", "Media3 · ExoPlayer", placa, { mat: "oscuro", d: [-80, 20, -96] });
    P(k, "t-pantalla", "Compose for TV", caja(-314, 314, 66, 420, 3, 5), { mat: "vidrio", d: [90, 20, 120], tex: [cara("tele", -312, 67.5, 312, 418.5, 5.3)] });
    // el mando, tumbado delante; al despiezarse se levanta para enseñar la cruceta
    const MR = mm(M4.tras(196, 0, 250), M4.rotY(-24 * RAD));
    const mando = planta(redondear(rect(-27, -108, 27, 108), 25), 0, 15);
    aroY(mando, 15.3, 0, -46, 21, 28); aroY(mando, 15.3, 0, -46, 11, 20);
    for (const [x, z] of [[-12, 4], [12, 4], [-12, 30], [12, 30], [0, 62]]) aroY(mando, 15.3, x, z, 5, 12);
    aroY(mando, 15.3, 0, -88, 6, 12);
    P(k, "t-mando", "Mando: el foco con la cruceta", mando, { mat: "goma", marco: MR, d: [300, 110, 40], giro: [0, 52, [0, 8, 0]] });
    P(k, "t-boton", "Botón de aceptar", cilY(0, -46, 15, 18, 9, 18), { mat: "goma", marco: MR, d: [300, 110, 40], giro: [0, 52, [0, 8, 0]], rojo: false });
    const serv = caja(-78, 78, 0, 74, -98, 98);
    for (let i = 0; i < 6; i++) serv.linea([-60 + i * 14, 74.3, -70], [-60 + i * 14, 74.3, 20]);
    marcoZ(serv, 98.3, -64, 14, 64, 60); aroZ(serv, 98.3, 52, 37, 4, 10);
    P(k, "t-servidor", "Backend en Node.js", serv, { marco: M4.tras(-420, 0, -170), d: [0, 176, 0] });
  }

  // 5 · AGP: portátil, Android e iPhone con la misma app; detrás, la API y la base de datos
  {
    const k = 5;
    const base = planta(redondear(rect(-250, -176, 250, 166), 14), 0, 14);
    for (let f = 0; f < 5; f++) for (let c = 0; c < 13; c++) { const x0 = -214 + c * 33.4, z0 = -150 + f * 26; base.ruta([[x0, 14.3, z0], [x0 + 28, 14.3, z0], [x0 + 28, 14.3, z0 + 21], [x0, 14.3, z0 + 21]], true); }
    base.ruta([[-80, 14.3, -10], [80, 14.3, -10], [80, 14.3, 140], [-80, 14.3, 140]], true);
    P(k, "a-base", "Teclado", base, { mat: "metal" });
    const ML = mm(M4.tras(0, 14, -168), M4.rotX(-16 * RAD));
    P(k, "a-tapa", "Portátil", losa(-250, 0, 250, 332, 12, 0, 8), { mat: "metal", marco: ML });
    const recPortatil = [333 / 1271, 75 / 510, 922 / 1271, 421 / 510];
    P(k, "a-web", "Panel web", caja(-236, 236, 34, 300, 8, 9.4), { mat: "vidrio", marco: ML, d: [0, 30, 150], tex: [cara("mockup", -236, 34, 236, 300, 9.7, recPortatil)], visor: "agp-mockup" });
    const movilA = (x, giro, nombre, nom, rec, alto) => {
      const MF = mm(M4.tras(x, 18, 50), M4.rotY(giro * RAD), M4.rotX(-12 * RAD), M4.tras(0, 123, 6));
      P(k, nombre + "-cuerpo", "Móvil", losa(-59, -123, 59, 123, 18, -6, 6), { mat: "metal", marco: MF });
      P(k, nombre, nom, caja(-53, 53, -alto / 2, alto / 2, 6, 7.4), { mat: "vidrio", marco: MF, d: [0, 26, 120], tex: [cara("mockup", -53, -alto / 2, 53, alto / 2, 7.7, rec)], visor: "agp-mockup" });
      P(k, nombre + "-soporte", "Soporte", planta(redondear(rect(x - 64, 8, x + 64, 78), 10), 0, 18).mas(caja(-40, 40, -60, 40, -26, -6).aplicar(MF)), { mat: "metal" });
    };
    movilA(-430, 16, "a-android", "Android", [30 / 1271, 63 / 510, 222 / 1271, 456 / 510], 217);
    movilA(430, -16, "a-ios", "iOS", [1043 / 1271, 58 / 510, 1227 / 1271, 462 / 510], 233);
    const api = cilY(70, 0, 0, 120, 52, 32).mas(caja(-150, -30, 0, 96, -50, 50));
    aroY(api, 40, 70, 0, 52.3, 32); aroY(api, 80, 70, 0, 52.3, 32);
    for (let i = 0; i < 4; i++) api.linea([-138 + i * 30, 96.3, -36], [-138 + i * 30, 96.3, 36]);
    P(k, "a-api", "Node.js · Express · PostgreSQL", api, { marco: M4.tras(0, 0, -360), d: [0, 360, 40], alfa: aparece });
  }

  // 6 · Las primeras webs: cuatro hojas en un archivador; despiezadas, se ponen de dos en dos
  {
    const k = 6;
    const rack = planta(redondear(rect(-232, -124, 232, 124), 10), 0, 14);
    for (const x of [-232, 220]) rack.mas(extruir([[-124, 14], [124, 14], [124, 84], [-124, 216]], x, x + 12).mapa((z, y, xx) => [xx, y, z]));
    for (let j = 0; j < 4; j++) rack.ruta([[-220, 14.3, -94 + j * 50], [220, 14.3, -94 + j * 50]]);
    P(k, "w-archivador", "Archivador", rack, { mat: "metal" });
    const HOJAS = [["w-et", "ET Gijón Acompaña", "et", 1400 / 728, "proy-et"], ["w-playas", "Gijón Playas", "playas", 1338 / 670, "proy-playas"], ["w-turismo", "Puntos de interés turístico", "turismo", 1400 / 754, "proy-turist"], ["w-shifts", "WorkShifts", "shifts", 1400 / 714, "proy-shifts"]];
    const DESTINO = [[-212, 432], [212, 432], [-212, 182], [212, 182]];
    HOJAS.forEach(([nombre, nom, t, a, visor], j) => {
      const m = losa(-200, -112.5, 200, 112.5, 6, -1.5, 1.5);
      m.ruta([[-200, 96, 1.8], [200, 96, 1.8]]);
      const z0 = -94 + j * 50, y0 = 16 + 112.5 * Math.cos(18 * RAD), zc = z0 - 112.5 * Math.sin(18 * RAD) + 6;
      const [xd, yd] = DESTINO[j];
      P(k, nombre, nom, m, {
        mat: "papel", tex: [cara(t, -197, -109.5, 197, 93, 1.9, llenar(a, 394 / 202.5))], visor, t0: j * 0.06,
        pose: (s) => mm(M4.tras(mezclar(0, xd, s), mezclar(y0, yd, s), mezclar(zc, 120 + j * 6, s)), M4.rotY(mezclar(0, (j % 2 ? -8 : 8) * RAD, s)), M4.rotX(mezclar(-18, 0, s) * RAD)),
      });
    });
  }

  /* ---------- rótulos de las capas (en las coordenadas de su pieza) ---------- */
  const ROTULOS = [
    { pz: "g-barra", p: [230, 461, 9], o: [30, -40] }, { pz: "g-isla", p: [-60, 428, 11], o: [-50, -34] }, { pz: "g-centro", p: [298, 380, 11], o: [46, 0] },
    { pz: "g-pantalla", p: [-310, 200, 7.5], o: [-46, 34] }, { pz: "g-carcasa", p: [-214, 400, -46], o: [-40, -26] },
    { pz: "p-pantalla", p: [0, 230, 12], o: [0, -40] }, { pz: "p-chat", p: [0, 230, 4], o: [0, -40] }, { pz: "p-terminal", p: [0, 230, 4], o: [0, -40] },
    { pz: "p-placa", p: [-94, 228, -4], o: [-30, -40] }, { pz: "p-wasm", p: [-88, 196, 2], o: [-46, -10] }, { pz: "p-node", p: [-88, 100, 2], o: [-46, 22] },
    { pz: "l-capa", p: [150, 312, 4.4], o: [24, -46] }, { pz: "l-juego", p: [-200, 20, 2], o: [-30, 36] }, { pz: "l-ventana", p: [-280, 330, 0], o: [-40, -24] }, { pz: "l-lampara", p: [0, 610, 330], o: [-44, -12] },
    { pz: "t-pantalla", p: [200, 420, 5], o: [30, -38] }, { pz: "t-placa", p: [-190, 330, -5], o: [-30, -40] }, { pz: "t-mando", p: [0, 15, 90], o: [46, 26] }, { pz: "t-servidor", p: [-78, 74, 0], o: [-40, -32] },
    { pz: "a-web", p: [-180, 300, 9.4], o: [-40, -30] }, { pz: "a-android", p: [0, 108, 7], o: [-20, -40] }, { pz: "a-ios", p: [0, 116, 7], o: [20, -40] }, { pz: "a-api", p: [70, 120, 0], o: [40, -30] }, { pz: "a-base", p: [250, 14, 100], o: [44, 30] },
    { pz: "w-et", p: [-200, 93, 0], o: [-36, -26] }, { pz: "w-playas", p: [200, 93, 0], o: [36, -26] }, { pz: "w-turismo", p: [-200, -100, 0], o: [-36, 26] }, { pz: "w-shifts", p: [200, -100, 0], o: [36, 26] },
  ];

  /* ---------- el terreno: las colinas de la portada, con una maqueta en cada cima ---------- */
  const T0 = { x0: -1200, x1: 5700, z0: -2400, z1: 2400, paso: 30 };
  const ISLA = [2250, 0, 2100, 3400], ISLA_E = 1.4;      // óvalo en planta donde se acaba el mapa
  const ruido = (() => {
    const h = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
    const v = (x, z) => { const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j, u = fx * fx * (3 - 2 * fx), w = fz * fz * (3 - 2 * fz); return mezclar(mezclar(h(i, j), h(i + 1, j), u), mezclar(h(i, j + 1), h(i + 1, j + 1), u), w); };
    return (x, z) => v(x / 520, z / 520) * 0.62 + v(x / 210 + 9, z / 210 + 4) * 0.28 + v(x / 90 + 3, z / 90 + 7) * 0.1 - 0.5;
  })();
  function altura(x, z) {
    let s = 0;
    for (let k = 1; k < SITIOS.length; k++) {
      const d = Math.hypot(x - SITIOS[k][0], z - SITIOS[k][2]), q = Math.max(0, d - 360) / 420;
      s += Math.exp((-300 * (1 - Math.exp(-q * q))) / 34);
    }
    const h = 34 * Math.log(s), lejos = limitar(-h / 300);
    return h + ruido(x, z) * 120 * lejos * lejos;
  }
  function terreno() {
    const { x0, x1, z0, z1, paso } = T0, nx = Math.round((x1 - x0) / paso), nz = Math.round((z1 - z0) / paso), fila = nx + 1;
    const H = new Float32Array(fila * (nz + 1)), suelo = new Malla();
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) { const x = x0 + i * paso, z = z0 + j * paso, y = altura(x, z); H[j * fila + i] = y; suelo.punto(x, y, z); }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * fila + i; suelo.cuad(a, a + fila, a + fila + 1, a + 1); }
    // curvas de nivel por cuadrados que marchan; cada quinta, maestra (más gruesa)
    const curvas = new Malla();
    for (let n = 0; n < 26; n++) {
      const nivel = -9 - n * 15, tipo = n % 5 === 4 ? 1 : 2;
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const a = j * fila + i, v = [H[a], H[a + 1], H[a + fila + 1], H[a + fila]];
        const c = (v[0] > nivel ? 1 : 0) | (v[1] > nivel ? 2 : 0) | (v[2] > nivel ? 4 : 0) | (v[3] > nivel ? 8 : 0);
        if (c === 0 || c === 15) continue;
        const X = x0 + i * paso, Z = z0 + j * paso;
        const P4 = [[X, Z], [X + paso, Z], [X + paso, Z + paso], [X, Z + paso]];
        const corte = (e) => { const p = e, q = (e + 1) % 4, s = (nivel - v[p]) / (v[q] - v[p]); return [mezclar(P4[p][0], P4[q][0], s), nivel + 0.8, mezclar(P4[p][1], P4[q][1], s)]; };
        const seg = (e1, e2) => { const A = corte(e1), B = corte(e2); curvas.linea([A[0], A[1], A[2]], [B[0], B[1], B[2]], tipo); };
        // aristas: 0 abajo (0-1), 1 derecha (1-2), 2 arriba (2-3), 3 izquierda (3-0)
        const centro = (v[0] + v[1] + v[2] + v[3]) / 4 > nivel;
        switch (c) {
          case 1: case 14: seg(3, 0); break;
          case 2: case 13: seg(0, 1); break;
          case 3: case 12: seg(3, 1); break;
          case 4: case 11: seg(1, 2); break;
          case 6: case 9: seg(0, 2); break;
          case 7: case 8: seg(2, 3); break;
          case 5: if (centro) { seg(3, 2); seg(0, 1); } else { seg(3, 0); seg(1, 2); } break;
          case 10: if (centro) { seg(3, 0); seg(1, 2); } else { seg(0, 1); seg(2, 3); } break;
        }
      }
    }
    return { suelo, curvas };
  }
  // el sendero: de cima en cima, por los collados
  function sendero() {
    const pts = SITIOS.slice(1).map((s) => [s[0], s[2]]);
    pts.unshift([pts[0][0] - 520, pts[0][1] + 260]); pts.push([pts[pts.length - 1][0] + 520, pts[pts.length - 1][1] - 260]);
    const out = [];
    for (let i = 1; i + 2 < pts.length + 1 && i < pts.length - 1; i++) {
      const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (let s = 0; s < 1; s += 1 / 60) {
        const s2 = s * s, s3 = s2 * s, f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * s + (2 * a - 5 * b + 4 * c - d) * s2 + (-a + 3 * b - 3 * c + d) * s3);
        const x = f(p0[0], p1[0], p2[0], p3[0]), z = f(p0[1], p1[1], p2[1], p3[1]);
        out.push([x, altura(x, z) + 1.4, z]);
      }
    }
    return out;
  }

  /* ---------- encuadres ---------- */
  const V = (k, dx, dy, dz, yaw, pitch, w, h) => ({ yaw, pitch, obj: [SITIOS[k][0] + dx, dy, SITIOS[k][2] + dz], w, h });
  const VISTAS = [
    { yaw: -6, pitch: 42, obj: [2330, -60, 160], w: 6500, h: 3600 },
    V(1, 30, 310, 60, 13, 8, 1120, 760), V(2, 30, 290, 50, 16, 8, 1300, 780), V(3, 30, 330, 90, 12, 8, 1240, 840),
    V(4, 20, 260, 40, 14, 9, 1400, 800), V(5, 0, 250, 40, 12, 10, 1340, 780), V(6, 0, 300, 70, 14, 8, 1160, 800),
  ];
  const VISTAS_M = [
    { yaw: -6, pitch: 46, obj: [2300, -60, 160], w: 5600, h: 4200 },
    V(1, 20, 300, 60, 13, 8, 1240, 980), V(2, 70, 290, 50, 14, 8, 1440, 1160), V(3, -20, 330, 80, 12, 8, 1240, 1000),
    V(4, -60, 250, 40, 14, 9, 1320, 1000), V(5, 0, 250, 40, 12, 10, 1360, 1000), V(6, 0, 300, 70, 14, 8, 1160, 1000),
  ];
  const FOV = 20 * RAD;

  /* ---------- puesta en marcha ---------- */
  const lienzo = document.createElement("canvas");
  lienzo.className = "plano__3d";
  lienzo.setAttribute("role", "img");
  lienzo.setAttribute("aria-label", "Maquetas en tres dimensiones de los seis proyectos, cada una en una colina. Se giran arrastrando.");
  const NS = "http://www.w3.org/2000/svg";
  const capa = document.createElementNS(NS, "svg");
  capa.setAttribute("class", "plano__rot3d");
  let motor = null, listo = false, hT, hC, hS, hD, hR;
  const COL = {}, MAT = {};
  let noche = false;
  function leerColores() {
    const cs = getComputedStyle(html);
    const hex = (v) => { const s = cs.getPropertyValue(v).trim(), n = parseInt(s.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
    const mz = (a, b, t) => [mezclar(a[0], b[0], t), mezclar(a[1], b[1], t), mezclar(a[2], b[2], t)];
    const papel = hex("--caliza"), tinta = hex("--tinta"), ruta = hex("--ruta"), agua = hex("--agua");
    noche = html.dataset.luz === "noche";
    Object.assign(COL, { papel, tinta, ruta, agua, curva: mz(papel, tinta, 0.42), curvaM: mz(papel, tinta, 0.6) });
    const mat = (c, s) => ({ c, s, cA: mz(c, ruta, 0.1), sA: mz(s, ruta, 0.16) });
    MAT.papel = mat(papel, mz(papel, tinta, 0.1));
    MAT.metal = mat(mz(papel, tinta, 0.03), mz(papel, tinta, 0.15));
    MAT.goma = mat(mz(papel, tinta, 0.2), mz(papel, tinta, 0.34));
    MAT.vidrio = mat(mz(papel, agua, 0.1), mz(papel, agua, 0.2));
    MAT.oscuro = mat(mz(papel, tinta, 0.42), mz(papel, tinta, 0.58));
    if (teleCtx) pintarTele();
  }

  // la pantalla de la tele: un esquema de la portada de la app, con el foco saltando de ficha en ficha
  let teleCtx = null, foco = 0, tFoco = 0;
  const tele = document.createElement("canvas");
  tele.width = 768; tele.height = 432;
  function pintarTele() {
    const c = teleCtx, W = tele.width, H = tele.height;
    c.fillStyle = "#0e1115"; c.fillRect(0, 0, W, H);
    const g = c.createLinearGradient(0, 0, W, 0); g.addColorStop(0, "#0e1115"); g.addColorStop(0.55, "rgba(14,17,21,0.2)"); g.addColorStop(1, "rgba(14,17,21,0)");
    c.fillStyle = "#2b3440"; c.fillRect(300, 0, W - 300, 230);
    c.fillStyle = "#3a4656"; for (let i = 0; i < 6; i++) c.fillRect(330 + i * 70, 40 + (i % 2) * 30, 50, 190 - (i % 2) * 30);
    c.fillStyle = g; c.fillRect(0, 0, W, 230);
    c.fillStyle = "#f2f2f2"; c.font = "700 15px Archivo, sans-serif"; c.fillText("NanamiTV", 34, 38);
    c.fillStyle = "#e9ecef"; c.font = "800 34px Archivo, sans-serif"; c.fillText("Serie destacada", 34, 116);
    c.fillStyle = "#9aa4ae"; c.font = "500 13px Archivo, sans-serif"; c.fillText("Temporada 2 · 12 episodios", 34, 142);
    c.fillStyle = foco === -1 ? "#ff5c8a" : "#f2f2f2"; c.fillRect(34, 162, 104, 30); c.fillStyle = "#0e1115"; c.font = "700 13px Archivo, sans-serif"; c.fillText("▶  Ver ahora", 46, 182);
    c.fillStyle = "#c8ced4"; c.font = "700 13px Archivo, sans-serif"; c.fillText("Seguir viendo", 34, 262);
    const fichas = [];
    for (let i = 0; i < 5; i++) fichas.push([34 + i * 146, 274, 132, 74, true]);
    c.fillText("Anime", 34, 374);
    for (let i = 0; i < 7; i++) fichas.push([34 + i * 104, 386, 92, 120, false]);
    fichas.forEach(([x, y, w, h, prog], i) => {
      const f = i === foco;
      c.fillStyle = ["#3b4756", "#4a3f55", "#3f5250", "#55473d", "#3d4a5e", "#503b46", "#3e4f3b"][i % 7];
      c.fillRect(x, y, w, h);
      c.fillStyle = "rgba(255,255,255,0.08)"; c.fillRect(x, y + h * 0.55, w, h * 0.45);
      if (prog) { c.fillStyle = "#566270"; c.fillRect(x + 8, y + h - 10, w - 16, 3); c.fillStyle = "#ff5c8a"; c.fillRect(x + 8, y + h - 10, (w - 16) * (0.25 + ((i * 37) % 60) / 100), 3); }
      if (f) { c.strokeStyle = "#ff5c8a"; c.lineWidth = 4; c.strokeRect(x - 4, y - 4, w + 8, h + 8); }
    });
  }

  function arrancar() {
    if (listo) return true;
    try {
      motor = new C.Motor(lienzo);
      teleCtx = tele.getContext("2d");
      leerColores();
      for (const p of piezas) { p.h = motor.pieza(p.malla); p.malla = null; }
      const t = terreno();
      hT = motor.pieza(t.suelo, [], false, true);
      hC = motor.pieza(t.curvas, [], false, true);
      // el sendero, en rojo, con el trazo corriendo hacia delante
      const sd = sendero();
      hS = motor.lineas(sd.length);
      let l = 0;
      for (let i = 1; i < sd.length; i++) { const A = sd[i - 1], B = sd[i], l1 = l + Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]); hS.datos.set([A[0], A[1], A[2], B[0], B[1], B[2], l, l1, 0, 0, 0, 0, 4], hS.nL * 13); hS.nL++; l = l1; }
      motor.subirLineas(hS);
      hD = motor.lineas(40);       // datos: del backend a la tele, de la API a las pantallas
      hR = motor.lineas(24);       // rayos de la lámpara
      // texturas: las imágenes se cargan ya (son pequeñas); el lienzo de la tele, ahora; el vídeo, al acercarse
      for (const k in TEX) {
        if (!TEX[k]) continue;
        const img = new Image(); img.decoding = "async";
        const tx = motor.textura(img); TEX[k] = tx;
        img.onload = () => { motor.actualizar(tx); pedir(); };
        img.src = TEX_SRC[k];
      }
      pintarTele();
      TEX.tele = motor.textura(tele); motor.actualizar(TEX.tele);
      new MutationObserver(leerColores).observe(html, { attributes: true, attributeFilter: ["data-luz"] });
      crearRotulos();
      listo = true;
    } catch (err) {
      console.error("proyectos3d:", err);
      motor = null;
    }
    return listo;
  }
  const TEX_SRC = Object.assign({}, TEX);

  /* ---------- el vídeo de AGP: el panel del portátil se mueve de verdad ---------- */
  let video = null, vTex = null;
  function videoCerca(cerca) {
    if (!motor) return;
    if (cerca && !video) {
      video = document.createElement("video");
      video.muted = true; video.loop = true; video.playsInline = true; video.preload = "auto";
      video.src = "agp/assets/Dashboard.mp4";
      vTex = motor.textura(video, true);
      video.addEventListener("loadeddata", () => { if (reducir) { motor.actualizar(vTex); usarVideo(); pedir(); } });
      video.addEventListener("playing", () => { usarVideo(); pedir(); });
      if (reducir) video.currentTime = 2.5;
    }
    if (!video || reducir) return;
    if (cerca && video.paused) video.play().catch(() => {});
    else if (!cerca && !video.paused) video.pause();
  }
  function usarVideo() { const q = R["a-web"].tex[0]; if (q.t !== "video") { TEX.video = vTex; q.t = "video"; q.rec = llenar(1920 / 1080, 472 / 266); } }

  /* ---------- rótulos ---------- */
  const el = (tag, at, padre) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); padre.appendChild(e); return e; };
  let etq = null;
  const GLOBOS = [];
  function crearRotulos() {
    for (const r of ROTULOS) {
      r.g = el("g", { class: "rot3d" }, capa);
      r.linea = el("line", { class: "rot3d__guia" }, r.g);
      r.punto = el("circle", { class: "rot3d__punto", r: 2.4 }, r.g);
      r.caja = el("g", {}, r.g);
      r.texto = el("text", { class: "rot3d__texto rot3d__texto--menor" }, r.caja);
      r.t = R[r.pz].nom.toUpperCase();
      r.texto.textContent = r.t;
      r.vis = -1;
    }
    // globos del conjunto: número y nombre en la cima de cada colina; llevan a su lámina
    for (let k = 1; k < SITIOS.length; k++) {
      const g = el("g", { class: "rot3d rot3d--globo taller__globo" }, capa);
      const linea = el("line", { class: "rot3d__guia" }, g), punto = el("circle", { class: "rot3d__punto", r: 2.6 }, g), cajaG = el("g", {}, g);
      el("circle", { class: "rot3d__aro", r: 13 }, cajaG);
      el("text", { class: "rot3d__num", y: 4.8, "text-anchor": "middle" }, cajaG).textContent = k;
      const tx = el("text", { class: "rot3d__texto", x: 21, y: 4 }, cajaG); tx.textContent = NOMBRES[k].toUpperCase();
      g.addEventListener("click", () => { const d = paradas.find((p) => +p.dataset.estado === k); if (!d) return; if (window.__lenis) window.__lenis.scrollTo(d, { offset: -70 }); else d.scrollIntoView({ behavior: reducir ? "auto" : "smooth", block: "start" }); });
      GLOBOS.push({ k, g, linea, punto, caja: cajaG, vis: -1 });
    }
    etq = el("text", { class: "rot3d__texto rot3d__sobre" }, capa); etq.style.display = "none";
  }

  /* ---------- recorrido: qué lámina toca según el desplazamiento ---------- */
  const paradas = [...document.querySelectorAll(".taller [data-estado]")];
  const hojaNum = raiz.querySelector(".plano__hoja"), vistaNom = raiz.querySelector(".plano__vista"), anoNom = raiz.querySelector(".plano__ano");
  const N = SITIOS.length - 1;
  function recorrido() {
    const vh = innerHeight, movil = !ancho.matches;
    const tope = movil ? escena.getBoundingClientRect().bottom : 0;
    const centro = movil ? tope + (vh - tope) * 0.38 : vh * 0.5;
    const cs = paradas.map((p) => { const r = p.getBoundingClientRect(); return movil ? r.top + Math.min(r.height * 0.5, (vh - tope) * 0.5) : r.top + Math.min(r.height, vh) * 0.5; });
    let t = 0;
    if (centro <= cs[0]) t = 0;
    else if (centro >= cs[cs.length - 1]) t = cs.length - 1;
    else for (let i = 0; i + 1 < cs.length; i++) if (centro >= cs[i] && centro < cs[i + 1]) { t = i + (centro - cs[i]) / (cs[i + 1] - cs[i]); break; }
    return t;
  }

  /* ---------- un fotograma ---------- */
  let W = 1, H = 1, dpr = 1, t0 = performance.now(), intro = 0, tPrev = 0, ultimo = -1, ultVista = "";
  let girY = 0, girP = 0, arrastrando = false, raton = null, sobre = null, sobreP = null, toque = 0;
  const EK = new Float32Array(SITIOS.length), REV = new Float32Array(SITIOS.length);
  function medir() {
    const cab = document.querySelector(".cabecera");
    html.style.setProperty("--cab", (cab ? cab.offsetHeight : 0) + "px");
    const r = ventana.getBoundingClientRect();
    W = Math.max(1, r.width); H = Math.max(1, r.height); dpr = Math.min(2, window.devicePixelRatio || 1);
    lienzo.width = Math.round(W * dpr); lienzo.height = Math.round(H * dpr);
    capa.setAttribute("viewBox", `0 0 ${W} ${H}`);
  }
  const guia = document.createElementNS(NS, "svg");
  guia.setAttribute("class", "plano__linea-guia");
  guia.setAttribute("aria-hidden", "true");
  const guiaCamino = el("path", { class: "plano__guia plano__guia--fuera" }, guia);
  const guiaPunto = el("circle", { r: 3.5, class: "plano__guia-punto" }, guia);
  document.body.appendChild(guia);

  // del sitio de la pieza (con su despiece) a la matriz del mundo
  function matriz(p, e, t, mov) {
    const s = suave(limitar((e - p.t0) / (1 - p.t0)));
    let m;
    if (p.pose) m = p.pose(s, t);
    else {
      const vaiven = s > 0 ? 1 + mov * 0.03 * suave(limitar(e * 2 - 1)) * Math.sin(t * 0.85 + p.d[0] * 0.011 + p.d[1] * 0.017 + p.d[2] * 0.013) : 0;
      m = s > 0 ? M4.tras(p.d[0] * s * vaiven, p.d[1] * s * vaiven, p.d[2] * s * vaiven) : ID;
      if (p.giro && s > 0) { const [eje, g, piv] = p.giro, a = g * RAD * s; m = M4.mul(m, M4.en(piv, eje === 0 ? M4.rotX(-a) : M4.rotY(a))); }
      if (p.marco) m = M4.mul(p.marco, m);
    }
    return M4.mul(BASE[p.k], m);
  }

  function cuadro(ahora) {
    pedido = 0;
    if (!activo()) return;
    const t = (ahora - t0) / 1000, dt = Math.min(0.1, t - tPrev); tPrev = t;
    const mov = reducir ? 0 : 1;
    if (intro < 1) intro = Math.min(1, intro + dt / (reducir ? 0.01 : 2.4));
    const ti = recorrido(), movil = !ancho.matches;
    const i0 = Math.floor(ti), i1 = Math.min(N, i0 + 1);
    const f = reducir ? Math.round(ti - i0) : suave(limitar((ti - i0 - 0.26) / 0.48));
    const n = Math.round(ti);

    // despiece de cada maqueta: entera mientras se vuela, abierta con su lámina centrada
    let sigue = false;
    for (let k = 1; k <= N; k++) {
      const e = reducir ? +(n === k) : suave(limitar((0.4 - Math.abs(ti - k)) / 0.26));
      EK[k] = e;
      const meta = Math.abs(ti - k) < 0.45 ? 1 : 0, r = REV[k];
      REV[k] = reducir ? meta : r + (meta - r) * (1 - Math.exp(-dt * 2.2));
      if (Math.abs(REV[k] - meta) > 0.004) sigue = true;
    }
    videoCerca(Math.abs(ti - 5) < 1.2);
    if (video && !video.paused && video.readyState >= 2 && EK[5] + REV[5] > 0.01) { motor.actualizar(vTex); sigue = true; }

    // la tele: el foco salta cada poco, y el botón del mando se enciende al pulsar
    if (REV[4] > 0.02 && mov && t - tFoco > 1.25) { tFoco = t; foco = (foco + 1) % 12; pintarTele(); motor.actualizar(TEX.tele); }
    R["t-boton"].rojo = REV[4] > 0.02 && mov && t - tFoco < 0.22;

    // cámara: de un encuadre al siguiente, subiendo un poco a medio vuelo
    const VV = movil ? VISTAS_M : VISTAS, A = VV[i0], B = VV[i1];
    let yaw = mezclar(A.yaw, B.yaw, f), pitch = mezclar(A.pitch, B.pitch, f), vw = mezclar(A.w, B.w, f), vhh = mezclar(A.h, B.h, f);
    const obj = [0, 1, 2].map((c) => mezclar(A.obj[c], B.obj[c], f));
    const vuelo = i0 > 0 && i1 > i0 ? Math.sin(Math.PI * f) : 0;
    pitch += vuelo * 9; vw *= 1 + vuelo * 0.5;
    if (!arrastrando && (Math.abs(ti - n) > 0.3 || reducir)) { girY *= Math.exp(-dt * 3); girP *= Math.exp(-dt * 3); }
    yaw += girY + mov * 4 * Math.sin(t * 0.3) * (arrastrando ? 0 : 1); pitch += girP + mov * 1.1 * Math.sin(t * 0.21);
    pitch = Math.max(-10, Math.min(75, pitch));
    const asp = W / H, dist = Math.max(vhh, vw / asp) / (2 * Math.tan(FOV / 2)) * (1 + (1 - suave(intro)) * 0.35);
    const cy = Math.cos(yaw * RAD), sy = Math.sin(yaw * RAD), cp = Math.cos(pitch * RAD), sp = Math.sin(pitch * RAD);
    const ojo = [obj[0] + dist * sy * cp, obj[1] + dist * sp, obj[2] + dist * cy * cp];
    const vp = M4.mul(M4.persp(FOV, asp, Math.max(30, dist * 0.3), dist + 7000), M4.mirar(ojo, obj, [0, 1, 0]));
    let lx = -cy * 0.55 + sy * cp * 0.4, ly = 0.72 + sp * 0.4, lz = sy * 0.55 + cy * cp * 0.4; const ll = Math.hypot(lx, ly, lz);
    const LUZ = [lx / ll, ly / ll, lz / ll];

    // qué se pinta
    const lista = [];
    const isla = [ISLA[0], ISLA[1], ISLA[2] * suave(intro), ISLA[3] * Math.max(0.02, suave(intro))];
    lista.push({ h: hT, m: ID, oculto: true, color: COL.papel, sombra: COL.papel, linea: COL.tinta, disco: isla, discoE: ISLA_E });
    lista.push({ h: hC, m: ID, linea: COL.curva, grueso: 0.95, disco: isla, discoE: ISLA_E });
    const aM = limitar(intro * 1.6 - 0.45);
    // con una lámina delante, las maquetas vecinas se retiran: solo se ven en el conjunto y al volar
    const conj = 1 - limitar(ti * 2.5), VIS = [0, 1, 2, 3, 4, 5, 6].map((k) => Math.max(conj, limitar(1.6 - Math.abs(ti - k) * 1.6)));
    for (const p of piezas) {
      const e = EK[p.k], alfa = aM * VIS[p.k] * (p.alfa ? p.alfa(e) : 1);
      if (alfa <= 0.02) { p.m = null; continue; }
      const m = matriz(p, e, t, mov);
      p.m = m;
      if (p.k === 3 && p.nombre === "l-capa") {
        // montada, la capa de luz cubre el juego hasta la costura, que va y viene; despiezada, entera
        const sx = mezclar(0.5 + 0.36 * Math.sin(t * 0.7 * mov + 0.6), 1, suave(limitar(e * 2.2)));
        const q = p.tex[0]; q.u[0] = 540 * sx; q.rec[2] = sx; q.rej[0] = 540 * sx / 8; p.sx = sx;
      }
      const mt = MAT[p.mat], rojo = p.rojo;
      const d = { h: p.h, pz: p, m, alfa, color: rojo ? mt.cA : mt.c, sombra: rojo ? mt.sA : mt.s, linea: rojo ? COL.ruta : COL.tinta };
      if (p.nombre === "l-costura") d.m = M4.mul(m, M4.tras(-270 + 540 * (R["l-capa"].sx || 0.5), 0, 0));
      if (p.tex) d.tex = p.tex.map((q) => ({ t: TEX[q.t] || { listo: false }, o: q.o, u: q.u, v: q.v, rec: q.rec, rej: q.rej, rev: REV[p.k] }));
      lista.push(d);
    }
    // el sendero, entre las colinas
    lista.push({ h: hS, m: ID, linea: COL.ruta, grueso: 1.05, alfa: aM * (0.55 + 0.45 * (1 - limitar(Math.min(...[1, 2, 3, 4, 5, 6].map((k) => Math.abs(ti - k))) * 3))) * 0.9, disco: isla, discoE: ISLA_E });
    // datos que corren: del backend a la tele y de la API a las tres pantallas; rayos de la lámpara
    hD.nL = 0; hR.nL = 0;
    const tramo = (h, A, B, l0) => { const l1 = l0 + Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]); h.datos.set([A[0], A[1], A[2], B[0], B[1], B[2], l0, l1, 0, 0, 0, 0, 4], h.nL * 13); h.nL++; return l1; };
    const en = (nombre, q) => { const p = R[nombre]; return p.m ? M4.punto(p.m, q) : null; };
    if (R["t-servidor"].m && R["t-carcasa"].m) {
      const a = en("t-servidor", [0, 74, 60]), b = en("t-pantalla", [-314, 260, 4]);
      const mid = [(a[0] + b[0]) / 2, Math.max(a[1], b[1]) + 60, (a[2] + b[2]) / 2];
      tramo(hD, mid, b, tramo(hD, a, mid, 0));
    }
    if (R["a-api"].m) {
      const a = en("a-api", [70, 120, 0]);
      for (const [nombre, q] of [["a-web", [0, 34, 9]], ["a-android", [0, -100, 7]], ["a-ios", [0, -110, 7]]]) { const b = en(nombre, q); if (b) tramo(hD, a, b, 0); }
    }
    if (hD.nL) { motor.subirLineas(hD); lista.push({ h: hD, m: ID, linea: COL.ruta, grueso: 1, alfa: aM * Math.max(0.35, Math.max(EK[4], EK[5])) }); }
    if (R["l-lampara"].m && R["l-capa"].m) {
      const fuente = M4.punto(R["l-lampara"].m, [40, 591, 330]);
      for (const [u, v] of [[-230, 60], [-120, 250], [0, 120], [110, 280], [200, 40], [250, 200]]) tramo(hR, fuente, en("l-capa", [u, v, 4.4]), u * 0.37);
      motor.subirLineas(hR);
      lista.push({ h: hR, m: ID, linea: COL.ruta, grueso: 1, alfa: R["l-lampara"].m ? limitar(EK[3] * 2.4 - 0.7) : 0 });
    }

    // la pieza bajo el ratón, en rojo, con su nombre
    if (raton && !arrastrando) {
      const i = motor.elegir({ vp, ojo, luz: LUZ, lista }, (raton[0] / W) * 2 - 1, 1 - (raton[1] / H) * 2), d = i >= 0 ? lista[i] : null;
      sobreP = d && d.pz ? d.pz : null; sobre = sobreP ? sobreP.nom : null;
    } else { sobre = null; sobreP = null; }
    if (sobreP) for (const d of lista) if (d.pz === sobreP) { const mt = MAT[d.pz.mat]; d.color = mt.cA; d.sombra = mt.sA; d.linea = COL.ruta; }
    lienzo.style.cursor = arrastrando ? "grabbing" : sobreP && sobreP.visor ? "pointer" : "";
    if (etq) {
      if (!sobre) { if (etq.style.display !== "none") etq.style.display = "none"; }
      else {
        const txt = sobre.toUpperCase() + (sobreP.visor ? " ↗" : "");
        if (etq.textContent !== txt) etq.textContent = txt;
        const der = raton[0] > W - 220;
        etq.setAttribute("x", (raton[0] + (der ? -14 : 16)).toFixed(1)); etq.setAttribute("y", Math.max(16, raton[1] - 12).toFixed(1)); etq.setAttribute("text-anchor", der ? "end" : "start");
        etq.style.display = "";
      }
    }

    const kG = Math.min(1.3, Math.max(1, W / 700));
    motor.pintar({ vp, ojo, luz: LUZ, tinta: COL.tinta, papel: COL.papel, noche, t: t * 40 * mov, grosor: 1.6 * dpr * kG, sesgo: 2.4e-4, lista });

    const proy = (q) => { const c = M4.punto(vp, q); return c[3] > 0 ? [(c[0] / c[3] * 0.5 + 0.5) * W, (0.5 - c[1] / c[3] * 0.5) * H] : null; };
    // globos de las cimas: en el conjunto, y al volar, el de la maqueta a la que se va
    const conjunto = 1 - limitar(ti * 2.2);
    for (const G of GLOBOS) {
      const vis = intro * Math.max(conjunto, 0) * limitar(intro * 2 - 1);
      if (vis <= 0.01) { if (G.vis !== 0) { G.g.style.display = "none"; G.vis = 0; } continue; }
      const s = SITIOS[G.k], q = proy([s[0], ALTO[G.k], s[2]]);
      if (!q) continue;
      if (G.vis === 0 || G.vis === -1) G.g.style.display = "";
      G.vis = vis; G.g.style.opacity = vis.toFixed(3);
      // el 6 queda detrás del 4 en el conjunto: su globo sube para no pisarse los rótulos
      const cx = q[0], cyy = q[1] - (movil ? 22 : 34) - (G.k === 6 ? (movil ? 22 : 34) : 0);
      G.linea.setAttribute("x1", q[0].toFixed(1)); G.linea.setAttribute("y1", q[1].toFixed(1)); G.linea.setAttribute("x2", cx.toFixed(1)); G.linea.setAttribute("y2", (cyy + 13).toFixed(1));
      G.punto.setAttribute("cx", q[0].toFixed(1)); G.punto.setAttribute("cy", q[1].toFixed(1));
      G.caja.setAttribute("transform", `translate(${cx.toFixed(1)} ${cyy.toFixed(1)})`);
      if (!G.w) G.w = G.caja.querySelector(".rot3d__texto").getComputedTextLength() || 110;
      const izq = cx + 21 + G.w > W - 10; if (G.izq !== izq) { G.izq = izq; const tx = G.caja.querySelector(".rot3d__texto"); tx.setAttribute("x", izq ? -21 : 21); tx.setAttribute("text-anchor", izq ? "end" : "start"); }
      G.g.style.pointerEvents = vis > 0.6 ? "auto" : "none";
    }

    // rótulos de las capas: solo con su maqueta abierta; se apartan unos de otros
    const estrecho = movil, esc = estrecho ? 0.7 : 1, vivos = [];
    for (const r of ROTULOS) {
      const p = R[r.pz];
      let vis = p && p.m ? limitar(EK[p.k] * 2.2 - 1.1) * (p.alfa ? limitar(p.alfa(EK[p.k]) * 1.5 - 0.4) : 1) : 0;
      if (estrecho && vis > 0) vis *= 0.95;
      if (vis <= 0.01) { if (r.vis !== 0) { r.g.style.display = "none"; r.vis = 0; } continue; }
      const q = proy(M4.punto(p.m, r.p));
      if (!q) continue;
      if (r.vis === 0 || r.vis === -1) r.g.style.display = "";
      r.vis = vis; r.g.style.opacity = vis.toFixed(3);
      r.x = q[0]; r.y = q[1]; vivos.push(r);
    }
    for (const r of vivos) {
      const ox = r.o[0] * esc, oy = r.o[1] * esc;
      if (!r.w) r.w = r.texto.getComputedTextLength() || r.t.length * 6.4;
      const lado = ox < -16 ? -1 : ox > 16 ? 1 : 0, ty = oy < -10 ? -6 : oy > 10 ? 13 : 3.6, clave = lado + "|" + ty;
      if (r.clave !== clave) { r.clave = clave; r.texto.setAttribute("text-anchor", lado < 0 ? "end" : lado > 0 ? "start" : "middle"); r.texto.setAttribute("x", lado * 6); r.texto.setAttribute("y", ty); }
      r.b = [lado < 0 ? -8 - r.w : lado > 0 ? 2 : -r.w / 2 - 2, ty - 10, lado < 0 ? -2 : lado > 0 ? 8 + r.w : r.w / 2 + 2, ty + 3];
      r.cx = r.x + ox; r.cy = r.y + oy;
    }
    for (let it = 0; it < 14; it++) {
      let movido = false;
      for (let i = 0; i < vivos.length; i++) for (let j = i + 1; j < vivos.length; j++) {
        const A2 = vivos[i], B2 = vivos[j];
        const sx = Math.min(A2.cx + A2.b[2], B2.cx + B2.b[2]) - Math.max(A2.cx + A2.b[0], B2.cx + B2.b[0]);
        const syy = Math.min(A2.cy + A2.b[3], B2.cy + B2.b[3]) - Math.max(A2.cy + A2.b[1], B2.cy + B2.b[1]);
        if (sx <= -5 || syy <= -3) continue;
        const sube = A2.cy + (A2.b[1] + A2.b[3]) / 2 <= B2.cy + (B2.b[1] + B2.b[3]) / 2 ? -1 : 1, e = (syy + 3) / 2;
        A2.cy += sube * e; B2.cy -= sube * e; movido = true;
      }
      if (!movido) break;
    }
    // al pegarlos al borde pueden volver a chocar: el que aún pisa a otro anterior se calla
    const puestos = [];
    for (const r of vivos) {
      r.cx = Math.max(6 - r.b[0], Math.min(W - 6 - r.b[2], r.cx)); r.cy = Math.max(8 - r.b[1], Math.min(H - 8 - r.b[3], r.cy));
      const c = [r.cx + r.b[0] - 3, r.cy + r.b[1] - 2, r.cx + r.b[2] + 3, r.cy + r.b[3] + 2];
      const pisa = puestos.some((o) => c[0] < o[2] && o[0] < c[2] && c[1] < o[3] && o[1] < c[3]);
      if (pisa) { r.g.style.opacity = "0"; continue; }
      puestos.push(c);
      r.linea.setAttribute("x1", r.x.toFixed(1)); r.linea.setAttribute("y1", r.y.toFixed(1));
      r.linea.setAttribute("x2", r.cx.toFixed(1)); r.linea.setAttribute("y2", r.cy.toFixed(1));
      r.punto.setAttribute("cx", r.x.toFixed(1)); r.punto.setAttribute("cy", r.y.toFixed(1));
      r.caja.setAttribute("transform", `translate(${r.cx.toFixed(1)} ${r.cy.toFixed(1)})`);
      r.g.classList.toggle("rot3d--activo", R[r.pz] === sobreP);
    }

    // cajetín, lámina actual y línea guía hasta el número de la lámina
    if (n !== ultimo) {
      ultimo = n;
      hojaNum.textContent = String(n).padStart(2, "0") + " / " + String(N).padStart(2, "0");
      if (anoNom) anoNom.textContent = ANOS[n];
      paradas.forEach((p, k) => p.classList.toggle("lamina--actual", k === n));
    }
    const nomV = n === 0 ? "Conjunto" : NOMBRES[n] + (EK[n] > 0.5 ? " · despiece" : "");
    if (nomV !== ultVista) vistaNom.textContent = ultVista = nomV;
    const lam = paradas[n], fuerza = 1 - Math.abs(ti - n) * 3.4;
    const globo = lam && lam.querySelector(".lamina__globo");
    if (!movil && n > 0 && globo && fuerza > 0) {
      const s = SITIOS[n], q = proy([s[0], ALTO[n] * 0.92, s[2]]), marco = ventana.getBoundingClientRect(), gb = globo.getBoundingClientRect();
      if (q) {
        const sx = marco.left + q[0], sy2 = marco.top + q[1], yB = marco.top + 5, xr = marco.right + 9, gx = gb.left - 7, gy = gb.top + gb.height / 2;
        guiaCamino.setAttribute("d", `M${sx.toFixed(1)} ${sy2.toFixed(1)}L${sx.toFixed(1)} ${yB.toFixed(1)}L${xr.toFixed(1)} ${yB.toFixed(1)}L${xr.toFixed(1)} ${gy.toFixed(1)}L${gx.toFixed(1)} ${gy.toFixed(1)}`);
        guiaPunto.setAttribute("cx", gx.toFixed(1)); guiaPunto.setAttribute("cy", gy.toFixed(1));
        guia.style.opacity = (limitar(fuerza) * limitar(EK[n] * 1.5)).toFixed(3);
      }
    } else guia.style.opacity = "0";

    if (mov || intro < 1 || sigue || arrastrando || Math.abs(girY) > 0.05 || Math.abs(girP) > 0.05) pedir();
  }

  /* ---------- bucle y entrada ---------- */
  let pedido = 0, visible = true;
  const activo = () => listo && visible && !document.hidden;
  function pedir() { if (!pedido && activo()) pedido = requestAnimationFrame(cuadro); }
  ventana.appendChild(lienzo);
  ventana.appendChild(capa);

  let px = 0, py = 0, x0 = 0, y0 = 0;
  lienzo.addEventListener("pointerleave", (ev) => { if (raton && ev.pointerType === "mouse") { raton = null; pedir(); } });
  lienzo.addEventListener("pointerdown", (ev) => { x0 = px = ev.clientX; y0 = py = ev.clientY; clearTimeout(toque); arrastrando = true; raton = null; try { lienzo.setPointerCapture(ev.pointerId); } catch (e) { /* un puntero que ya no existe: se gira igual */ } pedir(); });
  lienzo.addEventListener("pointermove", (ev) => {
    if (!arrastrando) {
      if (ev.pointerType === "mouse") { const r = lienzo.getBoundingClientRect(); raton = [ev.clientX - r.left, ev.clientY - r.top]; pedir(); }
      return;
    }
    girY -= (ev.clientX - px) * 0.3; if (ev.pointerType === "mouse") girP += (ev.clientY - py) * 0.2;
    girY = Math.max(-160, Math.min(160, girY)); girP = Math.max(-25, Math.min(45, girP));
    px = ev.clientX; py = ev.clientY; pedir();
  });
  const abrir = (p) => { const a = document.querySelector(`a[data-visor][href$="${p.visor}.webp"]`); if (a) a.click(); };
  lienzo.addEventListener("pointerup", (ev) => {
    arrastrando = false;
    const quieto = Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6;
    if (!quieto) return;
    if (ev.pointerType === "mouse") { if (sobreP && sobreP.visor) abrir(sobreP); return; }
    // con el dedo: el primer toque nombra la pieza; el segundo, sobre la misma pantalla, abre la captura
    const r = lienzo.getBoundingClientRect(), antes = sobreP;
    raton = [ev.clientX - r.left, ev.clientY - r.top]; pedir();
    requestAnimationFrame(() => requestAnimationFrame(() => { if (antes && antes === sobreP && antes.visor) abrir(antes); }));
    toque = setTimeout(() => { raton = null; pedir(); }, 2400);
  });
  lienzo.addEventListener("pointercancel", () => { arrastrando = false; });

  addEventListener("scroll", pedir, { passive: true });
  addEventListener("resize", () => { medir(); pedir(); });
  document.addEventListener("visibilitychange", pedir);
  if (window.ResizeObserver) new ResizeObserver(() => { medir(); pedir(); }).observe(ventana);
  if (window.IntersectionObserver) new IntersectionObserver((es) => { visible = es[0].isIntersecting; pedir(); }).observe(escena);

  // marcas de zona en el marco: números arriba, letras al lado
  const marcas = document.createElement("div");
  marcas.className = "plano__marco";
  for (let i = 0; i < 6; i++) { const s = document.createElement("span"); s.textContent = String(i + 1); s.style.left = ((i + 0.5) / 6 * 100).toFixed(2) + "%"; marcas.appendChild(s); }
  ["A", "B", "C", "D"].forEach((l, i) => { const s = document.createElement("span"); s.className = "plano__marco-l"; s.textContent = l; s.style.top = ((i + 0.5) / 4 * 100).toFixed(2) + "%"; marcas.appendChild(s); });
  escena.prepend(marcas);

  // las láminas entran al asomar
  if (!reducir && window.IntersectionObserver) {
    html.classList.add("plano-anima");
    const io = new IntersectionObserver((es) => es.forEach((x) => { if (x.isIntersecting) { x.target.classList.add("lamina--vista"); io.unobserve(x.target); } }), { rootMargin: "0px 0px -14% 0px" });
    paradas.forEach((p) => io.observe(p));
  }

  medir();
  if (!arrancar()) { sin3d(); return; }
  html.classList.add("plano-3d");
  pedir();
})();
