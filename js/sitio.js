(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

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
    })));
    $$("[data-paso]", visor).forEach((b) => b.addEventListener("click", () => { i += Number(b.dataset.paso); mostrar(); }));
    $(".visor__cerrar", visor).addEventListener("click", () => visor.close());
    visor.addEventListener("click", (e) => { if (e.target === visor || e.target.tagName === "FIGURE") visor.close(); });
    visor.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") { i++; mostrar(); }
      if (e.key === "ArrowLeft") { i--; mostrar(); }
    });
    visor.addEventListener("close", () => { img.removeAttribute("src"); });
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

  const anio = $("[data-anio]");
  if (anio) anio.textContent = new Date().getFullYear();
})();
