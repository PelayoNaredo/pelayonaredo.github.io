(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // scroll con inercia (Lenis, el mismo ajuste que la web de Glassbar): solo con ratón y sin «reducir movimiento»
  const lenis = window.Lenis && matchMedia("(pointer: fine)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches
    ? new window.Lenis({ duration: 1.05, prevent: (n) => !!n.closest?.("dialog,[data-lenis-prevent]") }) : null;
  if (lenis) {
    window.__lenis = lenis;
    const bucle = (t) => { lenis.raf(t); requestAnimationFrame(bucle); };
    requestAnimationFrame(bucle);
    // enlaces internos que nadie más gobierna (índices, «saltar al contenido»): también con inercia
    document.addEventListener("click", (e) => {
      const a = e.target.closest?.('a[href^="#"]');
      if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const id = decodeURIComponent(a.getAttribute("href").slice(1));
      const el = id ? document.getElementById(id) : document.body;
      if (!el) return;
      e.preventDefault();
      if (id) history.pushState(null, "", "#" + id);
      lenis.scrollTo(id ? el : 0, { offset: -((cabecera && cabecera.offsetHeight) || 0) - 16 });
      if (id && el.matches("#contenido, main")) el.focus?.({ preventScroll: true });
    });
  }

  // menú en móvil
  const cabecera = $(".cabecera");
  const boton = $(".nav-boton");
  if (cabecera && boton) {
    boton.addEventListener("click", () => {
      const abierto = cabecera.classList.toggle("abierta");
      boton.setAttribute("aria-expanded", String(abierto));
    });
    $$(".nav a", cabecera).forEach((a) => a.addEventListener("click", () => {
      cabecera.classList.remove("abierta");
      boton.setAttribute("aria-expanded", "false");
    }));
  }

  // antes / después
  $$(".comparar").forEach((c) => {
    const r = $("input", c);
    const poner = () => {
      c.style.setProperty("--corte", r.value + "%");
      const asa = $(".comparar__asa", c);
      if (asa) asa.style.left = r.value + "%";
    };
    r.addEventListener("input", poner);
    poner();
  });

  // visor de imágenes
  const grupos = new Map();
  $$("[data-visor]").forEach((a) => {
    const g = a.dataset.visor;
    if (!grupos.has(g)) grupos.set(g, []);
    grupos.get(g).push(a);
  });
  if (grupos.size) {
    const visor = document.createElement("dialog");
    visor.className = "visor";
    visor.setAttribute("aria-label", "Visor de imágenes");
    visor.innerHTML = `
      <button class="visor__cerrar" type="button" aria-label="Cerrar"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 4l12 12M16 4 4 16"/></svg></button>
      <figure><img alt="" /></figure>
      <div class="visor__barra"><p></p><div class="visor__nav">
        <button type="button" data-paso="-1" aria-label="Anterior"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12.5 4 6.5 10l6 6"/></svg></button>
        <button type="button" data-paso="1" aria-label="Siguiente"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m7.5 4 6 6-6 6"/></svg></button>
      </div></div>`;
    document.body.append(visor);
    const img = $("img", visor), pie = $("p", visor);
    let lista = [], i = 0;
    const mostrar = () => {
      const visibles = lista.filter((a) => !a.hidden);
      const a = visibles[(i + visibles.length) % visibles.length];
      i = visibles.indexOf(a);
      img.src = a.getAttribute("href");
      img.alt = $("img", a)?.alt || "";
      pie.textContent = a.dataset.pie || img.alt;
      $(".visor__nav", visor).hidden = visibles.length < 2;
    };
    grupos.forEach((enlaces) => enlaces.forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      lista = enlaces;
      i = enlaces.filter((x) => !x.hidden).indexOf(a);
      mostrar();
      visor.showModal();
      lenis?.stop();
    })));
    $$("[data-paso]", visor).forEach((b) => b.addEventListener("click", () => { i += Number(b.dataset.paso); mostrar(); }));
    $(".visor__cerrar", visor).addEventListener("click", () => visor.close());
    visor.addEventListener("click", (e) => { if (e.target === visor || e.target.tagName === "FIGURE") visor.close(); });
    visor.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") { i++; mostrar(); }
      if (e.key === "ArrowLeft") { i--; mostrar(); }
    });
    visor.addEventListener("close", () => { img.removeAttribute("src"); lenis?.start(); });
  }

  // filtros de la galería
  const filtros = $(".filtros");
  if (filtros) {
    $$("button", filtros).forEach((b) => b.addEventListener("click", () => {
      $$("button", filtros).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      const f = b.dataset.filtro;
      $$(".galeria a").forEach((a) => { a.hidden = f !== "todo" && !a.dataset.tipo.split(" ").includes(f); });
    }));
  }

  // formulario de contacto (Formspree)
  const form = $("#formulario");
  if (form) {
    const estado = $(".estado", form);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const enviar = $("button[type=submit]", form);
      enviar.disabled = true;
      estado.className = "estado";
      estado.textContent = "Enviando…";
      try {
        const r = await fetch(form.action, { method: "POST", body: new FormData(form), headers: { Accept: "application/json" } });
        if (!r.ok) throw new Error(String(r.status));
        form.reset();
        estado.classList.add("ok");
        estado.textContent = "Mensaje enviado. Te respondo por correo.";
      } catch {
        estado.classList.add("mal");
        estado.textContent = "No se ha podido enviar. Prueba otra vez o escríbeme a naredo43@gmail.com.";
      } finally {
        enviar.disabled = false;
      }
    });
  }

  // recorrido: cada bloque recibe --e (0-1) según cuánto ha entrado en pantalla
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const TIPOS = [
      ["r-medio", ".proyecto__media, .fotos-portada, .agp-portada > img, .modulo video"],
      ["r-barrido", ".perfil"],
      ["r-grupo", ".proyecto__texto, .hitos, .herramientas, .lista-recientes"],
      ["r-texto", ".seccion__cabeza > *, .proyecto__cabeza, .anteriores, .fotos-pie, .contacto > *, .portadilla > *, .filtros, .galeria, .ficha-equipo, .modulo > :not(video), .agp-portada > :not(img)"],
    ];
    const vistos = new Set();
    const bloques = [];
    // en el mapa el contenido va en burbujas: lo mueve lineas.js
    const enMapa = document.documentElement.classList.contains("mapa");
    for (const [clase, sel] of enMapa ? [] : TIPOS) {
      for (const el of $$(sel)) {
        if (vistos.has(el)) continue;
        vistos.add(el);
        el.classList.add(clase);
        if (clase === "r-grupo") [...el.children].forEach((h, i) => h.style.setProperty("--d", Math.min(i * 0.09, 0.5).toFixed(2)));
        const medio = clase !== "r-texto" && clase !== "r-grupo";
        bloques.push({ el, ini: medio ? 0.98 : 0.95, fin: medio ? 0.4 : 0.62, e: -1 });
      }
    }
    document.documentElement.classList.add("recorrido");
    const portada = $(".portada");
    const textoPortada = $(".portada__texto");
    const medioDe = (el) => el.classList.contains("r-medio");
    const T = window.__tres;
    const arribaDe = T ? (el) => T.arriba(el) : (el) => el.getBoundingClientRect().top + scrollY;
    if (T) T.registrar(bloques.map((b) => b.el));
    const suave = (t) => t * t * (3 - 2 * t);
    const limitar = (t) => Math.min(1, Math.max(0, t));
    let pendiente = false;
    const pintar = () => {
      pendiente = false;
      const vh = innerHeight, y = scrollY;
      const max = document.documentElement.scrollHeight - vh;
      for (const b of bloques) {
        const arriba = arribaDe(b.el);
        const fin = Math.min(arriba - vh * b.fin, max);
        const ini = Math.min(arriba - vh * b.ini, fin - vh * 0.2);
        const e = suave(limitar((y - ini) / (fin - ini)));
        if (Math.abs(e - b.e) > 1e-3) { b.e = e; b.el.style.setProperty("--e", e.toFixed(3)); b.el.__e = e; b.el.__medio = medioDe(b.el); }
      }
      if (portada && textoPortada) {
        const r = portada.getBoundingClientRect();
        const hp = T ? limitar(y / Math.max(1, T.heroLen() * 0.7)) : limitar(-r.top / Math.max(1, r.height - vh));
        if (T) portada.style.visibility = hp > 0.98 ? "hidden" : "";
        portada.style.setProperty("--h", hp.toFixed(3));
        portada.__h = hp;
        textoPortada.__e = limitar(1 - hp * 1.5);
      }
    };
    const pedir = () => { if (!pendiente) { pendiente = true; requestAnimationFrame(pintar); } };
    addEventListener("scroll", pedir, { passive: true });
    addEventListener("resize", pedir);
    addEventListener("load", pedir);
    pintar();
  }

  // vídeos: no se descargan hasta acercarse, y solo corren mientras se ven (con «reducir movimiento», quietos y con controles)
  const videos = $$("video[data-src]");
  if (videos.length) {
    const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const cargar = (v) => { if (v.dataset.src) { v.src = v.dataset.src; delete v.dataset.src; } };
    if (!("IntersectionObserver" in window)) videos.forEach((v) => { cargar(v); if (!quieto) v.play().catch(() => {}); });
    else {
      const cerca = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { cargar(e.target); cerca.unobserve(e.target); } }), { rootMargin: "600px 0px" });
      const visto = new IntersectionObserver((es) => es.forEach((e) => {
        if (quieto) return;
        if (e.isIntersecting) { cargar(e.target); e.target.play().catch(() => {}); } else e.target.pause();
      }), { threshold: 0.15 });
      videos.forEach((v) => { if (quieto) v.controls = true; cerca.observe(v); visto.observe(v); });
    }
  }

  const anio = $("[data-anio]");
  if (anio) anio.textContent = new Date().getFullYear();
})();
