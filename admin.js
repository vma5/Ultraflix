const $ = (s, el = document) => el.querySelector(s);

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  kids.flat().forEach((k) => k != null && el.append(k));
  return el;
}

function msg(el, text, ok = false) {
  el.textContent = text;
  el.className = `msg ${ok ? 'ok' : 'err'}`;
}

async function call(path, { method = 'GET', body } = {}) {
  const token = $('#token').value.trim();
  const r = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Erro ${r.status}`);
  return data;
}

/* ---------- catálogo ---------- */
async function refreshCatalog() {
  const box = $('#catalog');
  box.replaceChildren();
  const data = await fetch('/api/titles?limit=60').then((r) => r.json());
  // opções "Adicionar como episódio em..." no seletor de importação
  const sel = $('#aas');
  [...sel.options].filter((o) => o.value.startsWith('ep:')).forEach((o) => o.remove());
  data.items.filter((t) => t.type !== 'movie').forEach((t) =>
    sel.append(h('option', { value: `ep:${t.id}` }, `Episódio em: ${t.title}`)));
  data.items.forEach((t) => {
    box.append(h('div', {},
      h('span', {}, `${t.title} (${t.type}${t.year ? ', ' + t.year : ''})`),
      h('button', {
        class: 'btn small', type: 'button',
        onclick: async () => {
          if (!confirm(`Remover "${t.title}"?`)) return;
          try { await call(`/api/admin/titles/${t.id}`, { method: 'DELETE' }); refreshCatalog(); }
          catch (e) { alert(e.message); }
        },
      }, 'Remover')));
  });
}

/* ---------- Internet Archive ---------- */
async function importArchive(identifier, confirmRights = false, license = '') {
  const v = $('#aas').value;
  const body = { identifier, confirmRights, license, as: v.startsWith('ep:') ? 'episode' : v };
  if (v.startsWith('ep:')) body.appendTo = v.slice(3);
  return call('/api/admin/archive/import', { method: 'POST', body });
}

$('#aSearch').onclick = async () => {
  const out = $('#aResults');
  out.replaceChildren();
  try {
    const docs = await call(`/api/admin/archive/search?collection=${$('#acol').value}&q=${encodeURIComponent($('#aq').value)}`);
    if (!docs.length) return msg($('#aMsg'), 'Nada encontrado.');
    $('#aMsg').textContent = '';
    docs.forEach((d) => {
      const title = [].concat(d.title)[0];
      out.append(h('div', {},
        h('span', {}, `${title} ${d.year ? '(' + d.year + ')' : ''} ${d.licenseurl ? '· licença declarada' : '· sem licença declarada'}`),
        h('button', {
          class: 'btn small', type: 'button',
          onclick: async () => {
            try {
              try {
                await importArchive(d.identifier);
              } catch (e) {
                // Sem licença declarada: só importa se VOCÊ confirmar que verificou os direitos
                const lic = prompt('Este item não declara licença. Se você verificou que está em domínio público, descreva a base (ex.: "Domínio público nos EUA, publicado em 1925 sem renovação"). Cancele para não importar.');
                if (!lic) throw e;
                await importArchive(d.identifier, true, lic);
              }
              msg($('#aMsg'), `"${title}" importado.`, true);
              refreshCatalog();
            } catch (e) { msg($('#aMsg'), e.message); }
          },
        }, 'Importar')));
    });
  } catch (e) { msg($('#aMsg'), e.message); }
};

/* ---------- TMDB ---------- */
const form = $('#addForm');

$('#tSearch').onclick = async () => {
  const out = $('#tResults');
  out.replaceChildren();
  $('#tMsg').textContent = '';
  try {
    const type = $('#tt').value;
    const list = await call(`/api/admin/tmdb/search?type=${type}&q=${encodeURIComponent($('#tq').value)}`);
    if (!list.length) return msg($('#tMsg'), 'Nada encontrado.');
    list.forEach((r) => {
      const thumb = r.poster
        ? h('img', { src: r.poster.replace('/w500/', '/w92/'), alt: '', width: '36', style: 'border-radius:4px' })
        : null;
      out.append(h('div', {},
        h('span', { style: 'display:flex;gap:10px;align-items:center' },
          thumb, `${r.title}${r.year ? ' (' + r.year + ')' : ''}`),
        h('button', {
          class: 'btn small', type: 'button',
          onclick: () => {
            form.type.value = type;
            form.type.dispatchEvent(new Event('change'));
            form.title.value = r.title;
            form.year.value = r.year ?? '';
            form.genres.value = r.genres.join(', ');
            form.synopsis.value = r.synopsis;
            form.poster.value = r.poster;
            msg($('#tMsg'), 'Formulário preenchido. Agora informe a fonte do vídeo e a licença.', true);
            form.scrollIntoView({ behavior: 'smooth' });
          },
        }, 'Usar')));
    });
  } catch (e) { msg($('#tMsg'), e.message); }
};

/* ---------- formulário manual ---------- */
form.type.addEventListener('change', () => {
  const movie = form.type.value === 'movie';
  $('#epBox').hidden = movie;
  $('#singleSrc').hidden = !movie;
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(form);
  const stype = f.get('stype');
  const body = {
    type: f.get('type'),
    title: f.get('title'),
    year: f.get('year'),
    genres: f.get('genres'),
    synopsis: f.get('synopsis'),
    poster: f.get('poster'),
    license: f.get('license'),
    featured: f.get('featured') === 'on',
  };
  if (body.type === 'movie') {
    body.source = { type: stype, value: String(f.get('svalue')).trim() };
  } else {
    body.episodes = String(f.get('episodes'))
      .split('\n').map((l) => l.trim()).filter(Boolean)
      .map((line, i) => {
        const [title, value] = line.split('|').map((s) => s.trim());
        return { n: i + 1, title, source: { type: stype, value } };
      });
  }
  try {
    await call('/api/admin/titles', { method: 'POST', body });
    msg($('#addMsg'), 'Título salvo!', true);
    form.reset();
    refreshCatalog();
  } catch (err) { msg($('#addMsg'), err.message); }
});

refreshCatalog();
