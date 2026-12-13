/* =====================================================================
   VENTA CON CASHEA  (módulo independiente — se carga al final, después de masvendidos.js)
   - Vende productos del inventario con Cashea: el cliente paga la inicial y el resto lo
     financia Cashea en cuotas que el cliente paga en la app de Cashea.
   - Descuenta el stock y crea una factura normal (aparece en Historial, Caja, Más vendidos,
     sincroniza con la nube y se puede anular como cualquier otra).
   - «Por cobrar a Cashea»: lo que Cashea aún debe depositarle a la tienda.
   - No toca ni reemplaza ninguna función existente: solo agrega y envuelve con seguridad.
     Si algo fallara aquí, el resto de la app sigue funcionando igual.
   - No requiere cambios en la base de datos (guarda los datos dentro de la propia factura: f.cashea).
   ===================================================================== */
(function () {
  if (window.__casheaMod) return; window.__casheaMod = true;
  try {
    if (typeof ROUTES === 'undefined' || typeof ACT === 'undefined' || typeof INP === 'undefined' || typeof S === 'undefined' || typeof ICONS === 'undefined') return;

    /* ---------- valores por defecto (editables por el dueño en Cashea > Configuración) ---------- */
    const NIV = ['Nivel 1 · Semilla', 'Nivel 2 · Raíz', 'Nivel 3 · Hoja', 'Nivel 4 · Tronco', 'Nivel 5 · Árbol', 'Nivel 6 · Araguaney'];
    const NIV_PCT = [60, 50, 40, 40, 40, 40];
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const addD = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d.toISOString()); };
    const isOwn = () => { try { return isOwner(); } catch (e) { return false; } };
    const cfg = () => {
      const c = (S.config && S.config.cashea) || {};
      const niveles = NIV_PCT.map((d, i) => { const v = c.niveles && c.niveles[i]; return (v === undefined || v === null || v === '' || !isFinite(+v)) ? d : clamp(+v, 0, 99); });
      return { niveles, cuotas: clamp(Math.floor(+c.cuotas) || 3, 1, 12), dias: clamp(Math.floor(+c.dias) || 14, 1, 60), comision: clamp(isFinite(+c.comision) ? +c.comision : 0, 0, 50) };
    };
    if (!ICONS.cashea) ICONS.cashea = '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/>';

    /* ---------- estado de la pantalla (solo en memoria) ---------- */
    const CS0 = () => ({ items: [], clienteId: '', desc: '', nivel: '', pct: '', cuotas: String(cfg().cuotas), dias: String(cfg().dias), ref: '', met: 'Efectivo' });
    const CS = Object.assign({ tab: 'vender', q: '', cat: 'Todas', fq: 'pend' }, CS0());
    const resetCS = () => Object.assign(CS, CS0());

    const mkPlan = (fin, k, dias, base) => { const b = r2(fin / k); return Array.from({ length: k }, (_, i) => ({ n: i + 1, de: k, fecha: addD(base, dias * (i + 1)), monto: i === k - 1 ? r2(fin - b * (k - 1)) : b })); };

    function calc() {
      const cf = cfg();
      const lines = CS.items.map(i => { const p = prod(i.pid); return p ? { pid: i.pid, qty: i.qty, p, pr: p.precio, tot: r2(p.precio * i.qty) } : null; }).filter(Boolean);
      const n = sum(lines.map(l => l.qty)), subtotal = r2(sum(lines.map(l => l.tot)));
      const dp = clamp(num(CS.desc), 0, 100), desc = r2(subtotal * dp / 100), total = r2(subtotal - desc);
      const raw = String(CS.pct == null ? '' : CS.pct).trim().replace(',', '.');
      const pv = parseFloat(raw), pctNum = raw !== '' && isFinite(pv);
      const pctOk = pctNum && pv >= 0 && pv < 100, pctBad = pctNum && !pctOk;
      const pct = pctOk ? pv : 0;
      const inicial = pctOk ? r2(total * pct / 100) : 0, fin = r2(total - inicial);
      const k = clamp(Math.floor(num(CS.cuotas)) || 1, 1, 12), dias = clamp(Math.floor(num(CS.dias)) || cf.dias, 1, 60);
      const via = CS.met === 'Cashea';
      const porCobrar = r2(fin + (via ? inicial : 0)), comision = r2(total * cf.comision / 100), neto = Math.max(0, r2(porCobrar - comision));
      return { lines, n, subtotal, dp, desc, total, pctOk, pctBad, pct, inicial, fin, k, dias, via, porCobrar, comPct: cf.comision, comision, neto, plan: pctOk ? mkPlan(fin, k, dias, todayStr()) : [], ahora: via ? 0 : inicial };
    }

    /* ---------- estilos propios (solo clases cs-) ---------- */
    const STYLE = `<style>
.cs-k{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:4px 0 14px}.cs-k div{background:var(--card,#fff);border:1px solid var(--line,#e6e8ef);border-radius:14px;padding:11px 13px}.cs-k small{display:block;color:var(--muted,#6b7280);font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.4px}.cs-k b{font-size:19px}
.cs-box{background:#f8fafc;border:1px solid var(--line,#e6e8ef);border-radius:14px;padding:12px 14px;margin:12px 0}
.cs-pl{display:flex;justify-content:space-between;font-size:13px;padding:3px 0;color:#475569}
.cs-g6{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.cs-sm{font-size:12px;color:var(--muted,#6b7280)}</style>`;

    /* ---------- datos de Cashea ---------- */
    const casheaFacs = () => S.facturas.filter(f => f && f.cashea && f.estado !== 'ANULADA');
    const pendList = () => casheaFacs().filter(f => !f.cashea.liq);
    const hace = iso => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 864e5));
    const comReal = f => { const k = f.cashea; return k.liq ? Math.max(0, r2(k.porCobrar - (+k.liqMonto || 0))) : (+k.comision || 0); };

    /* =====================================================================
       PANTALLA: VENDER CON CASHEA
       ===================================================================== */
    function drawGrid() {
      if (!$('#cs-grid')) return;
      $('#cs-chips').innerHTML = ['Todas', ...S.categorias].map(c => `<button class="chip ${CS.cat === c ? 'active' : ''}" data-act="csCat" data-c="${esc(c)}">${esc(c)}</button>`).join('');
      const q = CS.q.trim().toLowerCase();
      const list = S.productos.filter(p => (CS.cat === 'Todas' || p.categoria === CS.cat) && (!q || ((p.nombre || '') + ' ' + (p.sku || '') + ' ' + (p.variante || '')).toLowerCase().includes(q)));
      $('#cs-grid').innerHTML = list.map(p => {
        const inCart = (CS.items.find(i => i.pid === p.id) || {}).qty || 0, [k, t] = stockBadge(p);
        return `<div class="pcard ${p.stock <= 0 ? 'sold' : ''} ${inCart ? 'incart' : ''}" data-act="csAdd" data-id="${p.id}"><div class="pimg">${thumb(p)}${inCart ? `<span class="qtybadge">${inCart}</span>` : `<span class="badge ${k}">${t}</span>`}</div>
        <div class="pbody"><div class="pname">${esc(p.nombre)}</div><div class="pmeta">${esc(p.variante || p.categoria)}</div><div class="pprice">${money(p.precio)}</div></div></div>`;
      }).join('') || `<div class="empty" style="grid-column:1/-1">${ic('box')}<b>${S.productos.length ? 'Sin resultados' : 'No hay productos'}</b>${S.productos.length ? '' : 'Agrega productos en Inventario para poder vender.'}</div>`;
    }

    function drawCart() {
      const el = $('#cs-cart'); if (!el) return;
      const c = calc(), cf = cfg();
      const clientes = S.clientes.filter(x => !x.vendedor).sort((a, b) => a.nombre.localeCompare(b.nombre));
      el.innerHTML = `<div class="dh" style="margin-bottom:8px"><h2 style="font-size:17px">${ic('cashea')} Venta con Cashea</h2>${c.n ? `<button class="btn sm danger" data-act="csClear">Vaciar</button>` : ''}<button class="iconbtn cart-close" data-act="csToggle" aria-label="Cerrar">${ic('x')}</button></div>
  <div>${c.lines.map(l => `<div class="cl"><div class="th">${thumb(l.p)}</div><div class="nm">${esc(l.p.nombre)}<small>${money(l.pr)} c/u${l.p.variante ? ' · ' + esc(l.p.variante) : ''}</small></div>
    <div style="text-align:right"><div class="step"><button data-act="csQty" data-id="${l.pid}" data-d="-1">−</button><b>${l.qty}</b><button data-act="csQty" data-id="${l.pid}" data-d="1">+</button></div><div class="b small" style="margin-top:3px">${money(l.tot)}</div></div></div>`).join('')
          || `<div class="empty" style="padding:22px 6px">${ic('cart')}<b>Cuenta vacía</b>Toca los productos para agregarlos.</div>`}</div>
  <div class="f" style="margin-top:12px"><label class="l">Cliente</label><div class="row"><select class="in" data-input="csCli"><option value="">Cliente de mostrador</option>${clientes.map(x => `<option value="${x.id}" ${CS.clienteId === x.id ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select><button class="btn soft" style="flex:none;padding:11px 13px" data-act="csCliNew">${ic('plus')}</button></div></div>
  <div class="row"><div class="f"><label class="l">Nivel del cliente en Cashea</label><select class="in" data-input="csNivel"><option value="">— Elige el nivel —</option>${NIV.map((n, i) => `<option value="${i}" ${CS.nivel === String(i) ? 'selected' : ''}>${n} (${cf.niveles[i]}%)</option>`).join('')}<option value="x" ${CS.nivel === 'x' ? 'selected' : ''}>Otro / según la app</option></select></div>
  <div class="f" style="max-width:120px"><label class="l">% de inicial</label><input class="in" id="cs-pct" type="number" min="0" max="99" step="0.01" inputmode="decimal" data-input="csPct" value="${esc(CS.pct)}" placeholder="0"></div></div>
  <div class="row"><div class="f"><label class="l">N.º de cuotas</label><input class="in" type="number" min="1" max="12" inputmode="numeric" data-input="csCuotas" value="${esc(CS.cuotas)}"></div>
  <div class="f"><label class="l">Una cuota cada (días)</label><input class="in" type="number" min="1" max="60" inputmode="numeric" data-input="csDias" value="${esc(CS.dias)}"></div></div>
  <div class="row"><div class="f"><label class="l">Descuento (%)</label><input class="in" type="number" min="0" max="100" inputmode="decimal" data-input="csDesc" value="${esc(CS.desc)}" placeholder="0"></div>
  <div class="f"><label class="l">La inicial se paga…</label><select class="in" data-input="csMet">${METODOS.map(m => `<option ${CS.met === m ? 'selected' : ''}>${m}</option>`).join('')}<option value="Cashea" ${CS.met === 'Cashea' ? 'selected' : ''}>En la app de Cashea</option></select></div></div>
  <div class="f"><label class="l">Referencia / N.º de orden en Cashea (opcional)</label><input class="in" data-input="csRef" value="${esc(CS.ref)}" placeholder="Para cuadrar con el depósito"></div>
  <div class="totals" id="cs-totals"></div>
  <button class="btn block" id="cs-go" data-act="csCheckout" style="padding:15px;font-size:16px"></button>`;
      drawTotals();
    }

    function drawTotals() {
      const c = calc(), own = isOwn(), t = $('#cs-totals');
      if (t) {
        t.innerHTML = `<div class="tr"><span>Subtotal (${c.n} art.)</span><span>${money(c.subtotal)}</span></div>${c.dp ? `<div class="tr"><span>Descuento ${c.dp}%</span><span>−${money(c.desc)}</span></div>` : ''}
      <div class="tr big"><span>Total de la compra</span><span>${money(c.total)}</span></div>
      ${c.pctOk ? `<div class="tr" style="margin-top:6px"><span>Inicial ${c.pct}% ${c.via ? '(la cobra Cashea)' : '· se cobra ahora'}</span><b>${money(c.inicial)}</b></div>
      <div class="tr"><span>Financia Cashea</span><b>${money(c.fin)}</b></div>
      ${c.plan.map(p => `<div class="cs-pl"><span>Cuota ${p.n} de ${p.de} · ${fdate(p.fecha + 'T12:00:00')}</span><span>${money(p.monto)}</span></div>`).join('')}
      <div class="cs-sm" style="margin-top:2px">Las cuotas las paga el cliente en la app de Cashea.</div>
      ${own && c.comPct > 0 ? `<div class="tr" style="margin-top:6px;font-size:12.5px"><span>Comisión estimada (${c.comPct}%)</span><span>−${money(c.comision)}</span></div><div class="tr"><span>Neto estimado de Cashea</span><b>${money(c.neto)}</b></div>` : ''}`
            : `<div class="hint warn small" style="margin-top:8px">${c.pctBad ? 'El % de inicial debe estar entre 0 y 99.' : 'Elige el nivel del cliente o escribe el % de inicial que le muestra la app de Cashea.'}</div>`}`;
      }
      const b = $('#cs-go'); if (b) { b.innerHTML = c.pctOk && c.ahora > 0.004 ? `${ic('check')} Registrar venta · cobrar ${money(c.ahora)} ahora` : `${ic('check')} Registrar venta con Cashea`; b.disabled = !c.n; }
      const fn = $('#cs-fab-n'); if (fn) { fn.textContent = c.n; const ft = $('#cs-fab-t'); if (ft) ft.textContent = money(c.total); }
    }

    function vVenta() {
      return `<div class="pos"><div>
    <div class="row wrap" style="margin-bottom:8px"><div class="searchbox" style="min-width:180px">${ic('search')}<input class="in" data-input="csQ" placeholder="Buscar producto o código…" value="${esc(CS.q)}"></div></div>
    <div class="chips" id="cs-chips"></div><div class="pgrid" id="cs-grid"></div></div>
    <aside class="pos-cart" id="cs-cart"></aside></div>
    <button class="cart-fab" id="cs-fab" data-act="csToggle"><span><span class="n" id="cs-fab-n">0</span>Ver cuenta</span><span id="cs-fab-t">${money(0)}</span></button>`;
    }

    function csCheckout() {
      const c = calc(); if (!c.n) return;
      if (c.pctBad) return toast('El % de inicial debe ser menor a 100: si se paga todo, no hay nada que financiar con Cashea', 'err');
      if (!c.pctOk) return toast('Elige el nivel del cliente o escribe el % de inicial', 'err');
      if (c.fin <= 0.004) return toast('La inicial cubre todo el total: no hay nada que financiar con Cashea', 'err');
      for (const l of c.lines) if (l.qty > l.p.stock) return toast(`Stock insuficiente de "${l.p.nombre}"`, 'err');
      const cli = CS.clienteId ? cliente(CS.clienteId) : null, now = new Date().toISOString(), costoTot = sum(c.lines.map(l => (l.p.costo || 0) * l.qty));
      const nivelNom = CS.nivel !== '' && CS.nivel !== 'x' && NIV[+CS.nivel] ? NIV[+CS.nivel] : (CS.nivel === 'x' ? 'Otro' : '');
      const f = {
        id: uid(), num: nextNum(), fecha: now, clienteId: cli ? cli.id : '', clienteNombre: cli ? cli.nombre : 'Cliente de mostrador',
        items: c.lines.map(l => ({ pid: l.pid, nombre: l.p.nombre, sku: l.p.sku || '', variante: l.p.variante || '', precio: l.pr, costo: l.p.costo || 0, qty: l.qty })),
        subtotal: c.subtotal, descPct: c.dp, desc: c.desc, total: c.total, tipo: 'CONTADO', metodo: 'Cashea', vence: '', inicial: 0, cuotas: 0, freq: 15, abonos: [], estado: 'PAGADA',
        ganancia: r2(c.total - costoTot), tasa: (typeof XT !== 'undefined' && XT.rate && XT.rate()) || 0,
        cashea: {
          v: 1, nivel: nivelNom, pct: c.pct, inicial: c.inicial, inicialVia: c.via ? 'app' : CS.met, financiado: c.fin, nCuotas: c.k, dias: c.dias, cuotas: c.plan,
          comPct: c.comPct, comision: c.comision, porCobrar: c.porCobrar, neto: c.neto, ref: CS.ref.trim().slice(0, 60), liq: false, liqFecha: '', liqMonto: 0
        }
      };
      if (c.inicial > 0.004) f.abonos.push({ id: uid(), fecha: now, monto: c.inicial, metodo: c.via ? 'Cashea' : CS.met, nota: 'Inicial Cashea' });
      f.abonos.push({ id: uid(), fecha: now, monto: c.fin, metodo: 'Cashea', nota: 'Financiado por Cashea (por cobrar)' });
      c.lines.forEach(l => { l.p.stock -= l.qty; logMov(l.p, -l.qty, 'Venta ' + f.num + ' · Cashea'); });
      S.facturas.unshift(f); save(); resetCS(); const cart = $('#cs-cart'); if (cart) cart.classList.remove('open');
      drawGrid(); drawCart(); facModal(f.id, true);
    }

    /* =====================================================================
       PANTALLA: POR COBRAR A CASHEA
       ===================================================================== */
    function vCobrar() {
      const own = isOwn(), all = casheaFacs(), pend = all.filter(f => !f.cashea.liq), liq = all.filter(f => f.cashea.liq);
      const mes = todayStr().slice(0, 7), delMes = all.filter(f => ymd(f.fecha).startsWith(mes));
      const kp = `<div class="cs-k"><div><small>Por cobrar a Cashea</small><b>${money(sum(pend.map(f => f.cashea.porCobrar)))}</b></div>
        ${own ? `<div><small>Neto estimado</small><b>${money(sum(pend.map(f => f.cashea.neto)))}</b></div>` : `<div><small>Ventas pendientes</small><b>${pend.length}</b></div>`}
        <div><small>Ventas Cashea del mes</small><b>${money(sum(delMes.map(f => f.total)))}</b></div>
        ${own ? `<div><small>Comisión del mes</small><b>${money(sum(delMes.map(comReal)))}</b></div>` : `<div><small>Ventas del mes</small><b>${delMes.length}</b></div>`}</div>`;
      const list = CS.fq === 'liq' ? liq : CS.fq === 'todas' ? all : pend;
      const row = f => {
        const k = f.cashea, d = hace(f.fecha);
        return `<div class="li" data-act="facView" data-id="${f.id}"><div class="av" style="background:var(--accent)">${ic('cashea')}</div>
        <div class="mid"><div class="t">${esc(f.clienteNombre)}</div><div class="s">${esc(f.num)} · ${fdt(f.fecha)}${k.ref ? ' · Ref. ' + esc(k.ref) : ''}</div></div>
        <div class="end"><div class="amt">${money(k.porCobrar)}</div>${k.liq ? `<span class="badge ok">Depositado ${k.liqFecha ? fdate(k.liqFecha + 'T12:00:00') : ''}</span>` : `<span class="badge ${d > 7 ? 'bad' : 'warn'}">${d === 0 ? 'hoy' : 'hace ' + d + ' d'}</span>`}</div>
        ${own ? (k.liq ? `<button class="btn sm ghost" data-act="csUnliq" data-id="${f.id}">Deshacer</button>` : `<button class="btn sm ok" data-act="csLiq" data-id="${f.id}">Depositó</button>`) : ''}</div>`;
      };
      const ch = (k, l) => `<button class="chip ${CS.fq === k ? 'active' : ''}" data-act="csFq" data-k="${k}">${l}</button>`;
      return kp + `<div class="row wrap" style="margin-bottom:10px;gap:8px">${ch('pend', 'Por cobrar (' + pend.length + ')')}${ch('liq', 'Depositadas (' + liq.length + ')')}${ch('todas', 'Todas')}<div class="sp" style="flex:1"></div><button class="btn sm ghost" data-act="csCsv">${ic('download')} Excel (CSV)</button></div>
      <div class="card" style="padding:6px 14px"><div class="list">${list.slice(0, 150).map(row).join('') || `<div class="empty">${ic('check')}<b>${CS.fq === 'pend' ? 'Nada pendiente' : 'Sin ventas'}</b>${CS.fq === 'pend' ? 'Cashea no te debe nada por ahora.' : 'Aquí aparecerán las ventas hechas con Cashea.'}</div>`}</div></div>
      ${own ? `<p class="cs-sm" style="margin-top:8px">Cuando Cashea te deposite, toca <b>Depositó</b> e indica el monto que realmente recibiste: la diferencia queda registrada como comisión.</p>` : ''}`;
    }

    /* =====================================================================
       PANTALLA: CONFIGURACIÓN (solo dueño)
       ===================================================================== */
    function vAjCs() {
      const cf = cfg();
      return `<div class="card"><h3>${ic('settings')} Condiciones de Cashea</h3>
      <p class="muted small" style="margin-bottom:12px">Cashea puede cambiar sus condiciones y estas varían según el contrato de cada tienda. Ajusta aquí lo que te corresponde. Al vender, siempre puedes corregir el % de inicial de esa compra (usa el que le muestra la app al cliente).</p>
      <div class="small b muted" style="margin-bottom:6px">Pago inicial por nivel (%)</div>
      <div class="cs-g6">${NIV.map((n, i) => `<div class="f"><label class="l">${n}</label><input class="in" id="cs-n${i}" type="number" min="0" max="99" step="0.01" inputmode="decimal" value="${cf.niveles[i]}"></div>`).join('')}</div>
      <div class="row" style="margin-top:6px"><div class="f"><label class="l">Cuotas por defecto</label><input class="in" id="cs-nc" type="number" min="1" max="12" inputmode="numeric" value="${cf.cuotas}"></div>
      <div class="f"><label class="l">Días entre cuotas</label><input class="in" id="cs-nd" type="number" min="1" max="60" inputmode="numeric" value="${cf.dias}"></div>
      <div class="f"><label class="l">Comisión de Cashea (%)</label><input class="in" id="cs-ncom" type="number" min="0" max="50" step="0.01" inputmode="decimal" value="${cf.comision}"></div></div>
      <div class="hint small">La comisión se calcula sobre el total de la venta y solo se usa para estimar cuánto te depositará Cashea. El monto real lo registras al marcar «Depositó».</div>
      <div class="dfoot" style="margin-top:14px"><button class="btn ghost" data-act="csCfgReset">Restablecer valores</button><button class="btn" data-act="csCfgSave">${ic('check')} Guardar</button></div></div>`;
    }

    /* =====================================================================
       VISTA PRINCIPAL
       ===================================================================== */
    function vCashea() {
      const own = isOwn(), pend = pendList();
      if (CS.tab === 'ajustes' && !own) CS.tab = 'vender';
      if (!CS.items.length && CS.nivel === '') { CS.cuotas = String(cfg().cuotas); CS.dias = String(cfg().dias); }
      const tabs = [['vender', 'Vender'], ['cobrar', 'Por cobrar' + (pend.length ? ' (' + pend.length + ')' : '')]].concat(own ? [['ajustes', 'Configuración']] : []);
      const seg = `<div class="seg" style="max-width:520px;margin-bottom:14px">${tabs.map(([k, l]) => `<button class="${CS.tab === k ? 'active' : ''}" data-act="csTab" data-t="${k}">${l}</button>`).join('')}</div>`;
      return STYLE + seg + (CS.tab === 'cobrar' ? vCobrar() : CS.tab === 'ajustes' ? vAjCs() : vVenta());
    }

    /* =====================================================================
       FACTURA: detalle de Cashea en pantalla, WhatsApp e impresión
       ===================================================================== */
    function boxHTML(f) {
      const k = f.cashea, own = isOwn();
      return `<div class="cs-box"><div class="small muted b" style="margin-bottom:6px">COMPRA CON CASHEA${k.nivel ? ' · ' + esc(k.nivel) : ''}</div>
      <dl class="kv2"><dt>Inicial (${k.pct}%)</dt><dd>${money(k.inicial)}${k.inicialVia === 'app' ? ' · en la app' : ' · ' + esc(k.inicialVia)}</dd><dt>Financiado por Cashea</dt><dd>${money(k.financiado)}</dd>${k.ref ? `<dt>Referencia</dt><dd>${esc(k.ref)}</dd>` : ''}
      <dt>Estado con Cashea</dt><dd>${k.liq ? 'Depositado' + (k.liqFecha ? ' · ' + fdate(k.liqFecha + 'T12:00:00') : '') + ' · ' + money(k.liqMonto) : 'Por cobrar · ' + money(k.porCobrar)}</dd></dl>
      <div class="small muted b" style="margin:10px 0 3px">CUOTAS DEL CLIENTE (las paga en la app de Cashea)</div>
      ${(k.cuotas || []).map(c => `<div class="cs-pl"><span>Cuota ${c.n} de ${c.de} · ${fdate(c.fecha + 'T12:00:00')}</span><span>${money(c.monto)}</span></div>`).join('')}
      ${own && f.estado !== 'ANULADA' ? `<div class="dfoot" style="margin-top:10px">${k.liq ? `<button class="btn sm ghost" data-act="csUnliq" data-id="${f.id}">Deshacer «depositado»</button>` : `<button class="btn sm ok" data-act="csLiq" data-id="${f.id}">Cashea ya depositó</button>`}</div>` : ''}
      ${k.liq && f.estado !== 'ANULADA' ? `<div class="cs-sm" style="margin-top:6px">Si anulas esta factura, gestiona también la devolución con Cashea.</div>` : ''}</div>`;
    }
    function textBlock(f) {
      const k = f.cashea, L2 = ['💳 *Compra con Cashea*', `Inicial (${k.pct}%): ${money(k.inicial)}`, `Financiado por Cashea: ${money(k.financiado)}`];
      if ((k.cuotas || []).length) L2.push('', '📆 *Tus cuotas (se pagan en la app de Cashea)*', ...k.cuotas.map(c => `• Cuota ${c.n}/${c.de} — ${fdate(c.fecha + 'T12:00:00')}: ${money(c.monto)}`));
      return L2.join('\n');
    }
    function printBlock(f) {
      const k = f.cashea; let ac = '#444'; try { ac = accent(); } catch (e) { }
      return `<div style="padding:0 34px"><div style="border:1.5px solid ${ac};border-radius:12px;padding:12px 15px;margin-top:14px;font-size:12.5px;page-break-inside:avoid">
      <div style="font-weight:800;letter-spacing:1.4px;text-transform:uppercase;font-size:10.5px;color:${ac};margin-bottom:6px">Compra con Cashea${k.nivel ? ' · ' + esc(k.nivel) : ''}</div>
      <div style="display:flex;justify-content:space-between;padding:2px 0"><span>Inicial (${k.pct}%)</span><b>${money(k.inicial)}</b></div>
      <div style="display:flex;justify-content:space-between;padding:2px 0"><span>Financiado por Cashea</span><b>${money(k.financiado)}</b></div>
      ${k.ref ? `<div style="display:flex;justify-content:space-between;padding:2px 0"><span>Referencia</span><span>${esc(k.ref)}</span></div>` : ''}
      ${(k.cuotas || []).length ? `<div style="margin-top:8px;color:#6b7280;font-size:11px">Cuotas del cliente (se pagan en la app de Cashea)</div>${k.cuotas.map(c => `<div style="display:flex;justify-content:space-between;padding:2px 0"><span>Cuota ${c.n} de ${c.de} · ${fdate(c.fecha + 'T12:00:00')}</span><span>${money(c.monto)}</span></div>`).join('')}` : ''}</div></div>`;
    }

    /* =====================================================================
       ACCIONES Y ENTRADAS
       ===================================================================== */
    Object.assign(ACT, {
      csTab: d => { CS.tab = d.t; render(); },
      csCat: d => { CS.cat = d.c; drawGrid(); },
      csAdd: d => {
        const p = prod(d.id); if (!p) return; if (p.stock <= 0) return toast('Producto agotado', 'err');
        const it = CS.items.find(i => i.pid === d.id);
        if (it) { if (it.qty >= p.stock) return toast('Solo hay ' + p.stock + ' en existencia', 'err'); it.qty++; } else CS.items.push({ pid: d.id, qty: 1 });
        drawGrid(); drawCart();
      },
      csQty: d => {
        const it = CS.items.find(i => i.pid === d.id); if (!it) return; const p = prod(d.id);
        if (!p) CS.items = CS.items.filter(i => i !== it);
        else { it.qty += +d.d; if (it.qty > p.stock) { it.qty = p.stock; toast('Solo hay ' + p.stock + ' en existencia', 'err'); } if (it.qty <= 0) CS.items = CS.items.filter(i => i !== it); }
        drawGrid(); drawCart();
      },
      csClear: () => { resetCS(); drawGrid(); drawCart(); },
      csToggle: () => { const c = $('#cs-cart'); if (c) c.classList.toggle('open'); },
      csCheckout,
      csCliNew: () => modal(`${dh('Nuevo cliente')}
        <div class="f"><label class="l">Nombre completo *</label><input class="in" id="cs-cm-nom" placeholder="Ej. María Pérez"></div>
        <div class="row"><div class="f"><label class="l">Teléfono / WhatsApp</label><input class="in" id="cs-cm-tel" inputmode="tel" placeholder="584141234567"></div><div class="f"><label class="l">Cédula / RIF</label><input class="in" id="cs-cm-doc"></div></div>
        <div class="dfoot"><button class="btn ghost" data-act="close">Cancelar</button><button class="btn" data-act="csCliSave">${ic('check')} Guardar</button></div>`),
      csCliSave: () => {
        const nombre = ($('#cs-cm-nom') || {}).value ? $('#cs-cm-nom').value.trim() : ''; if (!nombre) return toast('Escribe el nombre', 'err');
        if (S.clientes.some(c => c.nombre.toLowerCase() === nombre.toLowerCase())) return toast('Ya existe un cliente con ese nombre', 'err');
        const c = { id: uid(), fecha: new Date().toISOString(), nombre, tel: $('#cs-cm-tel').value.trim(), doc: $('#cs-cm-doc').value.trim(), dir: '' };
        S.clientes.push(c); save(); closeModal(); CS.clienteId = c.id; drawCart(); toast('Cliente guardado', 'ok');
      },
      csFq: d => { CS.fq = d.k; render(); },
      csGoCobrar: () => { CS.tab = 'cobrar'; go('cashea'); },
      csLiq: d => {
        const f = factura(d.id); if (!f || !f.cashea || !isOwn()) return; const k = f.cashea;
        modal(`${dh('Cashea depositó')}
          <p style="margin-bottom:10px"><b>${esc(f.num)}</b> · ${esc(f.clienteNombre)}<br><span class="muted small">Por cobrar: ${money(k.porCobrar)}${k.comision > 0 ? ' · neto estimado: ' + money(k.neto) : ''}</span></p>
          <div class="row"><div class="f"><label class="l">Monto que recibiste</label><input class="in" id="cs-lq-m" type="number" min="0" step="0.01" inputmode="decimal" value="${k.comision > 0 ? k.neto : k.porCobrar}"></div>
          <div class="f"><label class="l">Fecha del depósito</label><input class="in" id="cs-lq-f" type="date" value="${todayStr()}" max="${todayStr()}"></div></div>
          <div class="hint small">Si Cashea te depositó menos que el total por cobrar, la diferencia queda registrada como comisión.</div>
          <div class="dfoot"><button class="btn ghost" data-act="close">Cancelar</button><button class="btn ok" data-act="csLiqSave" data-id="${f.id}">${ic('check')} Guardar</button></div>`);
      },
      csLiqSave: d => {
        const f = factura(d.id); if (!f || !f.cashea || !isOwn()) return;
        const m = r2(num($('#cs-lq-m').value)), fe = $('#cs-lq-f').value || todayStr();
        if (m < 0) return toast('Monto no válido', 'err');
        f.cashea.liq = true; f.cashea.liqFecha = fe; f.cashea.liqMonto = m; save();
        $$('.overlay').forEach(o => closeModal(o)); toast('Depósito registrado ✔', 'ok'); render();
      },
      csUnliq: d => {
        const f = factura(d.id); if (!f || !f.cashea || !isOwn()) return;
        confirmDlg('La venta volverá a figurar como «por cobrar a Cashea».', 'Deshacer', () => { f.cashea.liq = false; f.cashea.liqFecha = ''; f.cashea.liqMonto = 0; save(); $$('.overlay').forEach(o => closeModal(o)); toast('Listo', 'ok'); render(); }, false);
      },
      csCfgSave: () => {
        if (!isOwn()) return;
        const g = id => { const el = $('#' + id); return el ? el.value : ''; };
        const niveles = NIV_PCT.map((d, i) => { const v = parseFloat(String(g('cs-n' + i)).replace(',', '.')); return isFinite(v) ? clamp(v, 0, 99) : d; });
        const cuotas = clamp(Math.floor(num(g('cs-nc'))) || 3, 1, 12), dias = clamp(Math.floor(num(g('cs-nd'))) || 14, 1, 60), comision = clamp(num(g('cs-ncom')), 0, 50);
        const v = { niveles, cuotas, dias, comision };
        S.config.cashea = v; if (typeof CD !== 'undefined' && CD) CD.cashea = v;
        save(); toast('Condiciones de Cashea guardadas', 'ok'); render();
      },
      csCfgReset: () => {
        if (!isOwn()) return;
        confirmDlg('Se restablecerán los valores de Cashea (60/50/40% de inicial, 3 cuotas cada 14 días, sin comisión).', 'Restablecer', () => { delete S.config.cashea; if (typeof CD !== 'undefined' && CD) delete CD.cashea; save(); toast('Valores restablecidos', 'ok'); render(); }, false);
      },
      csCsv: () => {
        const own = isOwn(), rows = [['Factura', 'Fecha', 'Cliente', 'Referencia Cashea', 'Nivel', 'Total', 'Inicial', 'Financiado', 'Por cobrar', ...(own ? ['Comisión', 'Neto estimado'] : []), 'Estado', 'Fecha depósito', 'Monto recibido']];
        casheaFacs().forEach(f => { const k = f.cashea; rows.push([f.num, fdt(f.fecha), f.clienteNombre, k.ref || '', k.nivel || '', f.total, k.inicial, k.financiado, k.porCobrar, ...(own ? [comReal(f).toFixed(2), k.neto] : []), k.liq ? 'Depositado' : 'Por cobrar', k.liqFecha || '', k.liq ? k.liqMonto : '']); });
        saveFile('ventas-cashea.csv', '﻿' + rows.map(r => r.map(x => `"${String(x).replace(/"/g, '""')}"`).join(';')).join('\n'), 'text/csv');
      }
    });
    Object.assign(INP, {
      csQ: e => { CS.q = e.target.value; drawGrid(); },
      csCli: e => { CS.clienteId = e.target.value; },
      csNivel: e => {
        CS.nivel = e.target.value;
        if (CS.nivel === '') CS.pct = ''; else if (CS.nivel !== 'x') CS.pct = String(cfg().niveles[+CS.nivel]);
        const pi = $('#cs-pct'); if (pi) { pi.value = CS.pct; if (CS.nivel === 'x') pi.focus(); }
        drawTotals();
      },
      csPct: e => { CS.pct = e.target.value; if (CS.nivel !== 'x') { CS.nivel = 'x'; const s = $('[data-input=csNivel]'); if (s) s.value = 'x'; } drawTotals(); },
      csCuotas: e => { CS.cuotas = e.target.value; drawTotals(); },
      csDias: e => { CS.dias = e.target.value; drawTotals(); },
      csDesc: e => { CS.desc = e.target.value; drawTotals(); },
      csMet: e => { CS.met = e.target.value; drawTotals(); },
      csRef: e => { CS.ref = e.target.value; }
    });

    /* =====================================================================
       ENGANCHES EN LA APP (cada uno protegido: si falla, queda todo como estaba)
       ===================================================================== */
    ROUTES.cashea = { t: 'Venta con Cashea', n: 'Cashea', i: 'cashea', v: vCashea, after: () => { drawGrid(); drawCart(); } };
    try { const g = GRUPOS[0][1], i = g.indexOf('vender'); if (!g.includes('cashea')) g.splice(i < 0 ? g.length : i + 1, 0, 'cashea'); } catch (e) { }
    try { const _m = vMas; vMas = function () { const h = _m(); return h.includes('<div class="tiles">') ? h.replace('<div class="tiles">', () => `<div class="tiles"><div class="tile" data-act="go" data-r="cashea">${ic('cashea')}Venta con Cashea</div>`) : h; }; ROUTES.mas.v = vMas; } catch (e) { }
    try {
      const _v = vVender; vVender = function () {
        const h = _v(); let b = '';
        try { if (!(typeof isVend === 'function' && isVend())) b = `<div class="card" style="padding:10px 14px;margin-bottom:12px;display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap"><span>${ic('cashea')} ¿El cliente paga con <b>Cashea</b>?</span><button class="btn sm" data-act="go" data-r="cashea">Vender con Cashea</button></div>`; } catch (e) { }
        return b + h;
      }; ROUTES.vender.v = vVender;
    } catch (e) { }
    try {
      const _i = vInicio; vInicio = function () {
        let b = '';
        try { if (isOwn()) { const p = pendList(); if (p.length) b = `<div class="recbar"><span>💳 <b>${p.length}</b> venta${p.length === 1 ? '' : 's'} con Cashea por cobrar: <b>${money(sum(p.map(f => f.cashea.porCobrar)))}</b></span><button class="btn sm" data-act="csGoCobrar">Ver</button></div>`; } } catch (e) { }
        return b + _i();
      }; ROUTES.inicio.v = vInicio;
    } catch (e) { }
    try {
      const _fm = facModal; facModal = function (id, nueva) {
        _fm(id, nueva);
        try { const f = factura(id); if (!f || !f.cashea) return; const dlg = [...$$('.dialog')].pop(); if (!dlg) return; const t = [...dlg.querySelectorAll('.totals')].pop(); const h = boxHTML(f); if (t) t.insertAdjacentHTML('afterend', h); else { const ft = dlg.querySelector('.dfoot'); if (ft) ft.insertAdjacentHTML('beforebegin', h); } } catch (e) { }
      };
    } catch (e) { }
    try {
      const _ft = facText; facText = function (f) {
        const t = _ft(f);
        try { if (f && f.cashea) { const b = textBlock(f), re = /✅ Pagado \(Cashea\)/; return re.test(t) ? t.replace(re, () => b) : t + '\n\n' + b; } } catch (e) { }
        return t;
      };
    } catch (e) { }
    try {
      const _fh = facHTML; facHTML = function (f) {
        let h = _fh(f);
        try { if (f && f.cashea) { const b = printBlock(f), k = '<div class="ft">', i = h.lastIndexOf(k); h = i >= 0 ? h.slice(0, i) + b + h.slice(i) : h.replace('</body>', () => b + '</body>'); h = h.split('Contado · Cashea').join('Venta con Cashea'); } } catch (e) { }
        return h;
      };
    } catch (e) { }
    try { if (typeof L !== 'undefined' && L && L.token) buildNav(); } catch (e) { }
  } catch (e) { try { console.error('[Cashea] no se pudo iniciar:', e); } catch (_) { } }
})();
