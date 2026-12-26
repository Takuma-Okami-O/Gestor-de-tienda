/* =====================================================================
   HISTORIAL POR VENDEDOR  (módulo independiente — se carga al final, después de cashea.js)
   En Vendedores > (tocar un vendedor) agrega:
     · Resumen: total comprado, total abonado, saldo y cuentas activas
     · Pestañas: Cuentas activas · Compras (todas las facturas) · Abonos (todos)
     · Exportar a CSV
   En la lista de Vendedores agrega una línea con comprado / abonado / cuentas activas.
   Solo LEE los datos existentes: no cambia facturas, abonos, saldos ni la base de datos.
   Si algo fallara aquí, la sección Vendedores sigue funcionando igual que antes.
   ===================================================================== */
(function () {
  if (window.__vendHistMod) return; window.__vendHistMod = true;
  try {
    if (typeof ACT === 'undefined' || typeof S === 'undefined' || typeof vendView !== 'function') return;

    const VH = { id: null, tab: 'act' };
    const fsOf = id => (S.facturas || []).filter(f => f.clienteId === id);
    const vivas = id => fsOf(id).filter(f => f.estado !== 'ANULADA');
    const stats = id => {
      const v = vivas(id), act = v.filter(f => saldo(f) > 0);
      return { n: v.length, comprado: r2(sum(v.map(f => f.total))), abonado: r2(sum(v.map(pagado))), saldo: r2(sum(v.map(saldo))), act, venc: act.filter(vencida).length };
    };
    const sorted = a => a.slice().sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)));
    const abonosDe = id => vivas(id).flatMap(f => (f.abonos || []).map(a => ({ ...a, num: f.num, fid: f.id }))).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    const resumenItems = f => { const it = f.items || []; if (!it.length) return ''; const t = it.slice(0, 2).map(i => esc(i.nombre) + (i.qty > 1 ? ' ×' + i.qty : '')).join(', '); return t + (it.length > 2 ? ' +' + (it.length - 2) + ' más' : ''); };

    const tile = (l, v, c) => `<div style="flex:1;min-width:46%;background:var(--card,#fff);border:1px solid var(--line);border-radius:12px;padding:10px 12px"><div class="small muted b" style="font-size:11px">${l}</div><div style="font-size:18px;font-weight:800;${c ? 'color:' + c : ''}">${v}</div></div>`;

    function cuentaRow(f) {
      const s = saldo(f), p = pagado(f), pc = f.total > 0 ? Math.max(0, Math.min(100, Math.round(p / f.total * 100))) : 0;
      const nx = (typeof plan === 'function' ? plan(f) : []).filter(x => x.pend > 0)[0], ve = vencida(f);
      return `<div class="li" data-act="facView" data-id="${f.id}" style="padding:10px 2px;display:block;cursor:pointer">
        <div style="display:flex;justify-content:space-between;gap:8px"><div><div class="t b">${esc(f.num)} <span class="badge ${ve ? 'bad' : 'warn'}">${ve ? 'Vencida' : 'Activa'}</span></div><div class="s small muted">${fdate(f.fecha)}${f.cuotas > 1 ? ' · ' + f.cuotas + ' cuotas' : ''}</div></div>
        <div style="text-align:right"><div class="b" style="color:var(--bad)">${money(s)}</div><div class="small muted">de ${money(f.total)}</div></div></div>
        <div style="height:6px;border-radius:6px;background:var(--line);margin:8px 0 4px;overflow:hidden"><div style="height:100%;width:${pc}%;background:var(--ok)"></div></div>
        <div class="small muted" style="display:flex;justify-content:space-between"><span>Abonado ${money(p)} (${pc}%)</span><span>${nx ? 'Próx. cuota ' + fdate(nx.fecha + 'T12:00:00') + ' · ' + money(nx.pend) : (f.vence ? 'Vence ' + fdate(f.vence + 'T12:00:00') : '')}</span></div></div>`;
    }
    function compraRow(f) {
      const an = f.estado === 'ANULADA', s = saldo(f), est = an ? ['gray', 'Anulada'] : s > 0 ? [vencida(f) ? 'bad' : 'warn', vencida(f) ? 'Vencida' : 'Activa'] : ['ok', 'Pagada'];
      return `<div class="li" data-act="facView" data-id="${f.id}" style="padding:10px 2px;cursor:pointer"><div class="mid"><div class="t b">${esc(f.num)} · ${fdate(f.fecha)}</div><div class="s small muted">${resumenItems(f)}</div>${!an && s > 0 ? `<div class="s small" style="color:var(--bad)">Debe ${money(s)} · abonado ${money(pagado(f))}</div>` : ''}</div>
        <div class="end"><div class="amt" ${an ? 'style="text-decoration:line-through;opacity:.5"' : ''}>${money(f.total)}</div><span class="badge ${est[0]}">${est[1]}</span></div></div>`;
    }
    function abonoRow(a) {
      return `<div class="li" data-act="facView" data-id="${a.fid}" style="padding:8px 2px;cursor:pointer"><div class="mid"><div class="t small b">${fdt(a.fecha)}</div><div class="s small muted">${esc(a.metodo || '')} · ${esc(a.num)}${a.nota ? ' · ' + esc(a.nota) : ''}</div></div><div class="end"><div class="amt" style="color:var(--ok)">${money(a.monto)}</div></div></div>`;
    }

    function box() {
      const id = VH.id, st = stats(id), t = VH.tab;
      const tabs = [['act', 'Cuentas activas (' + st.act.length + ')'], ['com', 'Compras'], ['abo', 'Abonos']];
      let body;
      if (t === 'com') { const l = sorted(fsOf(id)); body = l.length ? `<div class="list">${l.map(compraRow).join('')}</div>` : `<div class="small muted" style="padding:14px 0;text-align:center">Aún no tiene compras.</div>`; }
      else if (t === 'abo') { const l = abonosDe(id); body = l.length ? `<div class="list">${l.map(abonoRow).join('')}</div><div class="small muted" style="padding-top:6px;text-align:right">${l.length} abonos · total <b>${money(sum(l.map(a => a.monto)))}</b></div>` : `<div class="small muted" style="padding:14px 0;text-align:center">Aún no ha abonado.</div>`; }
      else { const l = sorted(st.act); body = l.length ? `<div class="list">${l.map(cuentaRow).join('')}</div>` : `<div class="small muted" style="padding:14px 0;text-align:center">✅ No tiene cuentas activas: está al día.</div>`; }
      return `<div class="small muted b" style="margin:4px 0 6px">HISTORIAL DEL VENDEDOR</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px">${tile('TOTAL COMPRADO', money(st.comprado))}${tile('TOTAL ABONADO', money(st.abonado), 'var(--ok)')}${tile('SALDO PENDIENTE', money(st.saldo), st.saldo > 0 ? 'var(--bad)' : 'var(--ok)')}${tile('CUENTAS ACTIVAS', st.act.length + (st.venc ? ` <span class="small" style="color:var(--bad);font-weight:700">· ${st.venc} vencida${st.venc > 1 ? 's' : ''}</span>` : ''))}</div>
        <div class="row" style="gap:6px;margin-bottom:8px;flex-wrap:wrap">${tabs.map(([k, l]) => `<button class="btn ${t === k ? '' : 'soft'}" style="flex:1;padding:8px 6px;font-size:13px" data-act="vhTab" data-t="${k}">${l}</button>`).join('')}</div>
        <div style="max-height:46vh;overflow:auto;-webkit-overflow-scrolling:touch">${body}</div>
        <div class="row" style="margin:8px 0 12px"><button class="btn ghost" style="flex:1;font-size:13px" data-act="vhCsv" data-id="${id}">⬇ Exportar historial (CSV)</button></div>`;
    }

    const _vv = vendView;
    vendView = function (id) {
      _vv(id);
      try {
        const c = cliente(id); if (!c) return;
        VH.id = id; VH.tab = 'act';
        const dlg = [...document.querySelectorAll('.overlay .dialog')].pop(); if (!dlg || dlg.querySelector('#vh-box')) return;
        const html = '<div id="vh-box" style="margin-top:6px">' + box() + '</div>', ft = dlg.querySelector('.dfoot');
        if (ft) ft.insertAdjacentHTML('beforebegin', html); else dlg.insertAdjacentHTML('beforeend', html);
      } catch (e) { try { console.error('[Historial vendedor]', e); } catch (_) { } }
    };

    Object.assign(ACT, {
      vhTab: d => { try { const b = document.getElementById('vh-box'); if (!b) return; VH.tab = d.t; b.innerHTML = box(); } catch (e) { } },
      vhCsv: d => {
        try {
          const c = cliente(d.id); if (!c) return;
          const rows = [['Vendedor', 'Tipo', 'Fecha', 'Factura', 'Detalle', 'Método', 'Total', 'Abonado', 'Saldo', 'Estado']];
          sorted(fsOf(d.id)).forEach(f => rows.push([c.nombre, 'Compra', ymd(f.fecha), f.num, (f.items || []).map(i => i.nombre + ' x' + i.qty).join(' | '), f.metodo || '', f.total, f.estado === 'ANULADA' ? 0 : pagado(f), saldo(f), f.estado === 'ANULADA' ? 'Anulada' : saldo(f) > 0 ? (vencida(f) ? 'Vencida' : 'Activa') : 'Pagada']));
          abonosDe(d.id).forEach(a => rows.push([c.nombre, 'Abono', ymd(a.fecha), a.num, a.nota || '', a.metodo || '', '', a.monto, '', '']));
          saveFile('historial-' + String(c.nombre).replace(/[^\w]+/g, '-') + '-' + todayStr() + '.csv', '\ufeff' + rows.map(r => r.map(x => `"${String(x).replace(/"/g, '""')}"`).join(';')).join('\n'), 'text/csv');
        } catch (e) { try { toast('No se pudo exportar', 'err'); } catch (_) { } }
      }
    });

    /* línea resumen en cada vendedor de la lista */
    try {
      if (ROUTES.vendedores && typeof ROUTES.vendedores.v === 'function') {
        const _rv = ROUTES.vendedores.v;
        ROUTES.vendedores.v = function () {
          const h = _rv.apply(this, arguments);
          try {
            if (typeof h !== 'string' || typeof vendList !== 'function') return h;
            let out = h;
            vendList().forEach(v => {
              const key = `data-act="vendView" data-id="${v.id}"`, i = out.indexOf(key); if (i < 0) return;
              const j = out.indexOf('<div class="s">', i), k = j < 0 ? -1 : out.indexOf('</div>', j); if (j < 0 || k < 0 || j - i > 600) return;
              const st = stats(v.id); if (!st.n) return;
              const add = `<span style="display:block;white-space:normal;font-size:11px;line-height:1.35">Comprado ${money(st.comprado)} · Abonado ${money(st.abonado)} · ${st.act.length} activa${st.act.length === 1 ? '' : 's'}${st.venc ? ' (' + st.venc + ' vencida' + (st.venc > 1 ? 's' : '') + ')' : ''}</span>`;
              out = out.slice(0, k) + add + out.slice(k);
            });
            return out;
          } catch (e) { return h; }
        };
        if (typeof vVendedores === 'function') { /* la ruta usa vVendedores directamente; ya está envuelta arriba */ }
      }
    } catch (e) { }
  } catch (e) { try { console.error('[Historial vendedor] no se pudo iniciar:', e); } catch (_) { } }
})();
