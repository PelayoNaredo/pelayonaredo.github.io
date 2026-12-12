/*
 * Motor 3D de trazo técnico (lo usa js/camara3d.js).
 *
 * Dibuja sólidos como en una ilustración de taller: relleno de papel con dos tonos de sombra, contorno
 * grueso, aristas finas y, donde un plano corta la pieza, la sección tapada y rayada. Sin bibliotecas:
 *  - las mallas se construyen con torno (girar), extrusión y poliedros;
 *  - las líneas son aristas de la malla: el sombreador decide en cada fotograma cuáles son contorno;
 *  - la tapa del corte sale de la plantilla (stencil): se cuentan caras de espalda y de frente.
 */
(() => {
  "use strict";
  const C3D = (window.C3D = {});
  const TAU = Math.PI * 2;

  /* ---------- matrices 4×4, por columnas ---------- */
  const M4 = (C3D.M4 = {
    id() { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; },
    mul(a, b) {
      const o = new Float32Array(16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      return o;
    },
    tras(x, y, z) { const m = M4.id(); m[12] = x; m[13] = y; m[14] = z; return m; },
    rotX(a) { const m = M4.id(), c = Math.cos(a), s = Math.sin(a); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; },
    rotY(a) { const m = M4.id(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; },
    rotZ(a) { const m = M4.id(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; },
    // un giro alrededor de un punto
    en(p, r) { return M4.mul(M4.tras(p[0], p[1], p[2]), M4.mul(r, M4.tras(-p[0], -p[1], -p[2]))); },
    persp(fovy, asp, n, f) {
      const t = 1 / Math.tan(fovy / 2), m = new Float32Array(16);
      m[0] = t / asp; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f);
      return m;
    },
    mirar(o, c, up) {
      let zx = o[0] - c[0], zy = o[1] - c[1], zz = o[2] - c[2];
      let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
      let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
      l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
      const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
      return new Float32Array([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
        -(xx * o[0] + xy * o[1] + xz * o[2]), -(yx * o[0] + yy * o[1] + yz * o[2]), -(zx * o[0] + zy * o[1] + zz * o[2]), 1]);
    },
    punto(m, p) {
      return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14], m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]];
    },
  });

  /* ---------- polígonos en el plano ---------- */
  const area = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
  const antihorario = (p) => (area(p) < 0 ? p.slice().reverse() : p.slice());
  C3D.rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  C3D.circulo = (cx, cy, r, n = 32, a0 = 0) => Array.from({ length: n }, (_, k) => { const a = a0 + (k / n) * TAU; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
  // esquinas en arco: r es un radio o uno por vértice
  C3D.redondear = (poli, r, paso = 5) => {
    const n = poli.length, out = [];
    for (let i = 0; i < n; i++) {
      const P = poli[i], A = poli[(i + n - 1) % n], B = poli[(i + 1) % n];
      let ri = Array.isArray(r) ? r[i] : r;
      let ux = A[0] - P[0], uy = A[1] - P[1], vx = B[0] - P[0], vy = B[1] - P[1];
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      ux /= lu; uy /= lu; vx /= lv; vy /= lv;
      const fi = Math.acos(Math.max(-1, Math.min(1, ux * vx + uy * vy)));
      if (!ri || fi > Math.PI - 0.02) { out.push(P); continue; }
      let d = ri / Math.tan(fi / 2);
      const tope = Math.min(lu, lv) * 0.48;
      if (d > tope) { d = tope; ri = d * Math.tan(fi / 2); }
      const T1 = [P[0] + ux * d, P[1] + uy * d], T2 = [P[0] + vx * d, P[1] + vy * d];
      let bx = ux + vx, by = uy + vy; const lb = Math.hypot(bx, by) || 1; bx /= lb; by /= lb;
      const h = ri / Math.sin(fi / 2), cx = P[0] + bx * h, cy = P[1] + by * h;
      const a1 = Math.atan2(T1[1] - cy, T1[0] - cx);
      let da = Math.atan2(T2[1] - cy, T2[0] - cx) - a1;
      while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
      const m = Math.max(2, Math.ceil(Math.abs(da) * ri / paso));
      for (let k = 0; k <= m; k++) { const a = a1 + da * k / m; out.push([cx + ri * Math.cos(a), cy + ri * Math.sin(a)]); }
    }
    return out;
  };
  // triangula un polígono simple antihorario cortando orejas
  function triangular(p) {
    const idx = p.map((_, i) => i), out = [];
    const cruz = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let guarda = 0;
    while (idx.length > 3 && guarda++ < 20000) {
      let hecho = false;
      for (let i = 0; i < idx.length; i++) {
        const n = idx.length, i0 = idx[(i + n - 1) % n], i1 = idx[i], i2 = idx[(i + 1) % n];
        const a = p[i0], b = p[i1], c = p[i2];
        if (cruz(a, b, c) <= 1e-9) continue;
        let limpio = true;
        for (const j of idx) {
          if (j === i0 || j === i1 || j === i2) continue;
          const q = p[j];
          if (cruz(a, b, q) > 1e-9 && cruz(b, c, q) > 1e-9 && cruz(c, a, q) > 1e-9) { limpio = false; break; }
        }
        if (!limpio) continue;
        out.push(i0, i1, i2); idx.splice(i, 1); hecho = true; break;
      }
      if (!hecho) {
        // sin orejas: sobra algún vértice alineado
        let k = -1;
        for (let i = 0; i < idx.length && k < 0; i++) { const n = idx.length; if (Math.abs(cruz(p[idx[(i + n - 1) % n]], p[idx[i]], p[idx[(i + 1) % n]])) <= 1e-9) k = i; }
        if (k < 0) { out.push(idx[0], idx[1], idx[2]); k = 1; }
        idx.splice(k, 1);
      }
    }
    if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
    return out;
  }

  /* ---------- mallas ---------- */
  class Malla {
    constructor() { this.v = []; this.t = []; this.l = []; }
    punto(x, y, z) { this.v.push(x, y, z); return this.v.length / 3 - 1; }
    tri(a, b, c) { this.t.push(a, b, c); }
    cuad(a, b, c, d) { this.t.push(a, b, c, a, c, d); }
    // líneas de adorno: grabados, estrías, juntas (tipo 2 = fina)
    linea(a, b, tipo = 2) { this.l.push(a[0], a[1], a[2], b[0], b[1], b[2], tipo); return this; }
    ruta(pts, cerrar = false, tipo = 2) {
      for (let i = 0; i + 1 < pts.length; i++) this.linea(pts[i], pts[i + 1], tipo);
      if (cerrar && pts.length > 2) this.linea(pts[pts.length - 1], pts[0], tipo);
      return this;
    }
    mas(...otras) {
      for (const o of otras) {
        const b = this.v.length / 3;
        for (const x of o.v) this.v.push(x);
        for (const i of o.t) this.t.push(i + b);
        for (const x of o.l) this.l.push(x);
      }
      return this;
    }
    volumen() {
      const v = this.v, t = this.t; let s = 0;
      for (let i = 0; i < t.length; i += 3) {
        const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
        s += v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1]) - v[a + 1] * (v[b] * v[c + 2] - v[b + 2] * v[c]) + v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c]);
      }
      return s;
    }
    voltear() { const t = this.t; for (let i = 0; i < t.length; i += 3) { const x = t[i + 1]; t[i + 1] = t[i + 2]; t[i + 2] = x; } return this; }
    // cambia de sitio todos los puntos; si la aplicación es un espejo, las caras se reorientan solas
    mapa(fn) {
      const antes = this.volumen(), v = this.v, l = this.l;
      for (let i = 0; i < v.length; i += 3) { const p = fn(v[i], v[i + 1], v[i + 2]); v[i] = p[0]; v[i + 1] = p[1]; v[i + 2] = p[2]; }
      for (let i = 0; i < l.length; i += 7) for (const k of [0, 3]) { const p = fn(l[i + k], l[i + k + 1], l[i + k + 2]); l[i + k] = p[0]; l[i + k + 1] = p[1]; l[i + k + 2] = p[2]; }
      if (antes * this.volumen() < 0) this.voltear();
      return this;
    }
    mover(x, y, z) { return this.mapa((a, b, c) => [a + x, b + y, c + z]); }
    aplicar(m) { return this.mapa((x, y, z) => M4.punto(m, [x, y, z])); }
  }
  C3D.Malla = Malla;

  // torno: un perfil cerrado [x, radio] que gira alrededor del eje X
  C3D.girar = (perfil, seg = 48) => {
    const p = antihorario(perfil), n = p.length, m = new Malla();
    for (let j = 0; j < seg; j++) { const a = (j / seg) * TAU, c = Math.cos(a), s = Math.sin(a); for (const [x, r] of p) m.punto(x, r * c, r * s); }
    for (let j = 0; j < seg; j++) {
      const j1 = (j + 1) % seg;
      for (let i = 0; i < n; i++) {
        const i1 = (i + 1) % n;
        if (p[i][1] < 1e-6 && p[i1][1] < 1e-6) continue;
        m.cuad(j * n + i, j * n + i1, j1 * n + i1, j1 * n + i);
      }
    }
    return m;
  };
  // extrusión de un polígono del plano XY entre z0 y z1
  C3D.extruir = (poli, z0, z1) => {
    const p = antihorario(poli), n = p.length, m = new Malla();
    for (const [x, y] of p) m.punto(x, y, z0);
    for (const [x, y] of p) m.punto(x, y, z1);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; m.cuad(i, j, n + j, n + i); }
    const tr = triangular(p);
    for (let k = 0; k < tr.length; k += 3) { m.tri(n + tr[k], n + tr[k + 1], n + tr[k + 2]); m.tri(tr[k + 2], tr[k + 1], tr[k]); }
    return m;
  };
  // una placa con hueco: lo que queda entre dos contornos convexos, extruido
  C3D.anillo = (ext, int, z0, z1) => {
    let A = antihorario(ext), B = antihorario(int);
    const c = [0, 0]; for (const q of B) { c[0] += q[0] / B.length; c[1] += q[1] / B.length; }
    const ang = (q) => Math.atan2(q[1] - c[1], q[0] - c[0]);
    const desde = (L) => { let k = 0; for (let i = 1; i < L.length; i++) if (ang(L[i]) < ang(L[k])) k = i; return L.slice(k).concat(L.slice(0, k)); };
    A = desde(A); B = desde(B);
    const na = A.length, nb = B.length, m = new Malla();
    for (const [x, y] of A) m.punto(x, y, z0);
    for (const [x, y] of A) m.punto(x, y, z1);
    for (const [x, y] of B) m.punto(x, y, z0);
    for (const [x, y] of B) m.punto(x, y, z1);
    const a0 = ang(A[0]), b0 = ang(B[0]);
    const rel = (L, i, base) => (i >= L.length ? TAU : ((ang(L[i]) - base) % TAU + TAU) % TAU);
    const oA = (i) => i % na, oB = (j) => 2 * na + (j % nb);
    let i = 0, j = 0;
    while (i < na || j < nb) {
      const sigA = i < na ? rel(A, i + 1, a0) + (a0 - b0) : Infinity, sigB = j < nb ? rel(B, j + 1, b0) : Infinity;
      if (sigA <= sigB) { m.tri(na + oA(i), na + oA(i + 1), nb + oB(j)); m.tri(oA(i + 1), oA(i), oB(j)); i++; }
      else { m.tri(na + oA(i), nb + oB(j + 1), nb + oB(j)); m.tri(oA(i), oB(j), oB(j + 1)); j++; }
    }
    for (let k = 0; k < na; k++) { const q = (k + 1) % na; m.cuad(k, q, na + q, na + k); }
    for (let k = 0; k < nb; k++) { const q = (k + 1) % nb; m.cuad(2 * na + q, 2 * na + k, 2 * na + nb + k, 2 * na + nb + q); }
    return m;
  };
  // poliedro convexo: cada cara es una lista de puntos en un plano; se orientan solas hacia fuera
  C3D.poliedro = (caras) => {
    const m = new Malla(), c = [0, 0, 0]; let n = 0;
    for (const f of caras) for (const p of f) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; n++; }
    c[0] /= n; c[1] /= n; c[2] /= n;
    for (const f of caras) {
      let nx = 0, ny = 0, nz = 0; const fc = [0, 0, 0];
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length];
        nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]);
        fc[0] += a[0] / f.length; fc[1] += a[1] / f.length; fc[2] += a[2] / f.length;
      }
      const fuera = nx * (fc[0] - c[0]) + ny * (fc[1] - c[1]) + nz * (fc[2] - c[2]) >= 0;
      const g = fuera ? f : f.slice().reverse(), b = m.v.length / 3;
      for (const p of g) m.punto(p[0], p[1], p[2]);
      for (let i = 1; i + 1 < g.length; i++) m.tri(b, b + i, b + i + 1);
    }
    return m;
  };
  // capas apiladas: el mismo contorno (con los mismos puntos) a distintas alturas, para chaflanes y troncos
  C3D.apilar = (capas) => {
    const n = capas[0][0].length, m = new Malla(), gira = area(capas[0][0]) < 0;
    for (const [p, z] of capas) for (let i = 0; i < n; i++) { const q = gira ? p[n - 1 - i] : p[i]; m.punto(q[0], q[1], z); }
    for (let c = 0; c + 1 < capas.length; c++) for (let i = 0; i < n; i++) { const j = (i + 1) % n, a = c * n; m.cuad(a + i, a + j, a + n + j, a + n + i); }
    const t0 = triangular(antihorario(capas[0][0])), u = (capas.length - 1) * n, t1 = triangular(antihorario(capas[capas.length - 1][0]));
    for (let k = 0; k < t0.length; k += 3) m.tri(t0[k + 2], t0[k + 1], t0[k]);
    for (let k = 0; k < t1.length; k += 3) m.tri(u + t1[k], u + t1[k + 1], u + t1[k + 2]);
    return m;
  };
  // el mismo contorno metido hacia dentro una distancia d
  C3D.meter = (poli, d) => {
    const n = poli.length, s = area(poli) > 0 ? 1 : -1;
    return poli.map((P, i) => {
      const A = poli[(i + n - 1) % n], B = poli[(i + 1) % n];
      let ax = P[0] - A[0], ay = P[1] - A[1], bx = B[0] - P[0], by = B[1] - P[1];
      const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
      const n1x = -ay / la * s, n1y = ax / la * s, n2x = -by / lb * s, n2y = bx / lb * s, k = d / (1 + n1x * n2x + n1y * n2y);
      return [P[0] + (n1x + n2x) * k, P[1] + (n1y + n2y) * k];
    });
  };
  // un sólido hueco: la piel de fuera y, vuelta del revés, la del hueco de dentro
  C3D.cascara = (fuera, dentro) => fuera.mas(dentro.voltear());

  /* ---------- de la malla a lo que se pinta ---------- */
  // suelda vértices repetidos y saca aristas (con las normales de sus dos caras) y los cortes por los planos pedidos
  // sinAristas: solo las líneas de adorno (el terreno: tapa lo de detrás, pero sus curvas de nivel son las que se dibujan)
  function preparar(malla, cortes, sinAristas) {
    const v0 = malla.v, mapa = new Map(), v = [], re = new Int32Array(v0.length / 3);
    for (let i = 0; i < v0.length; i += 3) {
      const k = Math.round(v0[i] * 500) + "," + Math.round(v0[i + 1] * 500) + "," + Math.round(v0[i + 2] * 500);
      let j = mapa.get(k);
      if (j === undefined) { j = v.length / 3; v.push(v0[i], v0[i + 1], v0[i + 2]); mapa.set(k, j); }
      re[i / 3] = j;
    }
    const t = [], nrm = [];
    for (let i = 0; i < malla.t.length; i += 3) {
      const a = re[malla.t[i]], b = re[malla.t[i + 1]], c = re[malla.t[i + 2]];
      if (a === b || b === c || a === c) continue;
      const ux = v[b * 3] - v[a * 3], uy = v[b * 3 + 1] - v[a * 3 + 1], uz = v[b * 3 + 2] - v[a * 3 + 2];
      const wx = v[c * 3] - v[a * 3], wy = v[c * 3 + 1] - v[a * 3 + 1], wz = v[c * 3 + 2] - v[a * 3 + 2];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-9) continue;
      t.push(a, b, c); nrm.push(nx / l, ny / l, nz / l);
    }
    const nv = v.length / 3, ar = new Map();
    for (let f = 0; f < t.length / 3; f++) for (let k = 0; k < 3; k++) {
      const a = t[f * 3 + k], b = t[f * 3 + (k + 1) % 3], key = a < b ? a * nv + b : b * nv + a;
      const e = ar.get(key);
      if (e) e.push(f); else ar.set(key, [a, b, f]);
    }
    const L = [];
    const pon = (a, b, n1, n2, tipo) => L.push(a[0], a[1], a[2], b[0], b[1], b[2], n1[0], n1[1], n1[2], n2[0], n2[1], n2[2], tipo);
    const P = (i) => [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]], N = (f) => [nrm[f * 3], nrm[f * 3 + 1], nrm[f * 3 + 2]];
    let sueltas = 0;
    if (!sinAristas) for (const e of ar.values()) {
      const n1 = N(e[2]);
      if (e.length < 4) { sueltas++; pon(P(e[0]), P(e[1]), n1, [-n1[0], -n1[1], -n1[2]], 1); continue; }
      const n2 = N(e[3]), d = n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2];
      if (d > 0.99985) continue;
      pon(P(e[0]), P(e[1]), n1, n2, d < 0.82 ? 1 : 0);
    }
    const Z = [0, 0, 0];
    for (let i = 0; i < malla.l.length; i += 7) pon([malla.l[i], malla.l[i + 1], malla.l[i + 2]], [malla.l[i + 3], malla.l[i + 4], malla.l[i + 5]], Z, Z, malla.l[i + 6]);
    // cortes: cada triángulo que cruza el plano deja un segmento del contorno de la sección
    for (const [eje, pos, tipo] of cortes) {
      const q = pos + 1.3e-4;
      for (let f = 0; f < t.length; f += 3) {
        const pts = [];
        for (let k = 0; k < 3; k++) {
          const a = t[f + k] * 3, b = t[f + (k + 1) % 3] * 3, da = v[a + eje] - q, db = v[b + eje] - q;
          if (da * db < 0) { const s = da / (da - db); pts.push([v[a] + (v[b] - v[a]) * s, v[a + 1] + (v[b + 1] - v[a + 1]) * s, v[a + 2] + (v[b + 2] - v[a + 2]) * s]); }
        }
        if (pts.length === 2) { pts[0][eje] = pts[1][eje] = pos; pon(pts[0], pts[1], Z, Z, tipo); }
      }
    }
    const caja = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) { caja[k] = Math.min(caja[k], v[i + k]); caja[3 + k] = Math.max(caja[3 + k], v[i + k]); }
    return { v: new Float32Array(v), t: new Uint32Array(t), L: new Float32Array(L), caja, sueltas };
  }

  /* ---------- sombreadores ---------- */
  const RECORTE = `
uniform vec3 uClip; uniform vec4 uCil; uniform vec3 uCMin[4]; uniform vec3 uCMax[4]; uniform int uNC; uniform float uAlfa; uniform vec4 uDisco; uniform float uDiscoE;
float trama(vec2 p) {
  const float B[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);
  vec2 q = floor(mod(p, 4.));
  return (B[int(q.x + q.y * 4.)] + .5) / 16.;
}
void recortar(vec3 L) {
  if (uClip.x != 0. && L.z * uClip.x > 0.) discard;
  if (uClip.y != 0. && (L.x - uClip.z) * uClip.y > 0.) discard;
  if (uCil.w > .5 && L.x > uCil.x && L.x < uCil.y && length(L.yz) < uCil.z) discard;
  for (int i = 0; i < 4; i++) { if (i >= uNC) break; if (all(greaterThan(L, uCMin[i])) && all(lessThan(L, uCMax[i]))) discard; }
  if (uAlfa < .999 && uAlfa <= trama(gl_FragCoord.xy)) discard;
  // isla: más allá de un óvalo en planta, lo pintado se deshace en trama hasta desaparecer
  if (uDisco.w > 0.) { float r = length((L.xz - uDisco.xy) * vec2(1., uDiscoE)), k = 1. - smoothstep(uDisco.z, uDisco.w, r); if (k < .999 && k <= trama(gl_FragCoord.xy + 1.5)) discard; }
}`;
  const VS_R = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uM, uVP; uniform vec3 uTO, uTU, uTV; uniform float uTapa;
out vec3 vL; out vec3 vW;
void main() {
  vec3 p = uTapa > .5 ? uTO + uTU * aPos.x + uTV * aPos.y : aPos;
  vL = p; vec4 w = uM * vec4(p, 1.); vW = w.xyz; gl_Position = uVP * w;
}`;
  const FS_R = `#version 300 es
precision highp float;
in vec3 vL; in vec3 vW;
${RECORTE}
uniform vec3 uColor, uSombra, uTinta, uLuz, uOjo; uniform float uTapa; uniform vec3 uRay;
out vec4 o;
void main() {
  recortar(vL);
  vec3 c = uColor;
  if (uTapa > .5) {
    if (uRay.y != 0.) {
      vec2 q = uTapa > 1.5 ? vL.zy : vL.xy;
      float h = (q.x + q.y * uRay.y) / uRay.x, w = fwidth(h), d = abs(fract(h) - .5);
      float lin = 1. - smoothstep(.35 * w, 1.1 * w, d);
      lin = mix(lin, .3, smoothstep(.22, .5, w));
      c = mix(c, uTinta, lin * uRay.z);
    }
  } else {
    vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
    if (dot(n, uOjo - vW) < 0.) n = -n;
    float l = dot(n, uLuz);
    c = mix(uColor, uSombra, l > .3 ? 0. : (l > -.25 ? .5 : 1.));
  }
  o = vec4(c, 1.);
}`;
  // tipo de línea: 0 arista suave (solo si es contorno) · 1 arista viva · 2 adorno fino · 3 sección en Z · 4 rayo de luz · 5 sección en X · 6 eje
  const VS_L = `#version 300 es
layout(location=0) in vec2 aQ;
layout(location=1) in vec3 iA; layout(location=2) in vec3 iB; layout(location=3) in vec3 iN1; layout(location=4) in vec3 iN2; layout(location=5) in float iT;
uniform mat4 uM, uVP; uniform vec3 uOjo; uniform vec2 uRes; uniform float uGrosor, uSesgo; uniform vec2 uSec;
out vec3 vL; out float vD; out float vT;
void main() {
  vec4 wa = uM * vec4(iA, 1.), wb = uM * vec4(iB, 1.);
  float k = 1.; bool vis = true;
  if (iT < 1.5) {
    vec3 v = uOjo - (wa.xyz + wb.xyz) * .5; mat3 R = mat3(uM);
    bool cont = dot(R * iN1, v) * dot(R * iN2, v) <= 0.;
    if (iT < .5) vis = cont; else k = cont ? 1. : .58;
  } else if (iT < 2.5) k = .5;
  else if (iT < 3.5) { vis = uSec.x > .5; k = 1.1; }
  else if (iT > 4.5 && iT < 5.5) { vis = uSec.y > .5; k = 1.1; }
  else if (iT > 5.5) k = .62;
  vec4 ca = uVP * wa, cb = uVP * wb;
  vec2 sa = ca.xy / ca.w * uRes, sb = cb.xy / cb.w * uRes;
  vec2 d = sb - sa; float len = length(d);
  vec2 dir = len > 1e-5 ? d / len : vec2(1., 0.), nr = vec2(-dir.y, dir.x);
  vec4 c = mix(ca, cb, aQ.x);
  float g = uGrosor * k * .5;
  c.xy += (nr * aQ.y + dir * (aQ.x * 2. - 1.) * .5) * g / uRes * c.w;
  c.z -= uSesgo * c.w;
  gl_Position = vis ? c : vec4(2., 2., 2., 1.);
  vL = mix(iA, iB, aQ.x); vD = mix(iN1.x, iN1.y, aQ.x); vT = iT;
}`;
  const FS_L = `#version 300 es
precision highp float;
in vec3 vL; in float vD; in float vT;
${RECORTE}
uniform vec3 uColor; uniform float uT;
out vec4 o;
void main() {
  recortar(vL);
  if (vT > 3.5 && vT < 4.5 && fract((vD - uT) / 44.) > .84) discard;
  if (vT > 5.5) { float f = fract(vD / 34.); if (f > .62 && (f < .74 || f > .86)) discard; }   // eje: raya y punto
  o = vec4(uColor, 1.);
}`;

  // capturas sobre las piezas: un cuadrilátero con la imagen. Sin revelar es una trama de puntos de tinta, como un grabado; revelada, la imagen
  const VS_T = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uM, uVP; uniform vec3 uTO, uTU, uTV;
out vec3 vL; out vec2 vUV;
void main() { vec3 p = uTO + uTU * aPos.x + uTV * aPos.y; vL = p; vUV = aPos.xy; gl_Position = uVP * (uM * vec4(p, 1.)); }`;
  const FS_T = `#version 300 es
precision highp float;
in vec3 vL; in vec2 vUV;
${RECORTE}
uniform sampler2D uTex; uniform vec4 uRec; uniform vec2 uRej; uniform float uRev, uNoche; uniform vec3 uPapel, uTinta;
out vec4 o;
void main() {
  recortar(vL);
  vec2 uv = vec2(mix(uRec.x, uRec.z, vUV.x), mix(uRec.w, uRec.y, vUV.y));
  vec3 c = texture(uTex, uv).rgb;
  vec3 m = textureLod(uTex, uv, 3.).rgb;
  float l = dot(m, vec3(.299, .587, .114)), k = uNoche > .5 ? l : 1. - l;
  vec2 g = vUV * uRej, q = fract(g) - .5;
  float aa = length(fwidth(g)) * .7, r = sqrt(clamp(k * 1.15 - .04, 0., 1.)) * .6;
  float pt = 1. - smoothstep(r - aa, r + aa, length(q));
  vec3 tr = mix(uPapel, uTinta, pt * .9);
  o = vec4(mix(tr, c, uRev), 1.);
}`;

  /* ---------- el motor ---------- */
  class Motor {
    constructor(lienzo) {
      const gl = (this.gl = lienzo.getContext("webgl2", { antialias: true, stencil: true, alpha: true, premultipliedAlpha: true }));
      if (!gl) throw new Error("sin WebGL2");
      this.lienzo = lienzo;
      this.pr = this.programa(VS_R, FS_R);
      this.pl = this.programa(VS_L, FS_L);
      this.pt = this.programa(VS_T, FS_T);
      // cuadrado unidad: la tapa de los cortes
      this.vaoTapa = gl.createVertexArray(); gl.bindVertexArray(this.vaoTapa);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      // tira de cuatro vértices que se estira sobre cada arista
      this.tira = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.tira);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 0, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      this.vacio = { cil: [0, 0, 0, 0], cmin: new Float32Array(12), cmax: new Float32Array(12), nc: 0 };
      this.sinDisco = [0, 0, 0, 0];
    }
    programa(vs, fs) {
      const gl = this.gl, p = gl.createProgram();
      for (const [tipo, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(tipo); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const nombre = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, ""); u[nombre] = gl.getUniformLocation(p, nombre); }
      return { p, u };
    }
    // sube una malla; cortes: planos [eje, posición, tipo de línea] de los que se quiere el contorno de la sección
    pieza(malla, cortes = [], dinamica = false, sinAristas = false) {
      const gl = this.gl, h = { vao: gl.createVertexArray(), vaoL: gl.createVertexArray(), bv: gl.createBuffer(), bi: gl.createBuffer(), bl: gl.createBuffer(), cortes, sinAristas, uso: dinamica ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW };
      gl.bindVertexArray(h.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, h.bv); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, h.bi);
      this.vaoLineas(h.vaoL, h.bl);
      gl.bindVertexArray(null);
      this.rehacer(h, malla);
      return h;
    }
    vaoLineas(vao, buf) {
      const gl = this.gl;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.tira); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      [[1, 3, 0], [2, 3, 12], [3, 3, 24], [4, 3, 36], [5, 1, 48]].forEach(([loc, n, off]) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 52, off); gl.vertexAttribDivisor(loc, 1); });
    }
    rehacer(h, malla) {
      const gl = this.gl, d = preparar(malla, h.cortes, h.sinAristas);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, h.bv); gl.bufferData(gl.ARRAY_BUFFER, d.v, h.uso);
      gl.bindVertexArray(h.vao); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, d.t, h.uso); gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, h.bl); gl.bufferData(gl.ARRAY_BUFFER, d.L, h.uso);
      h.nI = d.t.length; h.nL = d.L.length / 13; h.caja = d.caja; h.sueltas = d.sueltas;
      return h;
    }
    // líneas sueltas que cambian en cada fotograma (los rayos de luz)
    lineas(max) {
      const gl = this.gl, h = { vaoL: gl.createVertexArray(), bl: gl.createBuffer(), datos: new Float32Array(max * 13), nL: 0, nI: 0 };
      gl.bindBuffer(gl.ARRAY_BUFFER, h.bl); gl.bufferData(gl.ARRAY_BUFFER, h.datos.byteLength, gl.DYNAMIC_DRAW);
      this.vaoLineas(h.vaoL, h.bl); gl.bindVertexArray(null);
      return h;
    }
    // una imagen, un lienzo o un vídeo hecho textura; con «vivo» (vídeo, lienzo que cambia) se vuelve a subir con actualizar()
    textura(fuente, vivo = false) {
      const gl = this.gl, t = { tx: gl.createTexture(), listo: false, vivo, fuente, w: 1, h: 1 };
      gl.bindTexture(gl.TEXTURE_2D, t.tx);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const an = gl.getExtension("EXT_texture_filter_anisotropic");
      if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      return t;
    }
    actualizar(t) {
      const gl = this.gl, f = t.fuente;
      const w = f.videoWidth || f.naturalWidth || f.width, h = f.videoHeight || f.naturalHeight || f.height;
      if (!w || !h) return false;
      gl.bindTexture(gl.TEXTURE_2D, t.tx);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, f);
      gl.generateMipmap(gl.TEXTURE_2D);
      t.w = w; t.h = h; t.listo = true;
      return true;
    }
    subirLineas(h) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, h.bl); gl.bufferSubData(gl.ARRAY_BUFFER, 0, h.datos, 0, h.nL * 13); }
    recorte(u, d) {
      const gl = this.gl, hu = d.huecos || this.vacio;
      gl.uniformMatrix4fv(u.uM, false, d.m);
      gl.uniform3f(u.uClip, d.cz || 0, d.cx || 0, d.px || 0);
      gl.uniform4fv(u.uCil, hu.cil); gl.uniform1i(u.uNC, hu.nc);
      if (hu.nc) { gl.uniform3fv(u.uCMin, hu.cmin); gl.uniform3fv(u.uCMax, hu.cmax); }
      gl.uniform1f(u.uAlfa, d.alfa === undefined ? 1 : d.alfa);
      gl.uniform4fv(u.uDisco, d.disco || this.sinDisco); gl.uniform1f(u.uDiscoE, d.discoE || 1);
    }
    // qué elemento de la lista hay bajo un punto (nx, ny de -1 a 1): se pinta ese único píxel, con un color por elemento
    elegir(e, nx, ny) {
      const gl = this.gl;
      if (!this.fbo) {
        this.fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
        const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tx, 0);
        const rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, 1, 1);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
        this.pixel = new Uint8Array(4);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.viewport(0, 0, 1, 1); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      // sin descartar caras traseras: en un corte, la cara de dentro cuenta como la pieza
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.POLYGON_OFFSET_FILL);
      const W = this.lienzo.width, H = this.lienzo.height, u = this.pr.u;
      // la misma proyección, ampliada hasta que ese píxel llena el lienzo de 1 × 1
      const vp = M4.mul([W, 0, 0, 0, 0, H, 0, 0, 0, 0, 1, 0, -nx * W, -ny * H, 0, 1], e.vp);
      gl.useProgram(this.pr.p);
      gl.uniformMatrix4fv(u.uVP, false, vp); gl.uniform3fv(u.uOjo, e.ojo); gl.uniform3fv(u.uLuz, e.luz); gl.uniform1f(u.uTapa, 0);
      e.lista.forEach((d, i) => {
        if (!d.h.nI || d.oculto || i > 253 || (d.alfa !== undefined && d.alfa < 0.6)) return;
        this.recorte(u, d); gl.uniform1f(u.uAlfa, 1);
        const c = [(i + 1) / 255, 0, 1]; gl.uniform3fv(u.uColor, c); gl.uniform3fv(u.uSombra, c);
        gl.bindVertexArray(d.h.vao); gl.drawElements(gl.TRIANGLES, d.h.nI, gl.UNSIGNED_INT, 0);
      });
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(null);
      return this.pixel[3] ? this.pixel[0] - 1 : -1;
    }
    // e: { vp, ojo, luz, tinta, t, grosor, lista: [{ h, m, cz, cx, px, alfa, color, sombra, linea, tapa, ray, huecos }] }
    pintar(e) {
      const gl = this.gl, W = this.lienzo.width, H = this.lienzo.height;
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 0); gl.clearStencil(0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND);
      // rellenos y tapas
      let u = this.pr.u;
      gl.useProgram(this.pr.p);
      gl.uniformMatrix4fv(u.uVP, false, e.vp); gl.uniform3fv(u.uOjo, e.ojo); gl.uniform3fv(u.uLuz, e.luz); gl.uniform3fv(u.uTinta, e.tinta);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2);
      for (const d of e.lista) {
        const h = d.h;
        if (!h.nI) continue;
        this.recorte(u, d);
        gl.uniform3fv(u.uColor, d.color); gl.uniform3fv(u.uSombra, d.sombra); gl.uniform1f(u.uTapa, 0);
        gl.enable(gl.CULL_FACE); gl.bindVertexArray(h.vao);
        // «oculto»: solo tapa (escribe la profundidad) y deja ver el papel
        if (d.oculto) gl.colorMask(false, false, false, false);
        gl.drawElements(gl.TRIANGLES, h.nI, gl.UNSIGNED_INT, 0);
        if (d.oculto) { gl.colorMask(true, true, true, true); continue; }
        if (!d.tapa || !(d.cz || d.cx)) continue;
        // una tapa por plano. Cuenta de caras en la plantilla con SOLO ese plano de corte: donde el rayo de vista
        // lo cruza por dentro del sólido, queda distinta de cero. Con los dos planos a la vez, la sección de uno se colaba en el otro
        const c = h.caja, g = 4;
        gl.uniform3fv(u.uRay, d.ray); gl.uniform3fv(u.uTinta, d.tinta || e.tinta);
        gl.enable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);
        for (let plano = 1; plano <= 2; plano++) {
          if (plano === 1 ? !d.cz : !(d.cx && d.tapaX)) continue;
          gl.clear(gl.STENCIL_BUFFER_BIT);
          gl.colorMask(false, false, false, false); gl.depthMask(false); gl.disable(gl.DEPTH_TEST);
          gl.stencilFunc(gl.ALWAYS, 0, 255);
          gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.DECR_WRAP); gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.INCR_WRAP);
          // sin agujeros ni trama: si no, las caras de un lado y otro no casan
          if (plano === 1) gl.uniform3f(u.uClip, d.cz, 0, 0); else gl.uniform3f(u.uClip, 0, d.cx, d.px);
          gl.uniform4f(u.uCil, 0, 0, 0, 0); gl.uniform1i(u.uNC, 0); gl.uniform1f(u.uAlfa, 1); gl.uniform1f(u.uTapa, 0);
          gl.bindVertexArray(h.vao);
          gl.drawElements(gl.TRIANGLES, h.nI, gl.UNSIGNED_INT, 0);
          this.recorte(u, d);
          gl.colorMask(true, true, true, true); gl.depthMask(true); gl.enable(gl.DEPTH_TEST);
          gl.stencilFunc(gl.NOTEQUAL, 0, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
          gl.bindVertexArray(this.vaoTapa);
          gl.uniform3fv(u.uColor, d.tapa); gl.uniform1f(u.uTapa, plano);
          if (plano === 1) { gl.uniform3f(u.uTO, c[0] - g, c[1] - g, 0); gl.uniform3f(u.uTU, c[3] - c[0] + 2 * g, 0, 0); gl.uniform3f(u.uTV, 0, c[4] - c[1] + 2 * g, 0); }
          else { gl.uniform3f(u.uTO, d.px, c[1] - g, c[2] - g); gl.uniform3f(u.uTU, 0, c[4] - c[1] + 2 * g, 0); gl.uniform3f(u.uTV, 0, 0, c[5] - c[2] + 2 * g); }
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
        gl.disable(gl.STENCIL_TEST);
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
      // capturas: un cuadrilátero cada una, un pelo por delante de la cara en la que van
      let pt = null;
      for (const d of e.lista) {
        if (!d.tex) continue;
        for (const q of d.tex) {
          if (!q.t.listo) continue;
          if (!pt) {
            pt = this.pt; u = pt.u; gl.useProgram(pt.p); gl.disable(gl.CULL_FACE);
            gl.uniformMatrix4fv(u.uVP, false, e.vp); gl.uniform3fv(u.uPapel, e.papel || [1, 1, 1]); gl.uniform3fv(u.uTinta, e.tinta); gl.uniform1f(u.uNoche, e.noche ? 1 : 0);
            gl.uniform1i(u.uTex, 0); gl.activeTexture(gl.TEXTURE0); gl.bindVertexArray(this.vaoTapa);
          }
          this.recorte(u, d);
          gl.bindTexture(gl.TEXTURE_2D, q.t.tx);
          gl.uniform3fv(u.uTO, q.o); gl.uniform3fv(u.uTU, q.u); gl.uniform3fv(u.uTV, q.v);
          gl.uniform4fv(u.uRec, q.rec || [0, 0, 1, 1]); gl.uniform2fv(u.uRej, q.rej || [60, 34]); gl.uniform1f(u.uRev, q.rev === undefined ? 1 : q.rev);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }
      // líneas
      u = this.pl.u;
      gl.useProgram(this.pl.p); gl.disable(gl.CULL_FACE);
      gl.uniformMatrix4fv(u.uVP, false, e.vp); gl.uniform3fv(u.uOjo, e.ojo); gl.uniform2f(u.uRes, W / 2, H / 2);
      gl.uniform1f(u.uSesgo, e.sesgo); gl.uniform1f(u.uT, e.t);
      for (const d of e.lista) {
        const h = d.h;
        if (!h.nL) continue;
        this.recorte(u, d);
        gl.uniform3fv(u.uColor, d.linea); gl.uniform1f(u.uGrosor, e.grosor * (d.grueso || 1));
        gl.uniform2f(u.uSec, d.cz && d.tapa ? 1 : 0, d.cx && d.tapaX ? 1 : 0);
        gl.bindVertexArray(h.vaoL);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, h.nL);
      }
      gl.bindVertexArray(null);
    }
  }
  C3D.Motor = Motor;
})();
