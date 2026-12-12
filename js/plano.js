/*
 * Fotografía: el plano técnico de una réflex.
 *
 * Una cámara en sección, a tinta y con rayado de corte, dibujada a escala (registro de 46,5 mm de la
 * montura F y sensor DX de 15,7 mm de alto; la pantalla de enfoque queda a la misma distancia del espejo
 * que el sensor, y el pentaprisma refleja de verdad a 22,5°). El plano se divide en figuras: cada lámina
 * de fotos encuadra su parte de la cámara (óptica, visor, obturador, diafragma), los rayos de luz entran
 * desde lo que se fotografía, la pieza que trabaja se marca en rojo y una línea guía la une con la lámina.
 * Al final la cámara se despieza y queda la lista de piezas.
 */
(() => {
  "use strict";
  const plano = document.querySelector(".plano");
  const svg = plano && plano.querySelector(".plano__dibujo");
  if (!svg) return;
  const html = document.documentElement;
  const NS = "http://www.w3.org/2000/svg";
  const reducir = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ancho = matchMedia("(min-width: 900px)");
  const EJE = 360;

  const el = (tag, at, padre = svg) => {
    const e = document.createElementNS(NS, tag);
    for (const k in at) e.setAttribute(k, at[k]);
    padre.appendChild(e);
    return e;
  };
  const g = (clase, padre) => el("g", clase ? { class: clase } : {}, padre);
  const texto = (x, y, t, clase, padre, ancla = "start") => { const e = el("text", { x, y, class: "plano__texto " + (clase || ""), "text-anchor": ancla }, padre); e.textContent = t; return e; };
  // un trazo que se dibuja al entrar (pathLength = 1 para animarlo sin medirlo)
  const trazo = (d, padre, clase = "plano__trazo") => el("path", { d, class: clase, pathLength: 1 }, padre);
  // raya y punto: sin pathLength, que rompería el discontinuo
  const rayaEje = (d, padre, fino) => el("path", { d, class: "plano__eje" + (fino ? " plano__eje--fino" : "") }, padre);
  const caja = (x, y, w, h, clase, padre, rx) => el("rect", Object.assign({ x, y, width: w, height: h, class: clase, pathLength: 1 }, rx ? { rx } : {}), padre);
  const suave = (t) => t * t * (3 - 2 * t);
  const limitar = (t) => Math.min(1, Math.max(0, t));
  const mezclar = (a, b, t) => a + (b - a) * t;

  // ---- definiciones: rayados de corte y puntas de cota (se reescalan con el aumento) ----
  const defs = el("defs", {});
  const rayado = (id, paso, angulo) => {
    const p = el("pattern", { id, width: paso, height: paso, patternUnits: "userSpaceOnUse" }, defs);
    el("line", { x1: 0, y1: 0, x2: 0, y2: paso, class: "plano__rayado" }, p);
    return { p, angulo };
  };
  const RAYADOS = [rayado("pl-rayado", 6, 45), rayado("pl-rayado-fino", 3.2, -45), rayado("pl-rayado-goma", 3.4, 0)];
  const punta = el("marker", { id: "pl-punta", viewBox: "0 0 10 10", refX: 10, refY: 5, markerUnits: "userSpaceOnUse", markerWidth: 9, markerHeight: 9, orient: "auto-start-reverse" }, defs);
  el("path", { d: "M0 2 10 5 0 8z", class: "plano__punta" }, punta);

  // ---- piezas de dibujo ----
  // marca de vidrio: tres rayitas en diagonal, como en los planos de óptica
  const marcaVidrio = (x, y, padre) => trazo(`M${x - 5} ${y + 5}l5-10M${x - 1} ${y + 5}l5-10M${x + 3} ${y + 5}l5-10`, padre, "plano__fino plano__fino--tenue");
  // una lente en sección: cara izquierda en x, media altura h, grosor en el borde t;
  // bi / bd: cuánto se abomban las caras (positivo hacia fuera, negativo hacia dentro)
  const lente = (x, h, t, bi, bd, padre, yc = EJE, marca = true) => {
    const e = el("path", { d: `M${x} ${yc - h}Q${x - 2 * bi} ${yc} ${x} ${yc + h}L${x + t} ${yc + h}Q${x + t + 2 * bd} ${yc} ${x + t} ${yc - h}Z`, class: "plano__vidrio", pathLength: 1 }, padre);
    if (marca) marcaVidrio(x + t / 2 + (bd - bi) / 2, yc + h * 0.56, padre);
    return e;
  };
  // un tramo de tubo: dos paredes cortadas, arriba y abajo del eje
  const tubo = (x0, x1, r0, r1, padre, clase = "plano__corte") => {
    caja(x0, EJE - r1, x1 - x0, r1 - r0, clase, padre);
    caja(x0, EJE + r0, x1 - x0, r1 - r0, clase, padre);
  };
  // rosca en sección: dientes de sierra entre dos radios (el helicoide del enfoque)
  const rosca = (x0, x1, r0, r1, padre, paso = 2.5) => {
    let d = "";
    for (const sg of [-1, 1]) {
      d += `M${x0} ${EJE + sg * r0}`;
      let alto = true;
      for (let x = x0 + paso; x <= x1 + 0.01; x += paso) { d += `L${x} ${EJE + sg * (alto ? r1 : r0)}`; alto = !alto; }
    }
    trazo(d, padre, "plano__fino");
  };
  // diafragmas de luz: aletas finas hacia dentro para matar reflejos
  const aletas = (x0, x1, r0, r1, padre) => {
    let d = "";
    for (let x = x0; x <= x1; x += 6) d += `M${x} ${EJE - r1}v${r1 - r0}M${x} ${EJE + r0}v${r1 - r0}`;
    trazo(d, padre, "plano__fino");
  };
  // arista oculta: lo que queda detrás del plano de corte, a trazos
  const oculta = (d, padre) => el("path", { d, class: "plano__oculta" }, padre);
  // una rueda dentada: contorno, círculo primitivo a raya y punto, cubo y ejes
  const rueda = (x, y, r, padre) => {
    el("circle", { cx: x, cy: y, r, class: "plano__trazo plano__trazo--papel", pathLength: 1 }, padre);
    el("circle", { cx: x, cy: y, r: r - 2.2, class: "plano__primitivo" }, padre);
    el("circle", { cx: x, cy: y, r: 1.5, class: "plano__fino", pathLength: 1 }, padre);
    trazo(`M${x - r - 2.5} ${y}h${2 * r + 5}M${x} ${y - r - 2.5}v${2 * r + 5}`, padre, "plano__fino plano__fino--tenue");
  };
  // un rótulo pequeño con su línea de referencia, que acaba en un punto sobre la pieza
  const rotulo = (x, y, t, guia, padre, ancla = "middle") => {
    if (guia) { trazo(`M${guia[0]} ${guia[1]}L${guia[2]} ${guia[3]}`, padre, "plano__fino"); el("circle", { cx: guia[2], cy: guia[3], r: 1.3, class: "plano__punto" }, padre); }
    return texto(x, y, t, "plano__texto--menor", padre, ancla);
  };
  // etiquetas que miden lo mismo en pantalla (símbolos de tolerancia, referencias): se reescalan en cada fotograma
  const ETQS = [];
  const etiqueta = (x, y, padre) => { const e = g("plano__etq", padre); ETQS.push([e, x, y]); return e; };
  const tornillo = (x, y, padre) => { el("circle", { cx: x, cy: y, r: 3, class: "plano__fino plano__fino--papel", pathLength: 1 }, padre); trazo(`M${x - 2} ${y - 2}l4 4`, padre, "plano__fino"); };

  // eje óptico: raya y punto, de lado a lado
  const capaEje = g("plano__capa-eje");
  rayaEje(`M8 ${EJE}H992`, capaEje);
  const rotuloEje = texto(14, EJE - 9, "EJE ÓPTICO", "plano__texto--menor", capaEje);
  texto(24, 104, "SECCIÓN A–A", "plano__texto--vista", capaEje);

  // lo que se fotografía: entra por la izquierda
  const capaSujetos = g("plano__sujetos");
  const sujeto = (dibujar) => { const s = g("plano__sujeto", capaSujetos); dibujar(s); return s; };
  const sujetos = [
    // una persona de busto
    sujeto((s) => {
      // de perfil, mirando al objetivo: la cámara está en sección lateral y el retratado también
      // el pelo, rayado como cualquier otro material del plano
      el("path", { d: "M72 350C66 340 64 326 66 312C60 286 74 262 100 262C113 262 121 267 124.5 276C116 271 106 274 102 284C99 293 101 303 95 309C90 314 86 322 85 334C83 343 78 349 72 350Z", fill: "url(#pl-rayado-fino)", class: "plano__rayado" }, s);
      // cráneo, frente, nariz, labios, mentón y cuello
      trazo("M72 352C66 340 64 326 66 312C60 286 74 262 100 262C114 262 122 268 125 278Q126.8 284 125.6 289.5Q130 297 135 303Q134.4 306.8 129.2 307.2Q132 309.6 131 312.6L128.6 314.6Q131.4 316.6 130 320Q127.6 322.4 129.4 326Q131.4 334.5 120.5 338L108 336C106 342 106 350 108 358", s);
      // pecho y espalda, hasta la línea de rotura
      trazo("M108 358C122 366 148 380 154 408L156 440M72 352C70 362 52 368 46 392L42 440", s);
      // línea de rotura: el busto sigue, el plano no
      trazo("M34 440H86l5-9 9 18 5-9H164", s, "plano__fino");
      // nacimiento del pelo, oreja, ojo, mandíbula, cuello de la camiseta y hombro
      trazo("M124.5 276C116 271 106 274 102 284C99 293 101 303 95 309C90 314 86 322 85 334M93 296C87 294 85 303 89 309C91 312 94 311 95 309M114 289.5q4-3 8 0M118.2 290.2v2.6M92 320C98 329 106 334 116 337.5M70 357Q90 373 110 360M66 440C64 412 72 392 88 384", s, "plano__fino");
      // los dos puntos del sujeto de los que salen los rayos
      for (const [x, y, t] of [[127, 290, "A"], [155.5, 428, "B"]]) {
        trazo(`M${x - 5} ${y}h10M${x} ${y - 5}v10`, s, "plano__fino");
        texto(x + 9, y - 8, t, "plano__texto--menor", s);
      }
    }),
    // una camiseta
    sujeto((s) => {
      trazo("M62 296l-38 20 14 34 20-8v84h96v-84l20 8 14-34-38-20q-12 16-44 16q-32 0-44-16z", s);
      trazo("M84 312q22 10 44 0M58 420h96M30 322l14 26M182 322l-14 26", s, "plano__fino");
    }),
    // un balón de baloncesto
    sujeto((s) => {
      el("circle", { cx: 108, cy: EJE, r: 54, class: "plano__trazo", pathLength: 1 }, s);
      trazo(`M54 ${EJE}h108M108 ${EJE - 54}v108M70 ${EJE - 38}q24 38 0 76M146 ${EJE - 38}q-24 38 0 76`, s, "plano__fino");
    }),
    // unas montañas en curvas de nivel (las de la portada, de lejos)
    sujeto((s) => {
      trazo(`M14 ${EJE + 44}L52 ${EJE - 26}L74 ${EJE - 4}L104 ${EJE - 66}L132 ${EJE - 20}L150 ${EJE - 38}L188 ${EJE + 44}`, s);
      trazo(`M34 ${EJE + 44}L56 ${EJE + 2}L76 ${EJE + 18}L104 ${EJE - 34}L128 ${EJE + 8}L148 ${EJE - 8}L172 ${EJE + 44}M60 ${EJE + 44}L80 ${EJE + 30}L104 ${EJE - 4}L124 ${EJE + 28}L144 ${EJE + 22}L158 ${EJE + 44}M86 ${EJE + 44}L104 ${EJE + 22}L122 ${EJE + 44}`, s, "plano__fino");
      el("circle", { cx: 162, cy: EJE - 96, r: 9, class: "plano__fino", pathLength: 1 }, s);
      trazo(`M4 ${EJE + 44}H196`, s, "plano__fino");
    }),
  ];

  // =====================================================================================
  // la cámara
  // =====================================================================================
  const capaPiezas = g("plano__piezas");

  // ---- cuerpo: silueta rayada y, encima, el hueco interior en blanco; quedan las paredes cortadas ----
  const cuerpo = g("plano__cuerpo", capaPiezas);
  trazo("M566 250V236H584L592 192L614 162L644 154H710L734 168L746 226H874V486Q874 506 854 506H586Q566 506 566 486Z", cuerpo, "plano__corte");
  el("path", { d: "M564.5 264H592L600 214L618 188L644 174H704L722 186L734 236H875V258H850V476H564.5Z", class: "plano__hueco" }, cuerpo);
  trazo("M566 264H592L600 214L618 188L644 174H704L722 186L734 236H874M874 258H850V476H566", cuerpo);
  // bancada bajo la caja del espejo, con el módulo de enfoque dentro
  caja(578, 446, 150, 30, "plano__corte", cuerpo);
  caja(672, 450, 52, 22, "plano__trazo plano__trazo--papel", cuerpo);
  el("ellipse", { cx: 697.6, cy: 455, rx: 11, ry: 3.2, class: "plano__vidrio", pathLength: 1 }, cuerpo);
  trazo("M685 467h25", cuerpo, "plano__espejo plano__espejo--fino");
  // bayoneta del cuerpo
  caja(560, 254, 12, 18, "plano__corte", cuerpo);
  caja(560, 448, 12, 18, "plano__corte", cuerpo);
  // rosca del trípode, con su eje
  el("rect", { x: 694, y: 482, width: 24, height: 25, class: "plano__hueco" }, cuerpo);
  trazo("M694 506V482l3 3-3 3 3 3-3 3 3 3-3 3 3 3-3 3M718 506V482l-3 3 3 3-3 3 3 3-3 3 3 3-3 3 3 3M694 482h24", cuerpo, "plano__fino");
  rayaEje("M706 468V522", cuerpo, true);
  // zapata, dial de modos, disparador y botón
  trazo("M656 154v-7h40v7M662 147v-4h28v4", cuerpo);
  caja(786, 212, 34, 14, "plano__trazo plano__trazo--papel", cuerpo, 2);
  trazo("M790 212v14M794 212v14M798 212v14M802 212v14M806 212v14M810 212v14M814 212v14", cuerpo, "plano__fino");
  trazo("M832 226v-6q8-4 16 0v6", cuerpo);
  // tornillos y botones traseros
  tornillo(862, 244, cuerpo); tornillo(862, 492, cuerpo); tornillo(590, 492, cuerpo);
  trazo("M874 466h5v10h-5M874 484h5v8h-5", cuerpo, "plano__fino");
  // ocular de goma
  trazo("M874 226h9q9 0 9 9M892 259q0 9-9 9h-9", cuerpo);
  // fotómetro: mira la pantalla de enfoque a través del prisma, por encima del ocular
  el("ellipse", { cx: 721, cy: 224, rx: 1.8, ry: 5, class: "plano__vidrio", pathLength: 1 }, cuerpo);
  caja(724.4, 218, 3.4, 12, "plano__sensor", cuerpo);
  trazo("M718.6 217h9.4M718.6 231h11", cuerpo, "plano__fino");
  // tope del espejo y muelle de retorno junto a la bisagra
  el("circle", { cx: 628.4, cy: 402.6, r: 2.6, class: "plano__fino plano__fino--papel", pathLength: 1 }, cuerpo);
  trazo("M710 321l5-4-3.4-2.6 5-4-3.4-2.6 5-4-3.4-2.6 4.2-3.4", cuerpo, "plano__fino");
  el("circle", { cx: 720.4, cy: 293.4, r: 1.6, class: "plano__fino plano__fino--papel", pathLength: 1 }, cuerpo);
  // suelo de la caja del espejo: estrías que matan los reflejos
  { let d = "M584 446"; for (let x = 584; x < 664; x += 5) d += "l2.5-3.6 2.5 3.6"; trazo(d, cuerpo, "plano__fino"); }
  // contactos del cuerpo, frente a los del objetivo
  caja(558.4, 422, 7.6, 20, "plano__trazo plano__trazo--papel", cuerpo);
  trazo("M558.4 426h-1.6M558.4 432h-1.6M558.4 438h-1.6", cuerpo, "plano__fino");
  // enganche de la correa, taco de goma de la base y tapa de la batería
  trazo("M853 226v-6h8v6", cuerpo);
  el("circle", { cx: 857, cy: 213.6, r: 5.4, class: "plano__fino", pathLength: 1 }, cuerpo);
  caja(604, 506.6, 70, 3.4, "plano__goma", cuerpo);
  trazo("M800 506v-4h44v4", cuerpo, "plano__fino");
  el("circle", { cx: 846.4, cy: 501.4, r: 1.8, class: "plano__fino plano__fino--papel", pathLength: 1 }, cuerpo);
  // contacto central de la zapata
  trazo("M676 147v3.4M668 150.4h16", cuerpo, "plano__fino");
  // marca del plano focal (el círculo con la raya que llevan las cámaras encima)
  el("circle", { cx: 753, cy: 208, r: 6, class: "plano__fino", pathLength: 1 }, cuerpo);
  trazo("M743 208h20", cuerpo, "plano__fino");

  // ---- visor: pantalla de enfoque con su lente condensadora, y el pentaprisma encima ----
  // la pantalla está a 81 del espejo, lo mismo que el sensor: por eso lo que se ve en ella está a foco
  const pantallaEnfoque = g("", capaPiezas);
  caja(636, 277, 72, 4, "plano__vidrio", pantallaEnfoque);
  caja(629, 274, 7, 9, "plano__corte", pantallaEnfoque);   // marco que sujeta la pantalla
  caja(708, 274, 7, 9, "plano__corte", pantallaEnfoque);
  trazo("M638 275H706Q672 264 638 275Z", pantallaEnfoque, "plano__vidrio");
  // techo a 22,5° y cara frontal a 67,5°: dos reflejos y la imagen sale derecha por detrás
  const TECHO = (x) => 196 + 0.4142 * (x - 672);
  const CARA = (x1, y1) => { const s = (x1 - 621 - 0.4142 * (y1 - 247)) / 1.4142; return [x1 - s, y1 + s]; };
  const prisma = g("", capaPiezas);
  trazo("M628 264H716V214.2L644 184.4L609 218Z", prisma, "plano__vidrio");
  marcaVidrio(694, 244, prisma);
  // plateado del techo y de la cara frontal: una segunda línea por dentro, como se dibuja un espejado
  trazo("M714 216.8L645.6 188.4L612.4 220", prisma, "plano__fino plano__fino--tenue");
  // ocular: dos lentes en el canal del visor
  const ocular = g("", capaPiezas);
  lente(770, 10, 5, 2, 2, ocular, 247, false);
  lente(812, 10, 4, -1.5, 2.5, ocular, 247, false);
  trazo("M764 236v-3h58v3M764 258v3h58v-3", ocular, "plano__fino");

  // ---- espejo: gira sobre su bisagra de arriba; detrás lleva el espejo secundario del enfoque ----
  const BISAGRA = [706, 326], L_ESPEJO = 100, CRUCE = [672, EJE];
  // en línea de trazo y dos puntos, la otra posición del espejo y el arco que recorre al subir
  const fantasma = g("plano__fantasmas", capaPiezas);
  el("line", { x1: BISAGRA[0], y1: BISAGRA[1], x2: (BISAGRA[0] - L_ESPEJO * Math.SQRT1_2).toFixed(1), y2: (BISAGRA[1] + L_ESPEJO * Math.SQRT1_2).toFixed(1), class: "plano__fantasma" }, fantasma);
  el("path", { d: "M650.8 381.2A78 78 0 0 1 629.2 312.5", class: "plano__cota", "marker-end": "url(#pl-punta)" }, fantasma);
  const gEspejo = g("", capaPiezas);
  const espejo2 = el("line", { class: "plano__espejo plano__espejo--fino" }, gEspejo);
  const espejo = el("line", { class: "plano__espejo" }, gEspejo);
  el("circle", { cx: BISAGRA[0], cy: BISAGRA[1], r: 3.2, class: "plano__trazo plano__trazo--papel" }, gEspejo);
  const angulo = g("plano__angulo", capaPiezas);
  trazo("M642 360A30 30 0 0 0 650.8 381.2", angulo, "plano__cota");
  texto(631, 378, "45°", "plano__texto--menor", angulo, "end");
  // rótulos que solo caben con el visor ampliado, y el eje por el que sube el prisma en el despiece
  const rotulosVisor = g("plano__rotulos-visor", capaPiezas);
  texto(630, 283, "PANTALLA", "plano__texto--menor", rotulosVisor, "end");
  texto(793, 279, "OCULAR", "plano__texto--menor", rotulosVisor, "middle");
  rotulo(660, 436, "MÓDULO AF", [663, 438, 678, 456], rotulosVisor, "end");
  rotulo(744, 186, "FOTÓMETRO", [742, 190, 726, 216], rotulosVisor, "start");
  const ejeDespiece = rayaEje("M672 150V226", capaPiezas, true);

  // ---- obturador de plano focal: marco y láminas que se solapan ----
  const obturador = g("", capaPiezas);
  caja(726, 284, 20, 30, "plano__trazo plano__trazo--papel", obturador);   // caja donde se recogen las láminas
  caja(728, 406, 16, 16, "plano__corte", obturador);
  trazo("M726 314h20", obturador);
  const rotuloObt = texto(742, 276, "1/1000 s", "plano__texto--menor", obturador, "middle");
  const laminas = Array.from({ length: 5 }, () => el("rect", { class: "plano__cortinilla" }, obturador));
  // motor de carga y tren de engranajes que tensa las láminas
  trazo("M736 422v18", obturador, "plano__fino");
  rueda(746, 452, 12, obturador);
  el("circle", { cx: 746, cy: 452, r: 4.6, class: "plano__fino", pathLength: 1 }, obturador);
  rueda(768, 456, 8, obturador);
  rueda(780.6, 445.4, 5, obturador);
  const rotulosObt = g("plano__rotulos-obt", capaPiezas);
  rotulo(729, 438, "MOTOR DE CARGA", [730.4, 439, 736, 445], rotulosObt, "end");

  // ---- sensor: filtro de paso bajo, sensor DX, soporte y placa con sus integrados ----
  const filtro = g("", capaPiezas);
  caja(746, 324, 4, 72, "plano__vidrio", filtro);
  const sensor = g("", capaPiezas);
  caja(753, 328, 7, 64, "plano__sensor", sensor);
  trazo("M760 318h7v84h-7zM771 288h5v144h-5z", sensor, "plano__trazo plano__trazo--papel");
  trazo("M776 300h8v18h-8zM776 338h10v34h-10zM776 392h8v16h-8z", sensor, "plano__trazo plano__trazo--papel");
  trazo("M767 330h4M767 360h4M767 390h4M778 344h6M778 350h6M778 356h6M778 362h6", sensor, "plano__fino");
  // cota del alto del sensor (formato DX)
  const cotaSensor = g("plano__cota-sensor", sensor);
  trazo("M790 328H818M790 392H818", cotaSensor, "plano__fino");
  el("path", { d: "M812 328V392", class: "plano__cota", "marker-start": "url(#pl-punta)", "marker-end": "url(#pl-punta)", pathLength: 1 }, cotaSensor);
  el("text", { x: 828, y: 360, class: "plano__texto plano__texto--menor", "text-anchor": "middle", transform: "rotate(-90 828 360)" }, cotaSensor).textContent = "15,7";

  // ---- electrónica de la cámara trasera: placa principal, cinta flexible y, detrás del corte, tarjeta y batería ----
  const electronica = g("plano__electronica", capaPiezas);
  caja(842, 272, 4, 192, "plano__trazo plano__trazo--papel", electronica);
  trazo("M836 284h6v14h-6zM837 304h5v10h-5zM836 396h6v10h-6z", electronica, "plano__trazo plano__trazo--papel");
  trazo("M773.5 288V270Q773.5 265 778.5 265H837Q842 265 842 271M775.6 288V271Q775.6 267.2 779 267.2H836Q839.8 267.2 839.8 271", electronica, "plano__fino");
  oculta("M800 284h26l6 6v34h-32zM804 288v8M808 288v8M812 288v8M816 288v8M820 288v8", electronica);
  oculta("M796 410h38v56h-38zM806 410v-3.4h18v3.4M811 420h8M815 416v8M811 456h8", electronica);
  rotulo(816, 313, "SD", null, rotulosObt);
  rotulo(815, 443, "BATERÍA", null, rotulosObt);

  // ---- pantalla trasera, con su bisagra ----
  const pantalla = g("", capaPiezas);
  caja(876, 284, 10, 170, "plano__trazo plano__trazo--papel", pantalla, 2);
  trazo("M880 288v162", pantalla, "plano__fino");
  el("circle", { cx: 881, cy: 461, r: 3, class: "plano__fino plano__fino--papel", pathLength: 1 }, pantalla);

  // ---- el objetivo, por grupos: cada lente va en su asiento y cada grupo en su tramo de tubo ----
  const frontal = g("", capaPiezas);
  tubo(192, 204, 110, 126, frontal);                       // rosca de filtros y bayoneta del parasol
  rosca(192, 204, 110, 107.6, frontal, 2);
  tubo(204, 300, 108, 120, frontal);
  tubo(206, 212, 100, 108, frontal);                       // aro de retención
  tubo(226, 246, 102, 108, frontal);                       // separador
  tubo(246, 300, 100, 108, frontal);                       // camisa interior
  caja(214, EJE - 127, 76, 7, "plano__goma", frontal);
  caja(214, EJE + 120, 76, 7, "plano__goma", frontal);
  lente(212, 108, 14, 10, 4, frontal);
  lente(248, 100, 10, 6, -8, frontal);
  aletas(268, 296, 90, 100, frontal);

  const medio = g("", capaPiezas);
  tubo(302, 368, 110, 118, medio);                         // camisa exterior
  rosca(306, 364, 104, 110, medio);                        // helicoide del enfoque
  caja(318, EJE - 126, 38, 8, "plano__trazo plano__trazo--papel", medio);   // ventana de la escala de distancias
  trazo(`M324 ${EJE - 126}v3.6M330 ${EJE - 126}v2.4M337 ${EJE - 126}v3.6M344 ${EJE - 126}v2.4M350 ${EJE - 126}v3.6`, medio, "plano__fino");
  tubo(306, 364, 92, 104, medio);
  lente(316, 92, 10, 8, -4, medio);                        // doblete pegado
  lente(326, 92, 12, 4, 8, medio, EJE, false);
  lente(346, 92, 14, -5, -3, medio, EJE, false);

  const diafragma = g("", capaPiezas);
  tubo(372, 400, 86, 118, diafragma);
  const laminillaA = el("rect", { x: 382, width: 8, class: "plano__laminilla" }, diafragma);
  const laminillaB = el("rect", { x: 382, width: 8, class: "plano__laminilla" }, diafragma);
  trazo(`M386 ${EJE + 118}v9h14`, diafragma, "plano__fino");    // palanca del diafragma
  // ejes de las laminillas y aro que las mueve
  for (const sg of [-1, 1]) { el("circle", { cx: 378, cy: EJE + sg * 109, r: 1.8, class: "plano__fino plano__fino--papel", pathLength: 1 }, diafragma); el("circle", { cx: 394, cy: EJE + sg * 95, r: 1.8, class: "plano__fino plano__fino--papel", pathLength: 1 }, diafragma); }

  const trasero = g("", capaPiezas);
  trazo(`M404 ${EJE - 118}H410L428 ${EJE - 88}H404Z`, trasero, "plano__corte");   // el tubo se estrecha
  trazo(`M404 ${EJE + 118}H410L428 ${EJE + 88}H404Z`, trasero, "plano__corte");
  tubo(404, 556, 74, 88, trasero);
  tubo(412, 440, 66, 74, trasero);                         // asientos
  tubo(454, 476, 62, 74, trasero);
  tubo(502, 522, 56, 74, trasero);
  caja(432, EJE - 95, 72, 7, "plano__goma", trasero);
  caja(432, EJE + 88, 72, 7, "plano__goma", trasero);
  lente(416, 66, 10, 7, -3, trasero);                      // doblete pegado
  lente(426, 66, 10, 3, 6, trasero, EJE, false);
  lente(458, 62, 14, 8, -4, trasero);
  lente(506, 56, 12, 4, 8, trasero);
  aletas(482, 496, 62, 74, trasero);
  aletas(528, 546, 60, 74, trasero);
  caja(548, EJE - 108, 12, 20, "plano__corte", trasero);   // bayoneta
  caja(548, EJE + 88, 12, 20, "plano__corte", trasero);
  trazo(`M512 ${EJE - 88}v-6h22v6`, trasero);               // conmutador de enfoque
  trazo(`M551 ${EJE + 66}h6M551 ${EJE + 72}h6M551 ${EJE + 78}h6`, trasero, "plano__fino");   // contactos
  // motor de enfoque, con su piñón hacia el helicoide
  caja(508, EJE + 88, 34, 13, "plano__trazo plano__trazo--papel", trasero);
  el("circle", { cx: 525, cy: EJE + 94.5, r: 4.4, class: "plano__fino", pathLength: 1 }, trasero);
  trazo(`M512 ${EJE + 91}v7M516 ${EJE + 91}v7M534 ${EJE + 91}v7M538 ${EJE + 91}v7M508 ${EJE + 94.5}h-5`, trasero, "plano__fino");
  // rótulos de la óptica: solo caben con el objetivo ampliado
  const rotulosOptica = g("plano__rotulos-optica", capaPiezas);
  rotulo(335, 513, "HELICOIDE", [335, 501, 335, 467], rotulosOptica);
  rotulo(250, 531, "ANILLO DE ENFOQUE", [250, 519, 250, 484], rotulosOptica);
  rotulo(525, 513, "MOTOR AF", [525, 501, 525, 455], rotulosOptica);
  rotulo(188, 223, "ROSCA DE FILTRO", [190, 227, 197.6, 250.6], rotulosOptica, "end");
  rotulo(337, 227, "ESCALA DE DISTANCIAS", null, rotulosOptica);

  // el ojo que mira por el visor
  const ojo = g("plano__ojo", capaPiezas);
  trazo("M908 247q22-18 46 0q-24 18-46 0z", ojo);
  el("circle", { cx: 930, cy: 247, r: 6, class: "plano__trazo plano__trazo--relleno" }, ojo);
  trazo("M910 232q20-14 42 0", ojo, "plano__fino");

  // ---- rayos de luz, por encima de la cámara (se calculan en cada fotograma) ----
  const capaRayos = g("plano__rayos");
  // los tres primeros salen del punto A; los del punto B, más finos, para que el haz principal se lea
  const rayosS = Array.from({ length: 6 }, (_, k) => el("path", { class: k < 3 ? "plano__rayo" : "plano__rayo plano__rayo--fino" }, capaRayos));
  // puntos del sujeto de los que salen los rayos: persona, camiseta y balón
  const PUNTOS = [[[127, 290], [155.5, 428]], [[154, 300], [154, 420]], [[146.2, EJE - 38], [146.2, EJE + 38]]];
  const rayosV = Array.from({ length: 6 }, () => el("path", { class: "plano__rayo" }, capaRayos));
  const rayosP = Array.from({ length: 5 }, () => el("path", { class: "plano__rayo" }, capaRayos));
  const rayoAF = el("path", { class: "plano__rayo plano__rayo--fino" }, capaRayos);

  // ---- vista frontal del objetivo: el diafragma visto de frente, con la línea de corte A–A ----
  const VF = [230, 752];
  const frente = g("plano__frente");
  texto(24, 602, "VISTA FRONTAL", "plano__texto--vista", frente);
  {
    const [cx, cy] = VF;
    let d = "";
    for (let k = 0; k < 90; k++) { const a = (k / 90) * Math.PI * 2; d += `M${(cx + 113 * Math.cos(a)).toFixed(1)} ${(cy + 113 * Math.sin(a)).toFixed(1)}L${(cx + 119 * Math.cos(a)).toFixed(1)} ${(cy + 119 * Math.sin(a)).toFixed(1)}`; }
    trazo(d, frente, "plano__fino");
    el("circle", { cx, cy, r: 119, class: "plano__fino", pathLength: 1 }, frente);
    el("circle", { cx, cy, r: 112, class: "plano__corte", pathLength: 1 }, frente);
    el("circle", { cx, cy, r: 100, class: "plano__vidrio", pathLength: 1 }, frente);
    el("circle", { cx, cy, r: 93, class: "plano__fino", pathLength: 1 }, frente);
    el("circle", { cx, cy, r: 86, class: "plano__trazo", pathLength: 1 }, frente);
    rayaEje(`M${cx - 134} ${cy}H${cx + 134}`, frente, true);
    rayaEje(`M${cx} ${cy - 136}V${cy + 136}`, frente);
    el("path", { d: `M${cx - 4} ${cy - 136}h-24M${cx - 4} ${cy + 136}h-24`, class: "plano__cota", "marker-end": "url(#pl-punta)", pathLength: 1 }, frente);
    texto(cx - 42, cy - 131, "A", "plano__texto--vista", frente, "middle");
    texto(cx - 42, cy + 141, "A", "plano__texto--vista", frente, "middle");
    // uñas de la bayoneta del parasol, tornillos del aro frontal y conmutador de enfoque
    let u = "";
    for (const a0 of [40, 160, 280]) { const p = (a) => `${(cx + 122.5 * Math.cos(a * Math.PI / 180)).toFixed(1)} ${(cy + 122.5 * Math.sin(a * Math.PI / 180)).toFixed(1)}`; u += `M${p(a0)}A122.5 122.5 0 0 1 ${p(a0 + 26)}`; }
    trazo(u, frente, "plano__espejo plano__espejo--fino");
    for (const a of [80, 200, 320]) tornillo(cx + 106 * Math.cos(a * Math.PI / 180), cy + 106 * Math.sin(a * Math.PI / 180), frente);
    caja(cx + 117, cy - 13, 9, 26, "plano__trazo plano__trazo--papel", frente, 2);
    trazo(`M${cx + 119.6} ${cy - 4}h4M${cx + 119.6} ${cy}h4M${cx + 119.6} ${cy + 4}h4`, frente, "plano__fino");
    // rosca de filtros, acotada con su línea de referencia
    trazo(`M${(cx - 70.7).toFixed(1)} ${(cy + 70.7).toFixed(1)}L${cx - 96} ${cy + 114}H${cx - 204}`, frente, "plano__fino");
    el("circle", { cx: (cx - 70.7).toFixed(1), cy: (cy + 70.7).toFixed(1), r: 1.3, class: "plano__punto" }, frente);
    texto(cx - 204, cy + 108, "M52 × 0,75", "plano__texto--menor", frente);
  }
  const gIris = g("", frente);
  const iris = el("path", { class: "plano__iris" }, gIris);
  const irisHojas = el("path", { class: "plano__fino" }, gIris);
  // reflejos del vidrio, por encima del iris
  trazo(`M${VF[0] - 68} ${VF[1] - 30}A74 74 0 0 1 ${VF[0] - 30} ${VF[1] - 68}M${VF[0] + 56} ${VF[1] + 36}A66 66 0 0 1 ${VF[0] + 36} ${VF[1] + 56}`, frente, "plano__fino plano__fino--tenue");
  const rotuloF = texto(VF[0] + 132, VF[1] + 104, "f/2,8", "plano__texto--menor", frente);

  // ---- notas y escala gráfica (el dibujo está a 4,02 unidades por milímetro) ----
  const notas = g("plano__notas");
  texto(400, 650, "NOTAS", "plano__texto--vista", notas);
  ["1. COTAS EN MILÍMETROS.", "2. ROJO: LUZ Y PIEZA ACTIVA.", "3. CADA LÁMINA, UNA SERIE.", "4. SENSOR DX 23,5 × 15,7.", "5. 9 LENTES EN 7 GRUPOS."].forEach((t, i) => texto(400, 676 + i * 21, t, "plano__texto--menor", notas));
  // símbolo del sistema de proyección: el tronco de cono, de lado y de frente
  trazo("M640 787l16-4.6v17.2l-16-4.6zM632 791h30", notas, "plano__fino");
  el("circle", { cx: 676, cy: 791, r: 8.6, class: "plano__fino", pathLength: 1 }, notas);
  el("circle", { cx: 676, cy: 791, r: 4.6, class: "plano__fino", pathLength: 1 }, notas);
  trazo("M664 791h24M676 779v24", notas, "plano__fino plano__fino--tenue");
  // serie de diafragmas: cada paso deja entrar la mitad de luz que el anterior
  const PASOS = [2.8, 4, 5.6, 8, 11, 16, 22];
  const serie = PASOS.map((n, i) => {
    const s = g("plano__paso", notas), x = 446 + i * 38;
    el("circle", { cx: x, cy: 852, r: 13, class: "plano__fino plano__fino--papel", pathLength: 1 }, s);
    el("circle", { cx: x, cy: 852, r: (12 * 2.8 / n).toFixed(2), class: "plano__pupila" }, s);
    texto(x, 884, String(n).replace(".", ","), "plano__texto--menor", s, "middle");
    return s;
  });

  // ---- detalle B: el sensor muy ampliado (microlentes, filtro de color y fotodiodos), girado para leerlo ----
  const detalle = g("plano__detalle");
  texto(708, 650, "DETALLE B", "plano__texto--vista", detalle);
  texto(844, 650, "SIN ESCALA", "plano__texto--menor", detalle);
  {
    const x0 = 712, n = 6, w = 22, x1 = x0 + n * w;
    caja(x0, 688, x1 - x0, 12, "plano__vidrio", detalle);
    marcaVidrio(x1 - 16, 694, detalle);
    caja(x0, 735, x1 - x0, 46, "plano__sensor", detalle);
    caja(x0, 781, x1 - x0, 6, "plano__corte", detalle);
    let luz = "";
    for (let i = 0; i < n; i++) {
      const x = x0 + i * w;
      el("path", { d: `M${x} 726a11 9.4 0 0 1 ${w} 0z`, class: "plano__vidrio", pathLength: 1 }, detalle);
      el("rect", { x, y: 726, width: w, height: 9, class: "plano__bayer plano__bayer--" + (i % 2 ? "r" : "g") }, detalle);
      caja(x + 5, 737.4, 12, 16, "plano__fino plano__fino--papel", detalle);
      // la microlente recoge la luz de todo el píxel y la lleva al fotodiodo
      if (i % 2 === 0) luz += `M${x + 4} 664V718L${x + 11} 746M${x + 18} 664V718L${x + 11} 746`;
    }
    el("path", { d: luz, class: "plano__rayo plano__rayo--fino" }, detalle);
    // líneas de rotura a los lados: el sensor sigue
    let r = "";
    for (const x of [x0, x1]) { r += `M${x} 682`; for (let y = 682; y < 792; y += 11) r += `l${x === x0 ? -3 : 3} 5.5l${x === x0 ? 3 : -3} 5.5`; }
    trazo(r, detalle, "plano__fino");
    rotulo(862, 698, "PASO BAJO", [858, 694, x1 - 3, 694], detalle, "start");
    rotulo(862, 719, "MICROLENTES", [858, 715, x1 - 6, 721], detalle, "start");
    rotulo(862, 740, "BAYER", [858, 736, x1 - 5, 730.5], detalle, "start");
    rotulo(862, 761, "FOTODIODOS", [858, 757, x1 - 8, 748], detalle, "start");
  }
  // dónde está el detalle en la cámara: un círculo fino con su letra
  const marcaB = g("plano__marca-detalle");
  el("circle", { cx: 756, cy: 372, r: 17, class: "plano__fino", pathLength: 1 }, marcaB);
  trazo("M743.4 383.4L724 401", marcaB, "plano__fino");
  texto(716, 414, "B", "plano__texto--vista", marcaB, "middle");
  {
    const MM = 187 / 46.5, x0 = 400, y0 = 790;
    for (let k = 0; k < 5; k++) caja(x0 + k * 10 * MM, y0, 10 * MM, 6, k % 2 ? "plano__trazo plano__trazo--papel" : "plano__trazo plano__trazo--relleno", notas);
    for (let k = 0; k <= 5; k++) texto(x0 + k * 10 * MM, y0 + 24, String(k * 10), "plano__texto--menor", notas, "middle");
    texto(x0 + 50 * MM + 20, y0 + 24, "mm", "plano__texto--menor", notas);
  }

  // ---- cotas y rótulos fijos ----
  const cotas = g("plano__cotas");
  el("path", { d: `M204 ${EJE - 150}H556`, class: "plano__cota", "marker-start": "url(#pl-punta)", "marker-end": "url(#pl-punta)", pathLength: 1 }, cotas);
  trazo(`M204 ${EJE - 130}V${EJE - 158}M556 ${EJE - 112}V${EJE - 158}`, cotas, "plano__fino");
  texto(380, EJE - 157, "OBJETIVO", "plano__texto--menor", cotas, "middle");
  // cotas generales: solo en el conjunto, que es donde se ve la cámara entera
  const cotasGen = g("", cotas);
  const cotaLargo = g("", cotasGen);
  el("path", { d: "M192 120H892", class: "plano__cota", "marker-start": "url(#pl-punta)", "marker-end": "url(#pl-punta)", pathLength: 1 }, cotaLargo);
  trazo("M192 230V113M892 178V113", cotaLargo, "plano__fino");
  texto(542, 113, "174", "plano__texto--menor", cotaLargo, "middle");
  el("path", { d: "M962 143V506", class: "plano__cota", "marker-start": "url(#pl-punta)", "marker-end": "url(#pl-punta)", pathLength: 1 }, cotasGen);
  trazo("M700 143H969M878 506H969", cotasGen, "plano__fino");
  el("text", { x: 955, y: 324.5, class: "plano__texto plano__texto--menor", "text-anchor": "middle", transform: "rotate(-90 955 324.5)" }, cotasGen).textContent = "90";
  el("path", { d: `M172 ${EJE - 126}V${EJE + 126}`, class: "plano__cota", "marker-start": "url(#pl-punta)", "marker-end": "url(#pl-punta)", pathLength: 1 }, cotasGen);
  trazo(`M190 ${EJE - 126}H165M190 ${EJE + 126}H165`, cotasGen, "plano__fino");
  el("text", { x: 165, y: EJE - 60, class: "plano__texto plano__texto--menor", "text-anchor": "middle", transform: `rotate(-90 165 ${EJE - 60})` }, cotasGen).textContent = "Ø 63";
  // referencia A: el eje óptico; todo lo demás se mide contra él
  const refA = etiqueta(940, EJE, cotas);
  el("path", { d: "M0 0l-5.5 9h11z", class: "plano__etq-relleno" }, refA);
  el("path", { d: "M0 9v9", class: "plano__etq-linea" }, refA);
  el("rect", { x: -9.5, y: 18, width: 19, height: 19, class: "plano__etq-caja" }, refA);
  texto(0, 31.6, "A", "plano__texto--fijo", refA, "middle");
  // registro de la montura F: de la bayoneta al plano focal
  const cotaRegistro = g("", cotas);
  rayaEje("M566 512V554M753 216V554", cotaRegistro, true);
  el("path", { d: "M566 544H753", class: "plano__cota", "marker-start": "url(#pl-punta)", "marker-end": "url(#pl-punta)", pathLength: 1 }, cotaRegistro);
  texto(659.5, 537, "46,5", "plano__texto--menor", cotaRegistro, "middle");
  texto(659.5, 568, "REGISTRO · MONTURA F", "plano__texto--menor", cotaRegistro, "middle");
  // tolerancia de la montura: su cara, perpendicular al eje (referencia A) dentro de dos centésimas
  const tolMontura = etiqueta(566, 528, cotaRegistro);
  el("path", { d: "M0 0h-14", class: "plano__etq-linea" }, tolMontura);
  for (const [x, w] of [[-34, 20], [-72, 38], [-92, 20]]) el("rect", { x, y: -10, width: w, height: 20, class: "plano__etq-caja" }, tolMontura);
  el("path", { d: "M-82 -5.5v11M-88 5.5h12", class: "plano__etq-linea" }, tolMontura);
  texto(-53, 4, "0,02", "plano__texto--fijo", tolMontura, "middle");
  texto(-24, 4, "A", "plano__texto--fijo", tolMontura, "middle");
  texto(765, 200, "PLANO FOCAL", "plano__texto--menor", cotas);

  // ---- globos: número, línea guía y nombre de cada pieza ----
  // globo: dónde va en el despiece · cerca: dónde va cuando la figura encuadra la pieza ·
  // sale: por dónde sale la guía hacia la lámina (-1 por arriba, 1 por abajo)
  const capaGlobos = g("plano__globos");
  const PIEZAS = [
    { n: 1, nombre: "GRUPO FRONTAL", grupo: frontal, ancla: [222, EJE - 78], globo: [112, 150], cerca: [206, 176], sale: -1 },
    { n: 2, nombre: "DIAFRAGMA", grupo: diafragma, ancla: [386, EJE - 104], globo: [352, 150], cerca: [474, 152], sale: -1 },
    { n: 3, nombre: "ESPEJO", grupo: gEspejo, ancla: [0, 0], globo: [540, 600], cerca: [588, 306], sale: 1 },
    { n: 4, nombre: "PENTAPRISMA", grupo: prisma, ancla: [700, 230], globo: [776, 92], cerca: [800, 160], sale: -1 },
    { n: 5, nombre: "OBTURADOR", grupo: obturador, ancla: [737, 414], globo: [682, 600], cerca: [650, 418], sale: 1 },
    { n: 6, nombre: "SENSOR", grupo: sensor, ancla: [757, 384], globo: [872, 600], cerca: [790, 596], sale: 1 },
  ];
  for (const p of PIEZAS) {
    p.guia = el("path", { class: "plano__guia" }, capaGlobos);
    p.punto = el("circle", { r: 2.2, class: "plano__guia-ancla" }, capaGlobos);
    p.g = g("plano__globo", capaGlobos);
    el("circle", { cx: 0, cy: 0, r: 13, class: "plano__globo-aro" }, p.g);
    texto(0, 4.8, String(p.n), "plano__texto--globo", p.g, "middle");
    texto(21, 4, p.nombre, "plano__texto--fijo", p.g);
  }

  // =====================================================================================
  // estados y encuadres: uno por lámina
  // =====================================================================================
  // e: despiece · esp: espejo arriba · obt: láminas abiertas · ap: abertura · rS/rV/rP: rayos al sensor, al visor
  // y paralelos · s0-s3: lo que se fotografía · ojo · glo: todos los globos · cer: globos junto a la pieza ·
  // fr: vista frontal y notas ·
  // a1-a6: pieza marcada
  const CLAVES = ["e", "esp", "obt", "ap", "rS", "rV", "rP", "s0", "s1", "s2", "s3", "ojo", "glo", "cer", "fr", "a1", "a2", "a3", "a4", "a5", "a6"];
  const E = (o) => CLAVES.map((k) => o[k] ?? 0);
  const ESTADOS = [
    E({ ap: 1, fr: 1 }),
    E({ esp: 1, obt: 1, ap: 1, rS: 1, s0: 1, a1: 1, cer: 1 }),
    E({ ap: 1, rV: 1, s1: 1, ojo: 1, a3: 1, a4: 1, cer: 1 }),
    E({ esp: 1, obt: 1, ap: 0.8, rS: 1, s2: 1, a5: 1, cer: 1 }),
    E({ esp: 1, obt: 1, ap: 0.25, rP: 1, s3: 1, a2: 1, a6: 1, cer: 1, fr: 1 }),
    E({ e: 1, esp: 0.45, ap: 0.6, glo: 1, fr: 1 }),
  ];
  const leer = (v) => Object.fromEntries(CLAVES.map((k, i) => [k, v[i]]));
  // qué trozo del plano enseña cada lámina: [x0, y0, x1, y1]
  const VISTAS = [[0, 64, 1000, 904], [14, 152, 604, 548], [548, 118, 972, 498], [628, 170, 908, 470], [0, 92, 1000, 904], [0, 58, 1000, 904]];
  const VISTAS_M = [[0, 130, 1000, 590], [14, 190, 604, 530], [556, 140, 964, 476], [628, 190, 908, 462], [0, 126, 900, 618], [0, 52, 1000, 650]];
  const NOMBRES = ["Conjunto", "Fig. 1 · Óptica", "Fig. 2 · Visor", "Fig. 3 · Obturador", "Fig. 4 · Diafragma", "Despiece"];

  const DESPIECE = { frontal: -150, medio: -104, diafragma: -76, trasero: -48, prisma: -116, pantallaEnfoque: -38, obturador: 14, filtro: 36, sensor: 58, pantalla: 76 };
  const mover = (grupo, dx, dy = 0) => grupo.setAttribute("transform", `translate(${dx.toFixed(2)} ${dy.toFixed(2)})`);
  const RADIO_AP = (ap) => mezclar(14, 64, ap);
  // un rayo que pasa por el diafragma: si se sale de la abertura, se para en las laminillas
  const conDiafragma = (A, B, a, dxDia) => {
    const xd = 386 + dxDia;
    if ((A[0] - xd) * (B[0] - xd) >= 0) return null;
    const t = (xd - A[0]) / (B[0] - A[0]), y = A[1] + (B[1] - A[1]) * t;
    return Math.abs(y - EJE) > a ? [xd, y] : null;
  };
  const camino = (pts) => "M" + pts.map((p) => p[0].toFixed(1) + " " + p[1].toFixed(1)).join("L");
  function rayoPor(path, pts, a, dxDia, opacidad) {
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const stop = conDiafragma(pts[i - 1], pts[i], a, dxDia);
      if (stop) { out.push(stop); break; }
      out.push(pts[i]);
    }
    path.setAttribute("d", camino(out));
    path.style.opacity = opacidad.toFixed(3);
  }
  // el espejo a 45°: dónde lo corta un rayo y dónde cae su reflejo
  const enEspejo = (A, B) => { const t = (CRUCE[0] + CRUCE[1] - A[0] - A[1]) / ((B[0] - A[0]) + (B[1] - A[1])); return [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]; };
  const reflejar = (p) => [CRUCE[0] - (p[1] - CRUCE[1]), CRUCE[1] - (p[0] - CRUCE[0])];
  const anguloEspejo = (esp) => (135 + 62 * esp) * Math.PI / 180;

  // ppu: píxeles por unidad del dibujo · kG: en pantallas grandes, trazos y rótulos crecen un poco con el plano
  let estado = leer(ESTADOS[0]), ppu = 1, kG = 1;
  // dónde está el ancla de una pieza, con su desplazamiento del despiece
  function anclaDibujo(p) {
    const e = estado.e;
    if (p.n === 3) { const th = anguloEspejo(estado.esp); return [BISAGRA[0] + 0.72 * L_ESPEJO * Math.cos(th), BISAGRA[1] + 0.72 * L_ESPEJO * Math.sin(th)]; }
    const dx = p.grupo === frontal ? DESPIECE.frontal : p.grupo === diafragma ? DESPIECE.diafragma : p.grupo === sensor ? DESPIECE.sensor : p.grupo === obturador ? DESPIECE.obturador : 0;
    return [p.ancla[0] + dx * e, p.ancla[1] + (p.grupo === prisma ? DESPIECE.prisma * e : 0)];
  }
  const globoDibujo = (p) => [mezclar(p.globo[0], p.cerca[0], estado.cer), mezclar(p.globo[1], p.cerca[1], estado.cer)];

  function pintar(v) {
    const s = estado = leer(v);
    const e = s.e;
    mover(frontal, DESPIECE.frontal * e); mover(medio, DESPIECE.medio * e); mover(diafragma, DESPIECE.diafragma * e); mover(trasero, DESPIECE.trasero * e);
    mover(prisma, 0, DESPIECE.prisma * e); mover(pantallaEnfoque, 0, DESPIECE.pantallaEnfoque * e);
    mover(obturador, DESPIECE.obturador * e); mover(filtro, DESPIECE.filtro * e); mover(sensor, DESPIECE.sensor * e); mover(pantalla, DESPIECE.pantalla * e);
    // espejo: a 45° abajo; arriba se pega bajo la pantalla y el secundario se pliega contra él
    const th = anguloEspejo(s.esp), c = Math.cos(th), sn = Math.sin(th);
    espejo.setAttribute("x1", BISAGRA[0]); espejo.setAttribute("y1", BISAGRA[1]);
    espejo.setAttribute("x2", (BISAGRA[0] + L_ESPEJO * c).toFixed(2)); espejo.setAttribute("y2", (BISAGRA[1] + L_ESPEJO * sn).toFixed(2));
    const bx = BISAGRA[0] + 0.3 * L_ESPEJO * c, by = BISAGRA[1] + 0.3 * L_ESPEJO * sn, th2 = th - Math.PI / 2 * (1 - limitar(s.esp * 1.6));
    espejo2.setAttribute("x1", bx.toFixed(2)); espejo2.setAttribute("y1", by.toFixed(2));
    espejo2.setAttribute("x2", (bx + 36 * Math.cos(th2)).toFixed(2)); espejo2.setAttribute("y2", (by + 36 * Math.sin(th2)).toFixed(2));
    angulo.style.opacity = ((1 - limitar(s.esp * 3)) * (1 - limitar(e * 3))).toFixed(3);
    fantasma.style.opacity = (limitar(s.esp * 2 - 1) * (1 - limitar(e * 3))).toFixed(3);
    rotulosVisor.style.opacity = (Math.min(s.cer, s.a4) * (1 - limitar(e * 3))).toFixed(3);
    rotulosOptica.style.opacity = (Math.min(s.cer, s.a1) * (1 - limitar(e * 3))).toFixed(3);
    rotulosObt.style.opacity = (Math.min(s.cer, s.a5) * (1 - limitar(e * 3))).toFixed(3);
    // la electrónica trasera se retira en el despiece: ahí es donde se aparta el sensor
    electronica.style.opacity = (1 - limitar(e * 2.5)).toFixed(3);
    marcaB.style.opacity = (s.fr * (1 - limitar(e * 3))).toFixed(3);
    cotasGen.style.opacity = (1 - limitar(s.cer * 2)).toFixed(3);
    ejeDespiece.style.opacity = limitar(e * 2 - 1).toFixed(3);
    // láminas del obturador: cerradas se solapan tapando el sensor; abiertas se recogen arriba
    laminas.forEach((r, k) => {
      r.setAttribute("x", mezclar(731 + (k % 2) * 4.5, 728.8 + k * 3.3, s.obt).toFixed(2));
      r.setAttribute("y", mezclar(314 + k * 17.4, 288, s.obt).toFixed(2));
      r.setAttribute("width", mezclar(2.6, 2, s.obt).toFixed(2));
      r.setAttribute("height", 22.4);
    });
    // diafragma, en sección y de frente (siete hojas que cierran un heptágono del mismo radio)
    const a = RADIO_AP(s.ap);
    laminillaA.setAttribute("y", EJE - 86); laminillaA.setAttribute("height", (86 - a).toFixed(2));
    laminillaB.setAttribute("y", (EJE + a).toFixed(2)); laminillaB.setAttribute("height", (86 - a).toFixed(2));
    let dI = "", dH = "";
    const [cx, cy] = VF;
    for (let k = 0; k < 7; k++) {
      const an = (k / 7) * Math.PI * 2 - Math.PI / 2 + s.ap * 0.5;
      const px = cx + a * Math.cos(an), py = cy + a * Math.sin(an);
      dI += (k ? "L" : "M") + px.toFixed(1) + " " + py.toFixed(1);
    }
    // cada hoja sigue el lado del heptágono hasta el aro: el molinillo de un diafragma de verdad
    for (let k = 0; k < 7; k++) {
      const a0 = (k / 7) * Math.PI * 2 - Math.PI / 2 + s.ap * 0.5, a1 = a0 + Math.PI * 2 / 7;
      const ux = a * Math.cos(a0), uy = a * Math.sin(a0), vx = a * Math.cos(a1), vy = a * Math.sin(a1);
      const L = Math.hypot(vx - ux, vy - uy) || 1, dx = (vx - ux) / L, dy = (vy - uy) / L, pd = vx * dx + vy * dy;
      const t = -pd + Math.sqrt(Math.max(0, pd * pd - (a * a - 86 * 86)));
      dH += `M${(cx + vx).toFixed(1)} ${(cy + vy).toFixed(1)}L${(cx + vx + dx * t).toFixed(1)} ${(cy + vy + dy * t).toFixed(1)}`;
    }
    iris.setAttribute("d", `M${cx + 86} ${cy}A86 86 0 1 0 ${cx - 86} ${cy}A86 86 0 1 0 ${cx + 86} ${cy}Z` + dI + "Z");
    irisHojas.setAttribute("d", dH);
    gIris.classList.toggle("plano--activa", s.a2 > 0.5);
    rotuloObt.style.opacity = (s.a5 * (1 - limitar(e * 3))).toFixed(3);
    frente.style.opacity = notas.style.opacity = detalle.style.opacity = s.fr.toFixed(3);
    // número f: la abertura es proporcional al radio (f/2,8 del todo abierto)
    const nf = 2.8 * 64 / a, rot = "f/" + (nf < 10 ? nf.toFixed(1).replace(".", ",") : String(Math.round(nf)));
    if (rotuloF.textContent !== rot) rotuloF.textContent = rot;
    // en la serie de diafragmas se marca el paso más cercano al que hay puesto
    let cerca = 0;
    PASOS.forEach((n, i) => { if (Math.abs(Math.log(n / nf)) < Math.abs(Math.log(PASOS[cerca] / nf))) cerca = i; });
    serie.forEach((sg, i) => sg.classList.toggle("plano--activa", i === cerca && s.a2 > 0.5));
    // sujetos, ojo y rótulos que estorban en el despiece
    sujetos.forEach((sj, i) => { sj.style.opacity = s["s" + i].toFixed(3); });
    ojo.style.opacity = s.ojo.toFixed(3);
    const sinDespiece = (1 - limitar(e * 2.5)).toFixed(3);
    cotas.style.opacity = cotaSensor.style.opacity = sinDespiece;
    // el registro solo se acota en el conjunto y en la figura del sensor: en las demás quedaría cortado
    cotaRegistro.style.opacity = Math.max(1 - s.cer, s.a6).toFixed(3);
    // el rótulo del eje deja sitio a lo que se fotografía
    rotuloEje.style.opacity = ((1 - limitar(e * 2.5)) * (1 - limitar(Math.max(s.s0, s.s1, s.s2, s.s3) * 2))).toFixed(3);
    // rayos: solo con la cámara montada
    const montada = 1 - limitar(e * 3), dxD = DESPIECE.diafragma * e;
    // cada rayo sale de la superficie de lo que se fotografía: los puntos cambian con el sujeto
    const pesoS = s.s0 + s.s1 + s.s2 || 1;
    const P = [0, 1].map((i) => [0, 1].map((c) => (PUNTOS[0][i][c] * s.s0 + PUNTOS[1][i][c] * s.s1 + PUNTOS[2][i][c] * s.s2) / pesoS));
    const F = [EJE - 72, EJE, EJE + 72], I = [[753, EJE + 22], [753, EJE - 22]];
    let k = 0;
    for (let i = 0; i < 2; i++) for (const fy of F) rayoPor(rayosS[k++], [P[i], [216, fy], I[i]], a, dxD, s.rS * montada);
    // al visor: rebota en el espejo, hace foco en la pantalla, da dos reflejos en el prisma y sale por el ocular
    const alVisor = s.rV * montada * (1 - limitar(s.esp * 2));
    const IV = [[753, EJE + 8], [753, EJE - 8]];
    k = 0;
    for (let i = 0; i < 2; i++) F.forEach((fy, j) => {
      const A = [216, fy], S = reflejar(IV[i]), xs = S[0] + (j - 1) * 2;
      const R1 = [xs, TECHO(xs)], R2 = CARA(R1[0], R1[1]);
      rayoPor(rayosV[k++], [P[i], A, enEspejo(A, IV[i]), S, R1, R2, [816, R2[1]], [906, 247 + (R2[1] - 247) * 0.35]], a, dxD, alVisor);
    });
    // una parte atraviesa el espejo, rebota en el secundario y baja al módulo de enfoque
    rayoAF.setAttribute("d", camino([CRUCE, [697.6, EJE], [697.6, 452]]));
    rayoAF.style.opacity = alVisor.toFixed(3);
    // paralelos, desde muy lejos: convergen en el centro del sensor
    [-76, -32, 0, 32, 76].forEach((dy, i) => rayoPor(rayosP[i], [[150, EJE + dy], [216, EJE + dy], [753, EJE]], a, dxD, s.rP * montada));
    // piezas marcadas y sus globos
    // los globos miden lo mismo en pantalla; en un plano pequeño de escritorio encogen un poco para no pisarse
    const kGlobo = Math.min(kG / ppu, ancho.matches ? 1.5 * kG : 9), esc = kGlobo.toFixed(4);
    for (const [et, x, y] of ETQS) et.setAttribute("transform", `translate(${x} ${y}) scale(${esc})`);
    PIEZAS.forEach((p) => {
      const act = s["a" + p.n];
      p.grupo.classList.toggle("plano--activa", act > 0.5);
      if (p.n === 6) filtro.classList.toggle("plano--activa", act > 0.5);
      if (p.n === 4) pantallaEnfoque.classList.toggle("plano--activa", act > 0.5);
      const vis = Math.max(s.glo, act);
      p.g.style.opacity = p.guia.style.opacity = p.punto.style.opacity = vis.toFixed(3);
      p.g.classList.toggle("plano--activa", act > 0.5);
      const [ax, ay] = anclaDibujo(p), [gx, gy] = globoDibujo(p);
      p.g.setAttribute("transform", `translate(${gx.toFixed(1)} ${gy.toFixed(1)}) scale(${esc})`);
      // la guía llega al borde del globo, no a su centro
      const dx = gx - ax, dy = gy - ay, L = Math.hypot(dx, dy) || 1, r = 13 * kGlobo;
      p.guia.setAttribute("d", `M${ax.toFixed(1)} ${ay.toFixed(1)}L${(gx - dx / L * r).toFixed(1)} ${(gy - dy / L * r).toFixed(1)}`);
      p.punto.setAttribute("cx", ax.toFixed(1)); p.punto.setAttribute("cy", ay.toFixed(1)); p.punto.setAttribute("r", (2.4 * kG / ppu).toFixed(2));
    });
  }

  // ---- encuadre: ajusta el viewBox a un trozo del plano y reescala lo que debe medir lo mismo en pantalla ----
  const ventana = plano.querySelector(".plano__ventana"), escena = plano.querySelector(".plano__escena");
  const cajetin = plano.querySelector(".plano__cajetin");
  // VH: alto útil, sin la franja que tapa el cajetín (el dibujo sigue por debajo, pero nada importante cae ahí)
  let VW = 1, VH = 1, VT = 1, reserva = 0;
  const medirVentana = () => { const r = ventana.getBoundingClientRect(); reserva = cajetin.offsetHeight + 8; VW = Math.max(1, r.width); VT = Math.max(1, r.height); VH = Math.max(1, VT - reserva); };
  function encuadrar(c) {
    const cw = c[2] - c[0], ch = c[3] - c[1], asp = VW / VH;
    const w = cw / ch > asp ? cw : ch * asp, h = w / asp;
    svg.setAttribute("viewBox", `${((c[0] + c[2] - w) / 2).toFixed(2)} ${((c[1] + c[3] - h) / 2).toFixed(2)} ${w.toFixed(2)} ${(h * VT / VH).toFixed(2)}`);
    ppu = VW / w;
    kG = Math.min(1.3, Math.max(1, VW / 700));
    svg.style.setProperty("--ppu", ppu.toFixed(4));
    svg.style.setProperty("--k", kG.toFixed(3));
    for (const r of RAYADOS) r.p.setAttribute("patternTransform", `rotate(${r.angulo}) scale(${(kG / ppu).toFixed(4)})`);
    punta.setAttribute("markerWidth", (9 * kG / ppu).toFixed(2)); punta.setAttribute("markerHeight", (9 * kG / ppu).toFixed(2));
    return w;
  }

  // ---- recorrido: qué estado y qué figura tocan según dónde esté cada lámina ----
  const paradas = [...document.querySelectorAll("[data-estado]")];
  const hojaNum = plano.querySelector(".plano__hoja"), vistaNom = plano.querySelector(".plano__vista"), aumento = plano.querySelector(".plano__aumento");
  const guia = document.createElementNS(NS, "svg");
  guia.setAttribute("class", "plano__linea-guia");
  guia.setAttribute("aria-hidden", "true");
  const guiaCamino = el("path", { class: "plano__guia plano__guia--fuera" }, guia);
  const guiaPunto = el("circle", { r: 3.5, class: "plano__guia-punto" }, guia);
  document.body.appendChild(guia);

  let pendiente = false, ultimo = -1, anchoBase = 1000, ultAum = "", ultNombre = "";
  // vista previa desde el índice: el plano pasa a la figura de la lámina señalada y vuelve al soltarla
  let previa = -1, kPrev = 1, desdeV = null, desdeE = null, desdeP = null, ultV = null, ultE = null, ultP = null, tAnt = 0;
  function previsualizar(n) {
    if (n === previa || reducir || !ancho.matches) return;
    previa = n;
    if (ultV) { desdeV = ultV.slice(); desdeE = ultE.slice(); desdeP = ultP.slice(); kPrev = 0; tAnt = performance.now(); }
    pedir();
  }
  function fotograma() {
    pendiente = false;
    if (kPrev < 1) { const ahora = performance.now(); kPrev = Math.min(1, kPrev + (ahora - tAnt) / 700); tAnt = ahora; }
    const vh = innerHeight, movil = !ancho.matches;
    // en estrecho el plano tapa la parte de arriba: la lámina que cuenta es la que se lee debajo
    const tope = movil ? escena.getBoundingClientRect().bottom : 0;
    const centro = movil ? tope + (vh - tope) * 0.38 : vh * 0.5;
    const cs = paradas.map((p) => { const r = p.getBoundingClientRect(); return movil ? r.top + Math.min(r.height * 0.5, (vh - tope) * 0.5) : r.top + Math.min(r.height, vh) * 0.5; });
    // índice continuo: entre dos láminas, cuánto se ha pasado de una a otra
    let t = 0;
    if (centro <= cs[0]) t = 0;
    else if (centro >= cs[cs.length - 1]) t = cs.length - 1;
    else for (let i = 0; i + 1 < cs.length; i++) if (centro >= cs[i] && centro < cs[i + 1]) { t = i + (centro - cs[i]) / (cs[i + 1] - cs[i]); break; }
    const i0 = Math.floor(t), i1 = Math.min(paradas.length - 1, i0 + 1);
    // cada estado se mantiene mientras su lámina está centrada y cambia en el tramo de en medio
    const f = reducir ? Math.round(t - i0) : suave(limitar((t - i0 - 0.28) / 0.44));
    const eA = +paradas[i0].dataset.estado, eB = +paradas[i1].dataset.estado;
    const V = movil ? VISTAS_M : VISTAS;
    let vista = V[eA].map((x, k) => mezclar(x, V[eB][k], f)), est = ESTADOS[eA].map((x, k) => mezclar(x, ESTADOS[eB][k], f));
    // cuánto pesa cada lámina ahora mismo: lo usa la maqueta 3D (js/camara3d.js) para mezclar sus encuadres
    let pesos = ESTADOS.map((_, k) => (k === eA ? 1 - f : 0) + (k === eB ? f : 0));
    if (previa >= 0) { vista = V[previa]; est = ESTADOS[previa]; pesos = ESTADOS.map((_, k) => +(k === previa)); }
    if (kPrev < 1 && desdeV) { const q = suave(kPrev); vista = desdeV.map((x, k) => mezclar(x, vista[k], q)); est = desdeE.map((x, k) => mezclar(x, est[k], q)); pesos = desdeP.map((x, k) => mezclar(x, pesos[k], q)); }
    ultV = vista; ultE = est; ultP = pesos;
    const w = encuadrar(vista);
    pintar(est);
    window.__plano = { s: estado, pesos, t, n: Math.round(t) };
    const n = Math.round(t);
    if (n !== ultimo) {
      ultimo = n;
      hojaNum.textContent = String(n).padStart(2, "0") + " / 05";
      paradas.forEach((p, k) => p.classList.toggle("lamina--actual", k === n));
    }
    const aum = "×" + (anchoBase / w).toFixed(1).replace(".", ",");
    if (aum !== ultAum) aumento.textContent = ultAum = aum;
    // línea guía hasta la lámina: del globo de la pieza al borde del plano, por el margen, al número de la lámina
    const lam = paradas[n];
    const pieza = lam.dataset.pieza && PIEZAS.find((p) => p.n === +lam.dataset.pieza);
    const fuerza = 1 - Math.abs(t - n) * 3.4;
    const nombre = NOMBRES[previa >= 0 ? previa : +paradas[n].dataset.estado];
    if (nombre !== ultNombre) vistaNom.textContent = ultNombre = nombre;
    if (!movil && pieza && fuerza > 0 && previa < 0 && kPrev >= 1) {
      const m = svg.getScreenCTM();
      const [gx0, gy0] = globoDibujo(pieza);
      const sx = m.a * gx0 + m.c * gy0 + m.e, sy = m.b * gx0 + m.d * gy0 + m.f + pieza.sale * 13 * Math.min(kG, ppu * 1.5 * kG);
      const globo = lam.querySelector(".lamina__globo").getBoundingClientRect();
      const gx = globo.left - 7, gy = globo.top + globo.height / 2;
      const marco = ventana.getBoundingClientRect();
      const yB = pieza.sale < 0 ? marco.top + 5 : marco.bottom - reserva - 4, xr = marco.right + 9;
      guiaCamino.setAttribute("d", `M${sx.toFixed(1)} ${sy.toFixed(1)}L${sx.toFixed(1)} ${yB.toFixed(1)}L${xr.toFixed(1)} ${yB.toFixed(1)}L${xr.toFixed(1)} ${gy.toFixed(1)}L${gx.toFixed(1)} ${gy.toFixed(1)}`);
      guiaPunto.setAttribute("cx", gx.toFixed(1)); guiaPunto.setAttribute("cy", gy.toFixed(1));
      guia.style.opacity = limitar(fuerza).toFixed(3);
    } else guia.style.opacity = "0";
    if (kPrev < 1) pedir();
  }
  const pedir = () => { if (!pendiente) { pendiente = true; requestAnimationFrame(fotograma); } };
  const medir = () => {
    const cab = document.querySelector(".cabecera");
    html.style.setProperty("--cab", (cab ? cab.offsetHeight : 0) + "px");
    medirVentana();
    // en estrecho solo cabe la cámara: lo que acota por fuera o necesita aumento se queda en el plano grande
    cotasGen.style.display = rotulosOptica.style.display = rotulosObt.style.display = rotulosVisor.style.display = ancho.matches ? "" : "none";
    // el aumento se cuenta respecto al conjunto entero
    const c = (ancho.matches ? VISTAS : VISTAS_M)[0], asp = VW / VH;
    anchoBase = (c[2] - c[0]) / (c[3] - c[1]) > asp ? c[2] - c[0] : (c[3] - c[1]) * asp;
    pedir();
  };
  addEventListener("scroll", () => { if (previa >= 0) previsualizar(-1); pedir(); }, { passive: true });
  for (const a of plano.querySelectorAll(".plano__indice a")) {
    const destino = document.getElementById(a.getAttribute("href").slice(1));
    if (!destino) continue;
    const n = +destino.dataset.estado;
    a.addEventListener("mouseenter", () => previsualizar(n));
    a.addEventListener("focus", () => previsualizar(n));
    a.addEventListener("mouseleave", () => previsualizar(-1));
    a.addEventListener("blur", () => previsualizar(-1));
  }
  addEventListener("resize", medir);
  if (window.ResizeObserver) new ResizeObserver(medir).observe(ventana);

  // marcas de zona en el marco del plano: números arriba, letras al lado
  const marco = document.createElement("div");
  marco.className = "plano__marco";
  for (let i = 0; i < 6; i++) { const s = document.createElement("span"); s.textContent = String(i + 1); s.style.left = ((i + 0.5) / 6 * 100).toFixed(2) + "%"; marco.appendChild(s); }
  ["A", "B", "C", "D"].forEach((l, i) => { const s = document.createElement("span"); s.className = "plano__marco-l"; s.textContent = l; s.style.top = ((i + 0.5) / 4 * 100).toFixed(2) + "%"; marco.appendChild(s); });
  escena.prepend(marco);

  // las láminas entran al asomar
  if (!reducir && window.IntersectionObserver) {
    html.classList.add("plano-anima");
    const io = new IntersectionObserver((es) => es.forEach((x) => { if (x.isIntersecting) { x.target.classList.add("lamina--vista"); io.unobserve(x.target); } }), { rootMargin: "0px 0px -14% 0px" });
    paradas.forEach((p) => io.observe(p));
  }

  // el trazado inicial: al acabar se quita la clase para que no pise nada
  if (!reducir) { svg.classList.add("plano__dibujo--trazando"); setTimeout(() => svg.classList.remove("plano__dibujo--trazando"), 3800); }
  medir();
  medirVentana();
  fotograma();
})();
