// Controlli automatici di Turni & Accessorio PS.
// Avvio: `npm test` (serve il browser di Playwright: `npx playwright install chromium`).
// Apre l'app vera in un browser senza finestra, con una data fissa (9 ottobre 2026) e dati di
// prova, e controlla calcoli, calendario, eventi, promemoria, turni e Report.
// Esce con codice 1 se anche un solo controllo fallisce.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const RADICE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'www');
const TIPI = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.png':'image/png', '.svg':'image/svg+xml', '.webmanifest':'application/manifest+json' };
const server = http.createServer((req, res) => {
  const file = path.join(RADICE, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if(!file.startsWith(RADICE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()){ res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TIPI[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const URL_APP = `http://127.0.0.1:${server.address().port}/index.html`;

let falliti = 0, superati = 0;
const ok = (nome, condizione, dettaglio = '') => {
  if(condizione){ superati++; console.log(`  ✔ ${nome}`); }
  else { falliti++; console.log(`  ✘ ${nome}${dettaglio ? ' — ' + dettaglio : ''}`); }
};
const sezione = t => console.log(`\n${t}`);

// Dati di prova: ciclo Sera/Pomeriggio/Mattina/Notte/Riposo a settembre e ottobre 2026.
const CICLO = [['19:00','01:00','sera'],['13:00','19:00','pomeriggio'],['07:00','13:00','mattina'],['01:00','07:00','notte'],null];
function turniDiProva(){
  const t = {};
  for(const m of ['09','10']) for(let d = 1; d <= 30; d++){
    const iso = `2026-${m}-${String(d).padStart(2,'0')}`, c = CICLO[(d - 1) % 5];
    t[iso] = c ? { data: iso, oraInizio: c[0], oraFine: c[1], modelloId: c[2] } : { data: iso, riposo: true };
  }
  return t;
}

const browser = await chromium.launch();
async function apriImpostazioniAltro(p){ await p.evaluate(() => { const l = el('listaImpostazioniAltro'); if(l && l.hidden) el('btnImpostazioniAltro').click(); }); }
async function apri({ turni = {}, eventi = {}, stile = 'classico', colori = true, scuro = false, nativo = false, premium = false } = {}){
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Europe/Rome', colorScheme: scuro ? 'dark' : 'light', ...(premium ? { serviceWorkers: 'block' } : {}) });
  // Premium è spento nell'app (PREMIUM_ACCESO = false): per provarlo lo si accende solo qui.
  if(premium) await ctx.route('**/js/pro.js', async r => { const resp = await r.fetch(); await r.fulfill({ response: resp, body: (await resp.text()).replace('const PREMIUM_ACCESO = false;', 'const PREMIUM_ACCESO = true;') }); });
  await ctx.route('https://progetti.creationstudio.workers.dev/**', r => r.fulfill({ status: 404, body: '' }));
  const p = await ctx.newPage();
  const errori = [];
  p.on('pageerror', e => errori.push(e.message));
  await p.clock.setFixedTime(new Date('2026-10-09T10:00:00+02:00'));
  await p.addInitScript(([t, e, s, c, n]) => {
    if(sessionStorage.getItem('preparato')) return;
    localStorage.clear();
    localStorage.setItem('simCedolino_turni_v1', t);
    localStorage.setItem('simCedolino_eventiGiorno_v1', e);
    localStorage.setItem('simCedolino_stileCalendario_v1', s);
    localStorage.setItem('simCedolino_calendarioAColori_v1', c ? '1' : '0');
    localStorage.setItem('simCedolino_novitaViste_v1', '3.8.33');
    localStorage.setItem('simCedolino_anagrafica_v1', JSON.stringify({ qualifica: 'Assistente Capo', regione: 'Lazio', coniugeACarico: 'no', sindacato: 'si' }));
    sessionStorage.setItem('preparato', '1');
    if(n){
      // Finti moduli Android, per vedere cosa verrebbe programmato.
      window.__log = [];
      const f = (nome, risposta) => a => { window.__log.push([nome, JSON.parse(JSON.stringify(a || {}))]); return Promise.resolve(risposta || {}); };
      window.Capacitor = { isNativePlatform: () => true, Plugins: {
        LocalNotifications: { cancel: f('ln.cancel'), schedule: f('ln.schedule'), checkPermissions: f('ln.check', { display: 'granted' }), requestPermissions: f('ln.req', { display: 'granted' }), createChannel: f('x'), deleteChannel: f('x'), checkExactNotificationSetting: f('x', { exact_alarm: 'granted' }) },
        AvvisoEvento: { coloriBarre: f('barre'), programma: f('av.programma'), annulla: f('av.annulla'), statoNotifiche: f('stato', { attive: true }), apriImpostazioniNotifiche: f('impostazioni'),
          stampa: a => { window.__log.push(['stampa', a, document.documentElement.getAttribute('data-tema'), !document.getElementById('contenitoreCedolino').hidden]); return new Promise(r => setTimeout(r, 300)); } } } };
    }
  }, [JSON.stringify(turni), JSON.stringify(eventi), stile, colori, nativo]);
  await p.goto(URL_APP);
  await p.waitForFunction(() => typeof renderCalendario === 'function' && document.querySelector('.giorno-cella'));
  await p.click('#tabCalendario');
  return { p, ctx, errori };
}

// ─────────────────────────────────────────────────────────────
sezione('Calcoli (ore, straordinari, festivi, indennità)');
{
  const { p, ctx, errori } = await apri();
  const r = await p.evaluate(() => {
    const T = (data, o) => classificaTurno(Object.assign({ data }, o));
    const out = {
      notteFeriale: T('2026-10-07', { oraInizio:'22:00', oraFine:'06:00' }),
      str2023: T('2026-10-06', { oraInizio:'14:00', oraFine:'20:00', straordinarioDopoInizio:'20:00', straordinarioDopoFine:'23:00' }),
      domenica: T('2026-10-11', { oraInizio:'08:00', oraFine:'14:00' }),
      permesso: T('2026-10-14', { oraInizio:'08:00', oraFine:'14:00', permessoBreveAttivo:true, permessoBreveOraInizio:'10:00', permessoBreveOraFine:'12:00' }),
      compensato: T('2026-10-15', { oraInizio:'08:00', oraFine:'14:00', straordinarioDopoInizio:'14:00', straordinarioDopoFine:'17:00', compensaStraordinario:true }),
      ognissanti: T('2026-10-31', { oraInizio:'22:00', oraFine:'06:00', straordinarioDopoInizio:'06:00', straordinarioDopoFine:'08:00' }),
      primaDomenica: T('2026-11-09', { oraInizio:'00:00', oraFine:'06:00', straordinarioPrimaInizio:'22:00', straordinarioPrimaFine:'00:00' }),
      natale: T('2026-12-25', { oraInizio:'08:00', oraFine:'14:00' }),
      vigilia: T('2026-12-24', { oraInizio:'14:00', oraFine:'20:00', straordinarioDopoInizio:'20:00', straordinarioDopoFine:'02:00' }),
      pasqua: [eFestivoFisso('2027-03-28'), eFestivoFisso('2027-03-29'), eFestivoFisso('2027-03-30')],
      tab: AppState.tabelle
    };
    // Mese con missioni, OP, reperibilità (anche in un giorno di assenza: non va pagata)
    const v = n => AppState.assenze.find(a => a.nome === n);
    AppState.turni = {
      '2026-10-05': { data:'2026-10-05', oraInizio:'08:00', oraFine:'14:00', straordinarioDopoInizio:'14:00', straordinarioDopoFine:'16:00' },
      '2026-10-07': { data:'2026-10-07', oraInizio:'22:00', oraFine:'06:00', reperibilita:true },
      '2026-10-11': { data:'2026-10-11', oraInizio:'08:00', oraFine:'14:00', ordinePubblico:true, opSede:'in' },
      '2026-10-12': { data:'2026-10-12', oraInizio:'07:00', oraFine:'13:00', missione:true, durataMissioneOre:6 },
      '2026-10-13': { data:'2026-10-13', oraInizio:'07:00', oraFine:'17:00', missione:true, durataMissioneOre:10 },
      '2026-10-19': { data:'2026-10-19', assenzaTipo: v('Congedo ordinario').id, oraInizio:'08:00', oraFine:'14:00', reperibilita:true }
    };
    out.ottobre = calcolaCompetenze(2026, 9);
    out.dicembre = calcolaCompetenze(2026, 11);
    out.cedolino = generaCedolino(2026, 9);
    return out;
  });
  const t = r.tab, a = r.ottobre.accessorie, tar = t.straordinarioOrarioAttuale['Assistente Capo'], r2 = x => Math.round(x * 100) / 100;
  ok('notte 22-06 feriale: 8h notturne', r.notteFeriale.notturne === 8);
  ok('straordinario 20-23: 2h diurno + 1h notturno (notte dalle 22)', r.str2023.strDiurno === 2 && r.str2023.strNotturno === 1);
  ok('domenica 8-14: 6h domenicali', r.domenica.domenicali === 6);
  ok('permesso breve 10-12 in turno 8-14: 4h ordinarie', r.permesso.ordinarie === 4 && r.permesso.orePermessoBreve === 2);
  ok('straordinario a recupero: nulla in paga, 3h compensate', r.compensato.strDiurno === 0 && r.compensato.oreCompensate === 3);
  ok('notte sab 31/10 → dom 1/11 (Ognissanti): 2h notturne + 6h notturne festive', r.ognissanti.notturne === 2 && r.ognissanti.notturneFestive === 6);
  ok('straordinario 06-08 dopo quella notte: festivo (domenica), non diurno', r.ognissanti.strFestivo === 2 && r.ognissanti.strDiurno === 0);
  ok('straordinario "prima" 22-24 di domenica, prima di un turno lunedì 00-06: notturno festivo', r.primaDomenica.strNotturnoFestivo === 2);
  ok('Natale 8-14: 6h festive', r.natale.festive === 6);
  ok('Vigilia, straordinario 20-02: 2h diurno, 2h notturno, 2h notturno festivo', r.vigilia.strDiurno === 2 && r.vigilia.strNotturno === 2 && r.vigilia.strNotturnoFestivo === 2);
  ok('Pasqua e Pasquetta 2027 festive, il giorno dopo no', r.pasqua.join() === 'true,true,false');
  ok('importo straordinario diurno = ore × tariffa', a.strDiurno === r2(r.ottobre.tot.strDiurno * tar.diurno));
  ok('indennità notturna = ore notturne × tariffa', a.indTurnoNotturno === r2(r.ottobre.tot.notturne * t.indennitaTurnoNotturnoOraria));
  ok('missioni: 6h a tariffa piena + 10h a tariffa ridotta', a.indMissioni === r2(6 * t.indennitaTrasfertaOraria + 10 * t.indennitaTrasfertaOrariaRidotta));
  ok('ordine pubblico in sede (≥ 4h)', a.indOP === t.indennitaOPInSede);
  ok('reperibilità pagata una volta sola (non nel giorno di assenza)', a.indReperibilita === r2(t.reperibilitaGiornaliera));
  ok('tredicesima solo a dicembre', r.dicembre.fisse.tredicesima > 0 && !('tredicesima' in r.ottobre.fisse));
  ok('cedolino: netto positivo e minore del lordo', r.cedolino.netto > 0 && r.cedolino.netto < r.cedolino.comp.totaleLordo);
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Calendario, barra in basso e messaggi');
for(const stile of ['classico', 'moderno']){
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile });
  const c = await p.evaluate(() => {
    const n = document.querySelector('.barra-schede').getBoundingClientRect();
    return {
      celle: document.querySelectorAll('#calendarioGriglia .giorno-cella[data-data]').length,
      moderno: document.body.classList.contains('calendario-moderno'),
      etichetta1: document.querySelector('.giorno-cella[data-data="2026-10-01"] .mod-turno b')?.innerText,
      barraInBasso: n.bottom <= innerHeight && n.bottom > innerHeight - 40,
      nomi: [...document.querySelectorAll('.barra-schede small')].map(s => s.textContent).join(','),
      oggiIcona: document.getElementById('iconaCalendarioGiorno').textContent,
      matita: !!document.getElementById('btnFabAggiungiV2')
    };
  });
  ok(`${stile}: 31 giorni nel calendario`, c.celle === 31);
  const fm = await p.evaluate(() => { const f = [...document.querySelectorAll('#calendarioGriglia .giorno-cella.fuori-mese')]; return { n: f.length, primo: f[0]?.innerText.trim().split(/\s+/)[0], ultimo: f[f.length - 1]?.innerText.trim().split(/\s+/)[0], conTurno: f.filter(x => /Sera|Pom|Matt|Notte|Riposo|S|P|M|N|R/.test(x.innerText)).length, toccabili: f.filter(x => getComputedStyle(x).pointerEvents !== 'none').length }; });
  ok(`${stile}: giorni del mese prima e dopo sbiaditi (28–30 settembre, 1 novembre), toccabili`, fm.n === 4 && fm.primo === '28' && fm.ultimo === '1' && fm.toccabili === 4, JSON.stringify(fm));
  if(stile === 'moderno'){
    await p.click('#calendarioGriglia .giorno-cella.fuori-mese[data-vai-giorno="2026-09-29"]');
    ok('tocco su 29 settembre (sbiadito): si va a settembre con il 29 selezionato', await p.evaluate(() => meseCorrente === 8 && giornoSelezionato === '2026-09-29' && !!document.querySelector('.giorno-cella.selezionata[data-data="2026-09-29"]')));
    await p.evaluate(() => { meseCorrente = 9; giornoSelezionato = '2026-10-09'; renderCalendario(); });
  }
  ok(`${stile}: stile applicato`, c.moderno === (stile === 'moderno'));
  if(stile === 'moderno'){
    ok('moderno: etichetta del 1/10 "Sera"', c.etichetta1 === 'Sera');
    const m = await p.evaluate(() => {
      AppState.turni['2026-10-02'] = Object.assign({}, AppState.turni['2026-10-02'], { missione: true, durataMissioneOre: 6, reperibilita: true, servizioEsterno: true, buonoPasto: true });
      renderCalendario();
      const q = d => document.querySelector(`.giorno-cella[data-data="${d}"]`);
      return {
        orari: [...document.querySelectorAll('.mod-turno')].some(e => /\d{1,2}:\d{2}/.test(e.textContent)),
        simboli: !!document.querySelector('.giorno-cella .mod-indennita, .giorno-cella .badge-icona'),
        badgeInAlto: !!document.querySelector('.giorno-cella .mod-badge')
      };
    });
    ok('moderno: nessun orario nelle etichette', !m.orari);
    ok('moderno: nessun simbolo delle indennità nelle caselle, niente simboli in alto', !m.simboli && !m.badgeInAlto);
  }
  ok(`${stile}: barra in basso con Calendario/Report/Assenze/Turni/Altro e il giorno di oggi (9)`, c.barraInBasso && c.nomi === 'Calendario,Report,Assenze,Turni,Altro' && c.oggiIcona === '9', c.nomi);
  ok(`${stile}: matita tolta`, !c.matita);
  if(stile === 'moderno'){
    await p.evaluate(() => mostraToast('Prova', 'successo', 5000));
    const t = await p.evaluate(() => { const r = document.querySelector('#toastContainer .toast-v20').getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; });
    ok('i messaggi a comparsa sono visibili sullo schermo', t);
    await p.click('.giorno-cella[data-data="2026-10-20"]');
    ok('toccando un giorno: si seleziona e lo mostra il riquadro, nessun popup', await p.evaluate(() => giornoSelezionato === '2026-10-20' && !document.getElementById('popupRapidoGiorno') && document.getElementById('overlaySelettoreModelli').hidden && /20 ottobre/i.test(document.querySelector('.giorno-v3-data').textContent)));
    await p.click('.giorno-cella[data-data="2026-10-20"]');
    ok('secondo tocco sullo stesso giorno: non si apre nessun menu (si usa Turno o Modifica)', await p.evaluate(() => document.getElementById('overlaySelettoreModelli').hidden && giornoSelezionato === '2026-10-20'));
    await p.evaluate(() => { document.getElementById('overlaySelettoreModelli').hidden = true; });
    await p.click('#btnFabGiorno'); await p.click('#btnTurnoGiornoV3');
    ok('＋ → "Turno o assenza": apre "Cosa vuoi aggiungere?"', await p.evaluate(() => !document.getElementById('overlaySelettoreModelli').hidden));
    await p.evaluate(() => { document.getElementById('overlaySelettoreModelli').hidden = true; });
    await p.evaluate(() => { AppState.turni['2026-10-03'] = Object.assign({}, AppState.turni['2026-10-03'], { data: '2026-10-03', oraInizio: '07:00', oraFine: '13:00', ordinePubblico: true }); selezionaGiorno('2026-10-03'); });
    ok('riquadro del giorno: le indennità scritte per esteso, senza legenda dei simboli', await p.evaluate(() => /Ordine pubblico/.test(document.getElementById('indennitaGiornoSelezionatoV2').textContent) && !document.getElementById('overlaySimboli')));
    await p.click('#tabAltro');
    ok('Altro: tolta la riga "Simboli delle indennità"', await p.evaluate(() => !document.getElementById('settingsSimboli')));
    await p.evaluate(() => { AppState.turni['2026-10-03'].buonoPasto = true; AppState.turni['2026-10-03'].buoniPastoGiorno = 2; selezionaGiorno('2026-10-03'); });
    ok('riquadro del giorno: "2 buoni pasto" quando sono due', await p.evaluate(() => /2 buoni pasto/.test(document.getElementById('indennitaGiornoSelezionatoV2').textContent)));
    await p.click('#tabCalendario');
    await p.evaluate(() => { giornoPerPopupV2 = '2026-10-02'; apriSelettoreModelliV2('indennita'); });
    ok('menu "Cosa vuoi aggiungere?": icone al posto delle sigle, ✓ su quelle attive', await p.evaluate(() => document.querySelectorAll('#listaModelliIndennita .riga-indennita-menu > span svg').length === 10 && document.querySelector('[data-indennita="missione"]').classList.contains('attiva') && document.querySelector('[data-indennita="missione"] i').textContent === '✓'));
    await p.evaluate(() => apriSelettoreModelliV2('turni'));
    ok('menu Turni: barra colorata, orario e durata, ✓ sul turno del giorno, rari in "Altri turni", niente matite', await p.evaluate(() => { const r = [...document.querySelectorAll('#listaModelliTurni .riga-turno-menu')]; const att = document.querySelector('#listaModelliTurni .riga-turno-menu.attiva'); return r.length >= 5 && !!att && !!att.querySelector('em') && /\d h/.test(document.querySelector('#listaModelliTurni .riga-turno-menu small').textContent) && [...document.querySelectorAll('#listaModelliTurni .titolo-menu-v2')].map(x => x.textContent).join('|') === 'I tuoi turni|Altri turni' && !document.querySelector('#listaModelliTurni [data-modifica-modello]') && !!document.getElementById('btnGestisciTurniV2'); }));
    await p.click('#btnGestisciTurniV2');
    ok('"Gestisci i turni →" porta alla scheda Turni', await p.evaluate(() => document.getElementById('overlaySelettoreModelli').hidden && [...document.querySelectorAll('.turno-v4')].some(x => x.offsetParent)));
    await p.click('#tabCalendario');
    await p.evaluate(() => { document.getElementById('overlaySelettoreModelli').hidden = true; giornoSelezionato = '2026-10-02'; renderCalendario(); });
    ok('riquadro del giorno: icona e nome per esteso', await p.evaluate(() => /Missione/.test(document.getElementById('indennitaGiornoSelezionatoV2').innerText) && !!document.querySelector('.indennita-giorno-badge svg')));
  }
  ok(`${stile}: nessun errore JavaScript`, !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Eventi (ripetizioni, elimina un giorno o tutta la serie)');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'moderno' });
  await p.evaluate(() => { giornoSelezionato = '2026-10-20'; renderCalendario(); });
  await p.click('#btnFabGiorno'); await p.click('#btnNuovoEventoGiornoV2');
  await p.waitForTimeout(150);
  ok('modulo evento aperto, riquadro "notifiche disattivate" nascosto', await p.evaluate(() => !document.getElementById('overlayEvento').hidden && !document.getElementById('avvisoPermessiEvento').offsetParent));
  ok('nuovo evento: scheda compatta, titolo pronto, opzioni nascoste', await p.evaluate(() => el('overlayEvento').classList.contains('compatto') && document.activeElement === el('campoEventoTitolo') && !el('sceltaColoreEvento').offsetParent && !!el('btnSalvaEvento').offsetParent));
  await p.fill('#campoEventoTitolo', 'Palestra');
  await p.click('#btnAltreOpzioniEvento');
  ok('"Altre opzioni" apre la scheda con tutte le opzioni', await p.evaluate(() => el('overlayEvento').classList.contains('espanso') && !!el('sceltaColoreEvento').offsetParent && !el('btnAltreOpzioniEvento').offsetParent));
  await p.click('#sceltaColoreEvento [data-colore-evento="#2E9E5B"]');
  await p.selectOption('#campoEventoRipeti', 'settimana');
  await p.click('#btnAggiungiPromemoria');
  await p.click('#btnSalvaEvento');
  const ev = await p.evaluate(() => AppState.eventiGiorno['2026-10-20'][0]);
  ok('evento salvato: ogni settimana, 2 promemoria diversi (10 e 30 minuti)', ev.ripeti === 'settimana' && ev.promemoria.map(x => x.min).join() === '10,30');
  ok('colore dell\'evento salvato e usato nella casella', ev.colore === '#2E9E5B' && await p.evaluate(() => getComputedStyle(document.querySelector('.giorno-cella[data-data="2026-10-27"] .mod-evento')).backgroundColor === 'rgb(46, 158, 91)'));
  ok('compare anche il 27/10 e il 3/11', await p.evaluate(() => eventiDelGiorno('2026-10-27').length === 1 && eventiDelGiorno('2026-11-03').length === 1));
  await p.evaluate(() => { giornoSelezionato = '2026-10-27'; renderListaEventiGiornoV2(); });
  await p.locator('#listaEventiGiornoV2 [data-evento-id]').first().click();
  await p.click('#btnEliminaEventoGiorno');
  ok('"Solo questo giorno" toglie il 27 e lascia il 3/11', await p.evaluate(() => eventiDelGiorno('2026-10-27').length === 0 && eventiDelGiorno('2026-11-03').length === 1));
  await p.evaluate(() => { giornoSelezionato = '2026-10-20'; renderListaEventiGiornoV2(); });
  await p.locator('#listaEventiGiornoV2 [data-evento-id]').first().click();
  await p.click('#btnEliminaEvento');
  ok('"Tutta la serie" elimina tutto', await p.evaluate(() => !AppState.eventiGiorno['2026-10-20'] && eventiDelGiorno('2026-11-03').length === 0));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Buoni pasto: solo quanti, anche 2 in un giorno');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'moderno' });
  await p.evaluate(() => { giornoSelezionato = '2026-10-01'; renderCalendario(); });
  await p.click('#btnModificaGiornoSelezionatoV2');
  ok('buono pasto spento: la scelta 1/2 non si vede', await p.evaluate(() => el('sceltaBuoniPasto').hidden));
  await p.click('[data-indennita-giorno="campoBuonoPasto"]');
  ok('acceso: compare "Buoni pasto in questo giorno" con 1 già scelto', await p.evaluate(() => !el('sceltaBuoniPasto').hidden && document.querySelector('[data-buoni-pasto="1"]').classList.contains('attivo')));
  await p.click('[data-buoni-pasto="2"]');
  await p.click('#btnSalvaTurno');
  const t1 = await p.evaluate(() => AppState.turni['2026-10-01']);
  ok('salvato: 2 buoni pasto il 1° ottobre', t1.buonoPasto === true && t1.buoniPastoGiorno === 2, JSON.stringify({ bp: t1.buonoPasto, n: t1.buoniPastoGiorno }));
  await p.evaluate(() => { AppState.turni['2026-10-02'].buonoPasto = true; salvaTurniStorage(); });
  const r = await p.evaluate(() => ({ n: calcolaRiepilogoOreMese(2026, 9).buoniPasto }));
  ok('nel mese contano 3 (2 + 1; i giorni salvati prima valgono 1)', r.n === 3, JSON.stringify(r));
  await p.evaluate(() => { annoCorrente = 2026; meseCorrente = 9; mostraScheda('report'); renderMeseV3(); });
  const rep = await p.evaluate(() => { const g = el('reportBuoniPasto'); return g && !g.hidden ? g.textContent.replace(/\s+/g, ' ') : ''; });
  ok('Report: "Buoni pasto 3", senza euro', /Buoni pasto.*3\s*$/.test(rep) && !/€/.test(rep), rep);
  await p.evaluate(() => { giornoSelezionato = '2026-10-01'; apriModaleTurno('2026-10-01'); });
  ok('riaprendo il giorno si vede 2', await p.evaluate(() => document.querySelector('[data-buoni-pasto="2"]').classList.contains('attivo')));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Altro: due gruppi, pagina Backup, Tabelle');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.click('#tabAltro');
  const a = await p.evaluate(() => ({ titoli: [...document.querySelectorAll('#sezioneAltro .strumenti-turni-titolo')].filter(x => x.offsetParent).map(x => x.textContent).join(','), backupVisibile: !!el('impostazioniBackupContainer').offsetParent, promemoria: el('campoPromemoriaTurno').checked }));
  ok('Altro: gruppi Utilità, Link e Dati e aiuto con la riga «Impostazioni», backup non più in fondo alla pagina, promemoria spento', a.titoli === 'Utilità,Link,Dati e aiuto' && !a.backupVisibile && !a.promemoria, JSON.stringify(a));
  await p.click('#settingsBackupV4');
  ok('"Backup" apre la sua pagina con telefono e Google Drive, il resto di Altro sparisce', await p.evaluate(() => !!el('btnEsportaBackup').offsetParent && !!el('sezioneBackupDrive').offsetParent && !el('settingsTabelle').offsetParent));
  ok('v3.8.7: backup su Google Drive gratuito, nessun pulsante di acquisto', await p.evaluate(() => !!el('btnSalvaDrive') && !el('btnAcquistaBackupDrive') && !/1,99/.test(el('sezioneBackupDrive').textContent)));
  await p.click('#btnChiudiBackupV4');
  ok('✕ torna ad Altro', await p.evaluate(() => !!el('btnImpostazioniAltro').offsetParent && el('paginaBackupV4').hidden));
  await p.click('#settingsInfoFonti');
  ok('"Info e fonti" apre la sua pagina: avviso non ufficiale, fonti e responsabilità, il resto di Altro sparisce', await p.evaluate(() => !el('paginaInfoV4').hidden && !!document.querySelector('#paginaInfoV4 .avviso-non-ufficiale')?.offsetParent && !!document.querySelector('#paginaInfoV4 .lista-fonti-info')?.offsetParent && !el('settingsTabelle').offsetParent));
  await p.click('#btnChiudiInfoV4');
  ok('✕ torna ad Altro dalla pagina Info e fonti', await p.evaluate(() => !!el('btnImpostazioniAltro').offsetParent && el('paginaInfoV4').hidden));
  await apriImpostazioniAltro(p); await p.click('#settingsTabelle');
  const t = await p.evaluate(() => ({ hero: document.querySelector('.tabelle-hero-v4')?.textContent.replace(/\s+/g, ' ') || '', righe: document.querySelectorAll('#corpoTabelle .riga-tabelle-v4').length, vecchio: !!document.querySelector('.tabelle-hero-v17') }));
  ok('Tabelle: riquadro azzurro con qualifica e modificati, righe al posto del "Centro parametri"', /Assistente Capo · Lazio/.test(t.hero) && /modificati/.test(t.hero) && t.righe >= 1 && !t.vecchio, JSON.stringify(t));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Colori dei turni: ovunque il colore esatto');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  const r = await p.evaluate(() => {
    const rgb = hex => { const n = parseInt(hex.slice(1), 16); return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`; };
    AppState.modelliTurno.find(m => m.id === 'sera').colore = '#C2185B';
    renderTavolozzaPatternSempliceV2();
    const tav = [...document.querySelectorAll('#tavolozzaPatternV2 [data-modello-id-pattern]')].every(b => {
      const m = AppState.modelliTurno.find(x => x.id === b.dataset.modelloIdPattern);
      return b.style.background === rgb(coloreModelloV2(m));
    });
    const sera = document.querySelector('#tavolozzaPatternV2 [data-modello-id-pattern="sera"]').style.background;
    return { tav, sera };
  });
  ok('tavolozza delle sequenze: ogni servizio col suo colore esatto (anche quello scelto a mano)', r.tav && r.sera === 'rgb(194, 24, 91)', JSON.stringify(r));
  ok('nessun punto dell\'app scurisce più il colore del turno', await p.evaluate(async () => {
    const testi = await Promise.all(['script.js', 'js/calendar.js', 'js/shifts.js'].map(f => fetch(f).then(r => r.text())));
    return testi.every(t => !/[^n ]\s*scurisciColore\(|=\s*scurisciColore\(|\(scurisciColore\(|\?\s*scurisciColore\(/.test(t));
  }));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Notifiche: categorie spente (es. Xiaomi)');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), nativo: true });
  await p.evaluate(() => { window.__spenti = [{ id: 'promemoria_turno', nome: 'Promemoria del turno' }];
    Capacitor.Plugins.AvvisoEvento.statoNotifiche = () => Promise.resolve({ attive: true, canaliSpenti: window.__spenti }); });
  await p.click('#tabAltro');
  await apriImpostazioniAltro(p); await p.click('#campoPromemoriaTurno');
  await p.waitForFunction(() => !el('avvisoNotificheTurno').hidden);
  ok('Promemoria del turno acceso con la categoria spenta: avviso con il nome della categoria', await p.evaluate(() => /categoria di notifica «Promemoria del turno» è spenta/.test(el('avvisoNotificheTurno').textContent)));
  await p.click('#btnAttivaNotificheTurno');
  ok('"Attiva notifiche" apre direttamente quella categoria', await p.evaluate(() => window.__log.some(x => x[0] === 'impostazioni' && x[1].canale === 'promemoria_turno')));
  await p.evaluate(() => { window.__spenti = []; document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForFunction(() => el('avvisoNotificheTurno').hidden);
  ok('tornando con la categoria accesa l\'avviso sparisce', true);
  await p.evaluate(() => { window.__spenti = [{ id: 'avviso_evento_semplice', nome: 'Promemoria eventi' }, { id: 'promemoria_turno', nome: 'Promemoria del turno' }]; window.__log = []; });
  await p.click('#tabCalendario');
  await p.evaluate(() => { giornoSelezionato = '2026-10-20'; renderCalendario(); apriModificaEventoV2(null); });
  await p.waitForFunction(() => !el('avvisoPermessiEvento').hidden);
  ok('nel nuovo evento: avviso con le categorie spente', await p.evaluate(() => /alcune categorie di notifica sono spente \(«Promemoria eventi», «Promemoria del turno»\)/.test(el('avvisoPermessiEvento').textContent)));
  await p.evaluate(() => { el('btnAltreOpzioniEvento').click(); });
  await p.click('#btnAttivaNotificheEvento');
  ok('più categorie spente: si aprono le notifiche dell\'app', await p.evaluate(() => window.__log.some(x => x[0] === 'impostazioni' && !x[1].canale)));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Controllo promemoria (batteria, Xiaomi, prova)');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), nativo: true });
  await p.evaluate(() => {
    window.__stato = { attive: true, canaliSpenti: [], batteriaLimitata: true, allarmiEsatti: false, xiaomi: true };
    const f = (nome, risposta) => a => { window.__log.push([nome, JSON.parse(JSON.stringify(a || {}))]); return Promise.resolve(risposta || {}); };
    Object.assign(Capacitor.Plugins.AvvisoEvento, { statoNotifiche: () => Promise.resolve(window.__stato), apriImpostazioniBatteria: f('batteria'), apriAvvioAutomatico: f('avvio', { pagina: 'avvio' }) });
  });
  await p.click('#tabAltro');
  await p.waitForFunction(() => !el('settingsControlloPromemoria').hidden);
  ok('Altro: riga "Controllo promemoria" con 1 cosa da sistemare', await p.evaluate(() => el('riassuntoControlloPromemoria').textContent === '1 cosa da sistemare'));
  ok('promemoria del turno spento: nessun avviso batteria', await p.evaluate(() => el('avvisoBatteriaTurno').hidden));
  await apriImpostazioniAltro(p); await p.click('#campoPromemoriaTurno');
  await p.waitForFunction(() => !el('avvisoBatteriaTurno').hidden);
  ok('promemoria del turno acceso e batteria limitata: avviso "potrebbero arrivare in ritardo"', await p.evaluate(() => /potrebbero arrivare in ritardo/.test(el('avvisoBatteriaTurno').textContent) && el('avvisoNotificheTurno').hidden));
  await p.click('#avvisoBatteriaTurno [data-sistema-batteria]');
  ok('"Sistema adesso" apre le impostazioni della batteria', await p.evaluate(() => window.__log.some(x => x[0] === 'batteria')));
  await apriImpostazioniAltro(p); await p.click('#settingsControlloPromemoria');
  await p.waitForFunction(() => document.querySelectorAll('#listaControlloPromemoria .controllo-riga').length);
  const c = await p.evaluate(() => ({ esito: el('esitoControlloPromemoria').textContent,
    righe: [...document.querySelectorAll('.controllo-riga')].map(r => r.dataset.rigaControllo + ':' + r.className.split(' ')[1]).join(),
    allarmi: document.querySelector('[data-riga-controllo="allarmi"]').textContent }));
  ok('controllo: notifiche ✓, categorie ✓, allarmi ✓ (sveglia di sistema), batteria !, avvio automatico (solo Xiaomi)', c.righe === 'notifiche:ok,categorie:ok,allarmi:ok,batteria:no,avvio:info' && /sveglia di sistema/.test(c.allarmi) && /1 cosa da sistemare/.test(c.esito), JSON.stringify(c));
  await p.click('[data-controllo="avvio"]');
  ok('"Apri" avvio automatico', await p.evaluate(() => window.__log.some(x => x[0] === 'avvio')));
  await p.evaluate(() => { window.__stato = { attive: true, canaliSpenti: [], batteriaLimitata: false, allarmiEsatti: true, xiaomi: false }; document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForFunction(() => /Tutto a posto/.test(el('esitoControlloPromemoria').textContent));
  ok('tornando con la batteria "senza restrizioni": tutto a posto, niente riga Xiaomi sugli altri telefoni', await p.evaluate(() => !document.querySelector('[data-riga-controllo="avvio"]') && !document.querySelector('.controllo-riga.no')));
  await p.click('#btnNotificaProva');
  const prova = await p.evaluate(() => { const x = window.__log.find(y => y[0] === 'av.programma' && y[1] && /^(Notifica di prova|Prova · Prossimo turno)/.test(y[1].titolo)); return x && { ...x[1], tra: x[1].quandoMs - Date.now() }; });
  ok('notifica di prova tra 10 secondi, notifica semplice', prova && /^Prova · Prossimo turno: \w+/.test(prova.titolo) && /alle \d\d:\d\d · fino alle \d\d:\d\d\. Se la vedi/.test(prova.testo) && prova.durataSec === 0 && prova.tra > 7000 && prova.tra <= 10000, JSON.stringify(prova));
  await p.click('#btnChiudiControlloPromemoria');
  await p.waitForFunction(() => el('riassuntoControlloPromemoria').textContent === 'Tutto a posto' && el('avvisoBatteriaTurno').hidden);
  ok('chiudendo: in Altro "Tutto a posto" e avviso batteria sparito', true);
  await p.evaluate(() => { window.__stato = { attive: false, canaliSpenti: [], batteriaLimitata: true, xiaomi: false }; });
  await apriImpostazioniAltro(p); await p.click('#settingsControlloPromemoria');
  await p.waitForFunction(() => /2 cose da sistemare/.test(el('esitoControlloPromemoria').textContent));
  ok('notifiche spente: 2 cose (notifiche e batteria), le categorie non si contano', await p.evaluate(() => !document.querySelector('[data-riga-controllo="categorie"]')));
  await p.click('#btnChiudiControlloPromemoria');
  await p.evaluate(() => { window.__stato = { attive: true, canaliSpenti: [], batteriaLimitata: true, xiaomi: false }; });
  await p.click('#tabCalendario');
  await p.evaluate(() => { giornoSelezionato = '2026-10-20'; renderCalendario(); apriModificaEventoV2(null); });
  await p.waitForFunction(() => !el('avvisoBatteriaEvento').hidden);
  ok('nuovo evento con promemoria: avviso batteria anche lì', await p.evaluate(() => el('avvisoPermessiEvento').hidden));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Evento: giornata a ore e scheda dal basso');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'moderno', eventi: { '2026-10-17': [{ id: 'evento_1', titolo: 'Visita medica', oraInizio: '10:00', oraFine: '11:00', colore: '#2E9E5B' }] } });
  // 17/10: Pomeriggio 13–19; il 16 c'è la Sera 19–01 che finisce dopo mezzanotte.
  await p.evaluate(() => { giornoSelezionato = '2026-10-17'; renderCalendario(); });
  await p.click('#btnFabGiorno'); await p.click('#btnNuovoEventoGiornoV2');
  const g = await p.evaluate(() => ({
    ore: document.querySelectorAll('#giornataEventoOre .giornata-ora').length,
    turni: [...document.querySelectorAll('.giornata-turno b')].map(b => b.textContent).join(' | '),
    eventi: [...document.querySelectorAll('.giornata-evento b')].map(b => b.textContent).join(),
    nuovo: document.querySelectorAll('.giornata-nuovo').length,
    testa: el('giornataEventoTitolo').textContent + ' / ' + el('giornataEventoSotto').textContent
  }));
  ok('la giornata ha 24 ore, il turno del giorno e quello di ieri che finisce stanotte', g.ore === 24 && /Turno Pomeriggio/.test(g.turni) && /Sera \(da ieri\)/.test(g.turni), JSON.stringify(g));
  ok('si vedono gli altri eventi e il nuovo evento evidenziato', g.eventi === 'Visita medica' && g.nuovo === 1, JSON.stringify(g));
  ok('in alto il giorno e il turno', /Sabato 17 ottobre/.test(g.testa) && /Turno Pomeriggio 13:00 – 19:00 · 1 evento/.test(g.testa), g.testa);
  await p.locator('#giornataEventoScorri').evaluate(n => { n.scrollTop = 21 * ALTEZZA_ORA_GIORNATA - 100; });
  const box2 = await p.locator('#giornataEventoOre').boundingBox();
  await p.mouse.click(box2.x + box2.width - 30, box2.y + 21.2 * 48);
  ok('tocco su un\'ora: l\'evento parte da lì e dura sempre 1 ora', await p.evaluate(() => el('campoEventoOraInizio').value === '21:00' && el('campoEventoOraFine').value === '22:00'), await p.evaluate(() => el('campoEventoOraInizio').value + '-' + el('campoEventoOraFine').value));
  ok('nessun avviso se l\'evento è fuori dal turno', await p.evaluate(() => el('avvisoSovrapposizioneEvento').hidden));
  await p.fill('#campoEventoOraInizio', '18:30'); await p.dispatchEvent('#campoEventoOraInizio', 'change');
  const sov = await p.evaluate(() => ({ fine: el('campoEventoOraFine').value, avviso: el('avvisoSovrapposizioneEvento').hidden ? '' : el('avvisoSovrapposizioneEvento').textContent, affiancati: document.querySelector('.giornata-nuovo').style.width }));
  ok('cambiando l\'inizio la fine si sposta con lui', sov.fine === '19:30', sov.fine);
  ok('evento sopra al turno: avviso e blocchi affiancati', /Durante il turno Pomeriggio \(13:00 – 19:00\)/.test(sov.avviso) && /50%/.test(sov.affiancati), JSON.stringify(sov));
  await p.fill('#campoEventoOraInizio', '00:15'); await p.dispatchEvent('#campoEventoOraInizio', 'change');
  ok('anche con il turno di ieri che finisce stanotte', await p.evaluate(() => /turno di ieri/.test(el('avvisoSovrapposizioneEvento').textContent) && !el('avvisoSovrapposizioneEvento').hidden));
  await p.fill('#campoEventoTitolo', 'Dentista');
  ok('il titolo scritto compare nella giornata', await p.evaluate(() => document.querySelector('.giornata-nuovo b').textContent === 'Dentista'));
  await p.click('[data-opzione-evento="ripeti"]');
  ok('scorciatoia "Non si ripete": apre la scheda', await p.evaluate(() => el('overlayEvento').classList.contains('espanso') && !!el('campoEventoRipeti').offsetParent));
  await p.click('#manigliaFoglioEvento');
  ok('la maniglia riduce di nuovo la scheda', await p.evaluate(() => el('overlayEvento').classList.contains('compatto')));
  await p.press('#campoEventoTitolo', 'Enter');
  const salvato = await p.evaluate(() => (AppState.eventiGiorno['2026-10-17'] || []).find(e => e.titolo === 'Dentista'));
  ok('Invio sulla tastiera salva l\'evento con l\'orario scelto', salvato && salvato.oraInizio === '00:15' && salvato.oraFine === '01:15' && await p.evaluate(() => el('overlayEvento').hidden), JSON.stringify(salvato));
  await p.evaluate(() => { giornoSelezionato = '2026-10-17'; renderListaEventiGiornoV2(); });
  await p.locator('#listaEventiGiornoV2 [data-evento-id="evento_1"]').first().click();
  ok('modifica di un evento: scheda già aperta, l\'evento non è doppio nella giornata', await p.evaluate(() => el('overlayEvento').classList.contains('espanso') && document.querySelectorAll('.giornata-evento').length === 1 && document.querySelector('.giornata-nuovo b').textContent === 'Visita medica'));
  await p.click('#campoEventoTuttoIlGiorno');
  ok('"Tutto il giorno": l\'evento va nella striscia in alto e gli orari spariscono', await p.evaluate(() => !el('giornataEventoTutto').hidden && /Visita medica/.test(el('giornataEventoTutto').textContent) && !document.querySelector('.giornata-nuovo') && el('campiEventoOrario').hidden && !el('etichettaTuttoGiornoEvento').hidden));
  await p.click('#btnChiudiEventoFoglio');
  ok('✕ in alto chiude senza salvare', await p.evaluate(() => el('overlayEvento').hidden && !AppState.eventiGiorno['2026-10-17'].find(e => e.id === 'evento_1').tuttoIlGiorno));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.1: evento in stile Google e calendario classico');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), nativo: true, eventi: { '2026-10-16': [{ id: 'evento_1', titolo: 'Visita medica', oraInizio: '10:00', colore: '#2E9E5B' }] } });
  await p.evaluate(() => { giornoSelezionato = '2026-10-20'; renderCalendario(); });
  await p.click('#btnFabGiorno'); await p.click('#btnNuovoEventoGiornoV2');
  await p.waitForTimeout(150);
  const r = await p.evaluate(() => ({ riepilogo: document.querySelector('.foglio-evento-riepilogo').textContent.replace(/\s+/g, ' ').trim(), pallino: getComputedStyle(el('pallinoColoreEvento')).backgroundColor }));
  ok('scheda compatta: riepilogo "Blu · Non si ripete · 10 minuti prima"', /Blu/.test(r.riepilogo) && /Non si ripete/.test(r.riepilogo) && /10 minuti prima/.test(r.riepilogo) && r.pallino === 'rgb(46, 125, 215)', JSON.stringify(r));
  await p.click('#btnAltreOpzioniEvento');
  ok('aperta a tutto schermo con ✕ e Salva in alto', await p.evaluate(() => { const f = document.querySelector('#overlayEvento .foglio-evento').getBoundingClientRect(); const s = el('btnSalvaEvento').getBoundingClientRect(); return f.top <= 1 && s.top < 120 && !!el('btnChiudiEventoFoglio').offsetParent; }));
  ok('avviso forte: un solo interruttore, spento', await p.evaluate(() => !!el('campoEventoAvvisoForte').offsetParent && !el('campoEventoAvvisoForte').checked && !el('campoEventoAvvisoDurata').offsetParent));
  await p.fill('#campoEventoTitolo', 'Udienza');
  await p.click('#campoEventoAvvisoForte');
  await p.click('#sceltaColoreEvento [data-colore-evento="#D64545"]');
  await p.click('#btnSalvaEvento');
  const ev = await p.evaluate(() => AppState.eventiGiorno['2026-10-20'][0]);
  ok('interruttore acceso: 10 secondi di suono e vibrazione', ev.avvisoSecondi === 10 && ev.avvisoModo === 'suono_vibra', JSON.stringify(ev));
  await p.locator('#listaEventiGiornoV2 [data-evento-id]').first().click();
  ok('riaprendo l\'evento l\'interruttore è acceso', await p.evaluate(() => el('campoEventoAvvisoForte').checked));
  await p.click('#btnChiudiEventoFoglio');
  ok('benvenuto: niente più "due volte"', await p.evaluate(() => !/due volte/.test(document.body.innerHTML) && /poi <b>Turno<\/b> o <b>Modifica<\/b>/.test(document.body.innerHTML)));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'classico', eventi: { '2026-10-16': [{ id: 'evento_1', titolo: 'Visita medica', oraInizio: '10:00', colore: '#2E9E5B' }] } });
  const c = await p.evaluate(() => {
    const oggi = document.querySelector('.giorno-cella.oggi .c2-numero');
    const ev = document.querySelector('.giorno-cella[data-data="2026-10-16"] .c2-eventi i');
    const altezze = new Set([...document.querySelectorAll('#calendarioGriglia .giorno-cella')].map(c => Math.round(c.getBoundingClientRect().height)));
    return { classico: !document.body.classList.contains('calendario-moderno'), oggi: oggi && getComputedStyle(oggi).backgroundColor, ev: ev && getComputedStyle(ev).width, barrato: [...document.querySelectorAll('.giorno-cella .c2-numero')].some(n => getComputedStyle(n).textDecorationLine === 'line-through'), altezze: altezze.size, sigla: (document.querySelector('.giorno-cella[data-data="2026-10-16"] .c2-sigla') || {}).textContent };
  });
  // v3.8.36: a un turno nuovo l'app propone un colore che nessun altro turno usa.
  const cp = await p.evaluate(() => { apriModificaModelloV2(null); const c = el('campoModModelloColore').value.toLowerCase(); const usati = (AppState.modelliTurno || []).map(m => String(coloreModelloV2(m)).toLowerCase()); el('overlayModificaModello').hidden = true; return { c, libero: !usati.includes(c), tav: document.querySelectorAll('#tavolozzaModello [data-colore-tavolozza]').length }; });
  ok('Nuovo servizio: colore proposto libero e tavolozza di 24 colori (tenui e accesi)', cp.libero && cp.tav === 24, JSON.stringify(cp));
  // v3.8.38: il backup automatico su Drive parte anche se Google ci mette un po' a essere pronto (sul telefono non partiva).
  const ba = await p.evaluate(async () => {
    const prima = { auto: TurniPSStorage.getItem(CHIAVE_BACKUP_DRIVE_AUTO), ult: TurniPSStorage.getItem(CHIAVE_ULTIMO_BACKUP_DRIVE) };
    TurniPSStorage.setItem(CHIAVE_BACKUP_DRIVE_AUTO, '1'); TurniPSStorage.setItem(CHIAVE_ULTIMO_BACKUP_DRIVE, new Date(Date.now() - 6 * 86400000).toISOString());
    const vecchi = { plug: pluginGoogleSignInNativo, salva: salvaBackupSuDrive, tok: tokenClientGoogle };
    let salvato = 0; tokenClientGoogle = null; ultimoControlloBackupAuto = 0;
    pluginGoogleSignInNativo = () => ({ initialize: () => new Promise(r => setTimeout(r, 80)), signIn: async () => ({ accessToken: 'prova' }) });
    salvaBackupSuDrive = async o => { if(o && o.automatico) salvato++; return true; };
    TurniPSStorage.removeItem('simCedolino_tentativoBackupAuto_v1');
    await avviaBackupDriveAutomatico();
    ultimoControlloBackupAuto = 0; await avviaBackupDriveAutomatico(); // subito dopo non riprova (un tentativo ogni 6 ore)
    TurniPSStorage.removeItem('simCedolino_tentativoBackupAuto_v1');
    pluginGoogleSignInNativo = vecchi.plug; salvaBackupSuDrive = vecchi.salva; tokenClientGoogle = vecchi.tok; tokenAccessoDriveCorrente = null;
    prima.auto === null ? TurniPSStorage.removeItem(CHIAVE_BACKUP_DRIVE_AUTO) : TurniPSStorage.setItem(CHIAVE_BACKUP_DRIVE_AUTO, prima.auto);
    prima.ult === null ? TurniPSStorage.removeItem(CHIAVE_ULTIMO_BACKUP_DRIVE) : TurniPSStorage.setItem(CHIAVE_ULTIMO_BACKUP_DRIVE, prima.ult);
    return salvato;
  });
  ok('backup automatico su Drive: dopo 6 giorni parte, anche se Google è pronto in ritardo', ba === 1, String(ba));
  // v3.8.39: un turno nuovo colorato nella stessa fascia non cambia il colore degli altri turni.
  const cf = await p.evaluate(() => { const prima = coloreGiornoVista({ data: '2026-10-08', oraInizio: '07:00', oraFine: '13:00', modelloId: 'mattina' }); AppState.modelliTurno.push({ id: 'personalizzato_prova', nome: 'Scorta', oraInizio: '08:00', oraFine: '16:00', sigla: 'SC', colore: '#1E88E5' }); const dopo = coloreGiornoVista({ data: '2026-10-08', oraInizio: '07:00', oraFine: '13:00', modelloId: 'mattina' }); const suo = coloreGiornoVista({ data: '2026-10-08', oraInizio: '08:00', oraFine: '16:00', modelloId: 'personalizzato_prova' }); AppState.modelliTurno = AppState.modelliTurno.filter(m => m.id !== 'personalizzato_prova'); return { prima, dopo, suo }; });
  ok('un turno nuovo blu di mattina non colora di blu i giorni di Mattino', cf.prima === cf.dopo && cf.suo === '#1E88E5', JSON.stringify(cf));
  // v3.8.39: dati rovinati non bloccano l'app; lo straordinario rimasto su un giorno di riposo non compare.
  const dr = await p.evaluate(() => ({ puliti: Object.keys(pulisciTurni({ '2026-10-01': null, 'x': {}, '2026-10-02': { riposo: true } })).join(), str: minutiStraordinario({ riposo: true, straordinarioDopoInizio: '10:00', straordinarioDopoFine: '12:00' }), strTurno: minutiStraordinario({ oraInizio: '07:00', oraFine: '13:00', straordinarioDopoInizio: '13:00', straordinarioDopoFine: '15:00' }) }));
  ok('giorni rovinati scartati al caricamento; niente «+2h» su un riposo', dr.puliti === '2026-10-02' && dr.str === 0 && dr.strTurno === 120, JSON.stringify(dr));
  // v3.8.40: colori di serie vivaci: chi aveva i vecchi pastello passa ai nuovi, chi ne aveva di suoi no; le anteprime
  // di Stile calendario seguono i colori veri; il testo bianco o scuro si sceglie per il contrasto.
  const cv = await p.evaluate(() => { const prima = AppState.coloriTurni; AppState.coloriTurni = { sera: '#F5A0C0', mattina: '#123456' }; migraColoriDiSerie(true); const r = { sera: AppState.coloriTurni.sera, mattina: AppState.coloriTurni.mattina }; AppState.coloriTurni = prima; aggiornaAnteprimeStileCalendario(); const c = document.querySelector('.stile-anteprima:not(.stile-anteprima-moderno) [data-sa="sera"]'); r.anteprima = c && c.style.background; r.arancio = testoSuColore('#FB8C00'); r.viola = testoSuColore('#8E24AA'); return r; });
  ok('colori di serie vivaci: pastello → nuovi, colori propri intatti, anteprime con i colori veri, testo per contrasto', cv.sera.toLowerCase() === '#d81b60' && cv.mattina === '#123456' && /rgb\(216, 27, 96\)|#d81b60/i.test(cv.anteprima || '') && cv.arancio === '#1E2129' && cv.viola === '#FFFFFF', JSON.stringify(cv));
  // v3.8.43: cambiando solo l'orario di un giorno (stessa fascia) il turno resta quello scelto, non diventa «Sera».
  const om = await p.evaluate(() => { AppState.modelliTurno.push({ id: 'personalizzato_op', nome: 'OP Stadio', oraInizio: '18:00', oraFine: '00:00', sigla: 'OP' }); const prima = AppState.turni['2026-10-14']; AppState.turni['2026-10-14'] = { data: '2026-10-14', oraInizio: '18:00', oraFine: '00:00', modelloId: 'personalizzato_op' }; apriModaleTurno('2026-10-14'); el('campoOraInizio').value = '16:00'; el('campoOraFine').value = '00:00'; const a = leggiTurnoDalModale().modelloId; el('campoOraInizio').value = '07:00'; el('campoOraFine').value = '13:00'; const b = leggiTurnoDalModale().modelloId; const colore = coloreGiornoVista({ data: '2026-10-14', oraInizio: '07:00', oraFine: '13:00', modelloId: 'personalizzato_op' }); const coloreSuo = coloreGiornoVista({ data: '2026-10-14', oraInizio: '18:00', oraFine: '00:00', modelloId: 'personalizzato_op' }); document.querySelector('#pannelloTurno [data-modello-giorno="mattina"]').click(); const c = leggiTurnoDalModale().modelloId; el('pannelloTurno').hidden = true; AppState.turni['2026-10-14'] = prima; AppState.modelliTurno = AppState.modelliTurno.filter(m => m.id !== 'personalizzato_op'); return { a, b, c, stessoColore: colore === coloreSuo }; });
  ok('OP Stadio resta OP Stadio (e del suo colore) con qualsiasi orario; toccando «Matt.» diventa Mattino', om.a === 'personalizzato_op' && om.b === 'personalizzato_op' && om.c === 'mattina' && om.stessoColore, JSON.stringify(om));
  // v3.8.44: mettendo Riposo (o un'assenza) a un turno con ordine pubblico e straordinario, questi si tolgono; il permesso breve resta.
  const rp = await p.evaluate(() => { const prima = AppState.turni['2026-10-14']; AppState.turni['2026-10-14'] = { data: '2026-10-14', oraInizio: '21:00', oraFine: '03:00', ordinePubblico: true, opSede: 'sede', reperibilita: true, straordinarioPrimaInizio: '18:00', straordinarioPrimaFine: '21:00' }; apriModaleTurno('2026-10-14'); el('campoRiposo').checked = true; const r = leggiTurnoDalModale(); el('campoRiposo').checked = false; const lav = leggiTurnoDalModale(); el('pannelloTurno').hidden = true; const vecchio = pulisciTurni({ '2026-10-15': { riposo: true, ordinePubblico: true, buonoPasto: true, buoniPastoGiorno: 1, permessoBreveAttivo: true } })['2026-10-15']; AppState.turni['2026-10-14'] = prima; return { rOP: r.ordinePubblico, rRep: r.reperibilita, rStr: r.straordinarioPrimaInizio, lavOP: lav.ordinePubblico, lavStr: lav.straordinarioPrimaInizio, vOP: vecchio.ordinePubblico, vBP: vecchio.buonoPasto, vPB: vecchio.permessoBreveAttivo }; });
  ok('Riposo toglie ordine pubblico, reperibilità e straordinario rimasti (anche nei giorni già salvati); il turno lavorato li tiene', !rp.rOP && !rp.rRep && !rp.rStr && rp.lavOP && rp.lavStr === '18:00' && !rp.vOP && !rp.vBP && rp.vPB, JSON.stringify(rp));
  // v3.8.44: nella scheda del giorno, scegliendo un turno diverso le indennità e lo straordinario si tolgono; lo stesso turno li tiene.
  const ct = await p.evaluate(() => { const prima = AppState.turni['2026-10-14']; AppState.turni['2026-10-14'] = { data: '2026-10-14', oraInizio: '19:00', oraFine: '00:00', modelloId: 'sera', ordinePubblico: true, buonoPasto: true, buoniPastoGiorno: 1, permessoBreveAttivo: true, permessoBreveOraInizio: '19:00', permessoBreveOraFine: '20:00', straordinarioDopoInizio: '00:00', straordinarioDopoFine: '02:00' }; apriModaleTurno('2026-10-14'); const chip = id => document.querySelector(`#pannelloTurno [data-modello-giorno="${id}"]`).click(); chip('sera'); const stesso = leggiTurnoDalModale(); chip('mattina'); const altro = leggiTurnoDalModale(); const toasts = [...document.querySelectorAll('#toastContainer .toast-v20')]; const ts = toasts[toasts.length - 1]; const testoToast = ts ? ts.querySelector('.toast-text').textContent : ''; ts && ts.querySelector('.toast-azione').click(); const rimesso = leggiTurnoDalModale(); el('campoOrdinePubblico').checked = true; chip('mattina'); const dopo = leggiTurnoDalModale(); el('pannelloTurno').hidden = true; AppState.turni['2026-10-14'] = prima; return { sOP: stesso.ordinePubblico, sStr: stesso.straordinarioDopoInizio, aOP: altro.ordinePubblico, aBP: altro.buonoPasto, aStr: altro.straordinarioDopoInizio + altro.straordinarioPrimaInizio, aPB: altro.permessoBreveAttivo, aMod: altro.modelloId, dOP: dopo.ordinePubblico, testoToast, rOP: rimesso.ordinePubblico, rBP: rimesso.buonoPasto, rStr: !!(rimesso.straordinarioDopoInizio || rimesso.straordinarioPrimaInizio), rMod: rimesso.modelloId }; });
  ok('cambiando turno nella scheda del giorno si tolgono indennità e straordinario (il permesso breve resta), con avviso «Tolti: …» e «Rimetti»; stesso turno li tiene', ct.sOP && !!ct.sStr && !ct.aOP && !ct.aBP && ct.aStr === '' && ct.aPB && ct.aMod === 'mattina' && ct.dOP && /^Tolti: Ordine pubblico, Buono pasto, \d+(,\d+)? h straordinario$/.test(ct.testoToast) && ct.rOP && ct.rBP && ct.rStr && ct.rMod === 'mattina', JSON.stringify(ct));
  // v3.8.33: nel Classico si sceglie cosa mostrare: nome corto, lettera o la sigla del turno (e finisce nel backup).
  const sg = await p.evaluate(() => { const out = {}; for(const m of ['lettera', 'sigla', 'nome']){ document.querySelector(`[data-sigla-classico="${m}"]`).click(); out[m] = document.querySelector('.giorno-cella[data-data="2026-10-16"] .c2-sigla').textContent; } out.backup = costruisciDatiBackup().siglaClassico; return out; });
  ok('Classico: «Lettera» mostra S, «La tua sigla» SE, «Nome corto» Sera; la scelta va nel backup', sg.lettera === 'S' && sg.sigla === 'SE' && sg.nome === 'Sera' && sg.backup === 'nome', JSON.stringify(sg));
  // v3.8.33: Classico rifatto — caselle tutte alte uguali, sigla corta, oggi nel cerchio blu, eventi a pallino.
  ok('calendario classico: oggi nel cerchio blu, eventi a pallino, caselle uguali, sigla corta', c.classico && /^rgb\(/.test(c.oggi || '') && c.oggi !== 'rgba(0, 0, 0, 0)' && c.ev === '6px' && !c.barrato && c.altezze === 1 && /^(Matt|Pom|Sera|Not|Rip)$/.test(c.sigla || ''), JSON.stringify(c));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'moderno', eventi: { '2026-10-16': [{ id: 'evento_1', titolo: 'Visita medica', oraInizio: '10:00', colore: '#2E9E5B' }, { id: 'evento_2', titolo: 'Palestra', oraInizio: '18:00', colore: '#D64545' }] } });
  const m = await p.evaluate(() => [...document.querySelectorAll('.giorno-cella[data-data="2026-10-16"] .mod-evento')].map(e => getComputedStyle(e).backgroundColor + ' ' + getComputedStyle(e).width + ' ' + e.textContent.length));
  ok('calendario moderno: un pallino per evento, del suo colore, senza nome tagliato', m.join('|') === 'rgb(46, 158, 91) 8px 0|rgb(214, 69, 69) 8px 0', JSON.stringify(m));
  // v3.8.30: lo straordinario si vede dal mese, sotto il turno, con le ore
  const st = await p.evaluate(() => { const alt0 = document.querySelector('.giorno-cella[data-data="2026-10-20"]').offsetHeight;
    Object.assign(AppState.turni['2026-10-16'], { riposo: false, oraInizio: '07:00', oraFine: '13:00', modelloId: 'mattina', straordinarioDopoInizio: '13:00', straordinarioDopoFine: '14:30' }); renderCalendario();
    const c = document.querySelector('.giorno-cella[data-data="2026-10-16"]'), s = c.querySelector('.mod-straord'), t = c.querySelector('.mod-turno'), e = c.querySelector('.mod-eventi');
    return { testo: s && s.textContent, sotto: !!s && s.getBoundingClientRect().top >= t.getBoundingClientRect().bottom - 1 && e.getBoundingClientRect().top >= s.getBoundingClientRect().bottom - 1, alta: c.offsetHeight === alt0, altri: document.querySelectorAll('.mod-straord').length }; });
  ok('straordinario nella casella: «+1,5h» sotto il turno e sopra i pallini, solo in quel giorno, riga alta uguale', st.testo === '+1,5h' && st.sotto && st.alta && st.altri === 1, JSON.stringify(st));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('v3.8.8: lavorato in festivo / sul riposo mostrano il turno svolto');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'moderno' });
  const r = await p.evaluate(() => {
    Object.assign(AppState.turni['2026-10-14'], { recuperoFestivoLavorato: true });
    AppState.turni['2026-10-15'] = { data: '2026-10-15', oraInizio: '07:00', oraFine: '13:00', modelloId: 'mattina', compensazioneRiposo: true };
    renderCalendario();
    const t = d => document.querySelector(`[data-data="${d}"] .mod-turno`)?.textContent;
    return { lf: t('2026-10-14'), lr: t('2026-10-15'), atteso: document.querySelector('[data-data="2026-10-13"] .mod-turno')?.textContent };
  });
  ok('casella con "Lavorato in festivo": il turno (non "LF")', r.lf && r.lf !== 'LF', JSON.stringify(r));
  ok('casella con "Lavorato sul riposo": il turno (Matt., non "LR")', r.lr === 'Matt.', JSON.stringify(r));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.9: regole delle assenze (SIULP)');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  const r = await p.evaluate(() => {
    const co = AppState.assenze.find(a => a.nome === 'Congedo ordinario');
    const pb = AppState.assenze.find(a => a.nome === 'Permesso breve');
    const out = { pb: pb.valore };
    const prova = (anni, sett) => { AppState.anagrafica = { ...AppState.anagrafica, anni: String(anni) }; co.settimana = sett; aggiornaCongedoAutomatico(); return co.valore; };
    out.t2 = prova(2, '6'); out.t10 = prova(10, '6'); out.t18 = prova(18, '6'); out.t30 = prova(30, '6');
    out.u18 = prova(18, '5'); out.u2 = prova(2, '5');
    prova(18, '6');
    co.valore = 40; co.manuale = true; aggiornaCongedoAutomatico(); out.manuale = co.valore;
    co.manuale = false; aggiornaCongedoAutomatico(); out.ritorno = co.valore;
    // 8 dicembre 2026 è martedì, 1 novembre 2026 è domenica.
    out.dic8 = lavoratoInFestivo({ data: '2026-12-08', oraInizio: '07:00', oraFine: '13:00' });
    out.nov1 = lavoratoInFestivo({ data: '2026-11-01', oraInizio: '07:00', oraFine: '13:00' });
    out.riposo = lavoratoInFestivo({ data: '2026-12-08', riposo: true });
    out.escluso = lavoratoInFestivo({ data: '2026-12-08', oraInizio: '07:00', oraFine: '13:00', recuperoFestivoEscluso: true });
    return out;
  });
  ok('permesso breve: 36 ore l\'anno (non più 54)', r.pb === 36, JSON.stringify(r));
  ok('congedo turnista (6 giorni): 30 / 32 / 37 / 45 per 2, 10, 18, 30 anni', r.t2 === 30 && r.t10 === 32 && r.t18 === 37 && r.t30 === 45, JSON.stringify(r));
  ok('congedo settimana corta (5 giorni): 26 con 2 anni, 32 con 18 anni', r.u2 === 26 && r.u18 === 32, JSON.stringify(r));
  ok('congedo cambiato a mano resta; "usa il calcolo automatico" lo rimette', r.manuale === 40 && r.ritorno === 37, JSON.stringify(r));
  ok('lavorato in festivo: sì l\'8 dicembre (martedì), no il 1° novembre (domenica), no a riposo o se spento a mano', r.dic8 && !r.nov1 && !r.riposo && !r.escluso, JSON.stringify(r));
  await p.evaluate(() => { localStorage.setItem('simCedolino_saldiPartenza_v1', JSON.stringify({ data: '2026-10-01', congedoAnni: { 2026: 20 }, recuperoRiposo: 0, recuperoFestivo: 0, riposoCompensativoOre: 0 })); });
  await p.click('#tabAssenze');
  await p.evaluate(() => { renderAssenze(); document.querySelector('.card-assenza[data-id] .card-assenza-compact').click(); });
  await p.click('.card-assenza-aperta [data-settimana-congedo="5"]');
  ok('scheda Congedo ordinario: "Settimana corta" porta i giorni a 32 (18 anni), "Turnista" a 37', await p.evaluate(() => AppState.assenze.find(a => a.nome === 'Congedo ordinario').valore === 32) && await (async () => { await p.click('[data-settimana-congedo="6"]'); return p.evaluate(() => AppState.assenze.find(a => a.nome === 'Congedo ordinario').valore === 37); })());
  ok('riposi legge: "Entro il 31/12" (a ottobre in arancione)', await p.evaluate(() => /Entro il 31\/12/.test(document.body.innerText) && !!document.querySelector('.scadenza-assenza.vicina')));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.10: colori solo sui turni, "Stile calendario" senza tavolozza');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'moderno' });
  await p.click('#tabTurni');
  await p.click('#settingsColori');
  ok('"Stile calendario": solo Classico/Moderno e a colori, nessun colore da scegliere', await p.evaluate(() => !document.querySelector('#pannelloColoriTurni input[type=color]') && !!document.querySelector('#pannelloColoriTurni [data-stile-calendario]') && /Stile calendario/.test(el('pannelloColoriTurni').textContent)));
  const r = await p.evaluate(() => {
    const m = AppState.modelliTurno.find(x => x.id === 'mattina'); m.colore = '#FF0000'; salvaModelliTurnoStorage(); renderCalendario();
    const d = Object.keys(AppState.turni).find(k => k.startsWith('2026-10') && AppState.turni[k].modelloId === 'mattina');
    return getComputedStyle(document.querySelector(`[data-data="${d}"] .mod-turno b`)).backgroundColor;
  });
  ok('colore cambiato sul turno Mattino: il calendario si aggiorna', r === 'rgb(255, 0, 0)', r);
  const ass = await p.evaluate(() => {
    const co = AppState.assenze.find(a => a.nome === 'Congedo ordinario');
    AppState.turni['2026-10-21'] = { data: '2026-10-21', assenzaTipo: co.id };
    renderCalendario();
    const prima = getComputedStyle(document.querySelector('[data-data="2026-10-21"] .mod-turno b')).backgroundColor;
    co.coloreCalendario = '#A8E0B0'; renderCalendario();
    const dopo = getComputedStyle(document.querySelector('[data-data="2026-10-21"] .mod-turno b')).backgroundColor;
    return { prima, dopo };
  });
  ok('assenza: grigio di partenza, poi il colore scelto nella sua scheda (C.O. verde)', ass.prima === 'rgb(216, 218, 224)' && ass.dopo === 'rgb(168, 224, 176)', JSON.stringify(ass));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.10: giorno come Google Calendar (riga del turno e pulsante ＋)');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.evaluate(() => selezionaGiorno('2026-10-09'));
  ok('data sopra con "· oggi", niente pulsanti Turno/Evento/Modifica nel riquadro', await p.evaluate(() => el('dataGiornoSelezionatoV2').textContent === 'Venerdì 9 ottobre' && !el('oggiGiornoSelezionatoV2').hidden && !document.querySelector('.azioni-giorno-v3') && !el('btnNuovoEventoGiornoV2').offsetParent));
  await p.click('#btnModificaGiornoSelezionatoV2');
  ok('tocco sulla riga del turno: si apre "Modifica il giorno"', await p.evaluate(() => !el('pannelloTurno').hidden));
  await p.click('#btnChiudiTurno');
  await p.click('#btnFabGiorno');
  ok('＋ apre Evento, Turno o assenza, Straordinario, Modifica giorno', await p.evaluate(() => !el('menuFabGiorno').hidden && ['Evento','Turno o assenza','Straordinario','Modifica giorno'].every(x => el('menuFabGiorno').innerText.includes(x))));
  await p.click('#btnModificaGiornoFab');
  ok('＋ → Modifica giorno: si apre tutto il giorno', await p.evaluate(() => !el('pannelloTurno').hidden && el('menuFabGiorno').hidden));
  await p.click('#btnChiudiTurno');
  await p.click('#btnFabGiorno'); await p.click('#btnStraordinarioGiornoFab');
  ok('＋ → Straordinario: si apre la scheda piccola dello straordinario (non tutto il giorno)', await p.evaluate(() => !el('overlayStraordinarioRapido').hidden && el('pannelloTurno').hidden));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.12: pennello, scorrimento, Oggi, Annulla');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'moderno' });
  ok('pulsante Oggi con il numero del giorno (9)', await p.evaluate(() => el('numeroOggiCalendario').textContent === '9'));
  await p.click('#btnMeseSucc');
  await p.click('#btnVaiOggi');
  ok('Oggi: torna a ottobre con il 9 selezionato', await p.evaluate(() => meseCorrente === 9 && giornoSelezionato === '2026-10-09'));
  await p.evaluate(() => { const z = document.querySelector('.scheda-calendario-v2'); const t = (x) => new Touch({ identifier: 1, target: z, clientX: x, clientY: 300 });
    z.dispatchEvent(new TouchEvent('touchstart', { touches: [t(300)], changedTouches: [t(300)] })); z.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [t(120)] })); });
  ok('scorrendo col dito verso sinistra: mese dopo (novembre)', await p.evaluate(() => meseCorrente === 10));
  await p.click('#btnVaiOggi');
  await p.click('#tabTurni'); await p.click('#btnRiempiGiorniTurni');
  ok('Turni → Riempi più giorni: si torna al calendario con la barra dei turni e "Fine", ＋ nascosto', await p.evaluate(() => !el('barraPennello').hidden && document.querySelectorAll('[data-pennello]').length >= 6 && getComputedStyle(el('btnFabGiorno')).display === 'none'));
  await p.click('[data-pennello="notte"]');
  await p.click('.giorno-cella[data-data="2026-10-20"]');
  await p.click('.giorno-cella[data-data="2026-10-21"]');
  await p.click('[data-pennello="__gomma"]');
  await p.click('.giorno-cella[data-data="2026-10-22"]');
  const pen = await p.evaluate(() => ({ a: AppState.turni['2026-10-20']?.modelloId, b: AppState.turni['2026-10-21']?.modelloId, c: AppState.turni['2026-10-22'] || null, conta: el('contaPennello').textContent }));
  ok('pennello: 20 e 21 diventano Notte, il 22 si cancella, "3 giorni cambiati"', pen.a === 'notte' && pen.b === 'notte' && pen.c === null && /3 giorni cambiati/.test(pen.conta), JSON.stringify(pen));
  await p.click('#btnFinePennello');
  ok('Fine: messaggio con "Annulla"', await p.evaluate(() => /3 giorni cambiati/.test(document.querySelector('.toast-v20:last-child')?.textContent || '') && !!document.querySelector('.toast-v20:last-child .toast-azione')));
  await p.click('.toast-v20:last-child .toast-azione');
  ok('Annulla: i tre giorni tornano com\'erano', await p.evaluate(() => AppState.turni['2026-10-20'].modelloId !== 'notte' && !!AppState.turni['2026-10-22'] && el('barraPennello').hidden));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.12: festa nel giorno, Cancella in Turni, Condividi il mese');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  const f = await p.evaluate(() => ({ dic8: nomeFestivita('2026-12-08'), pasquetta: nomeFestivita('2026-04-06'), nov1: nomeFestivita('2026-11-01'), feriale: nomeFestivita('2026-10-13') }));
  ok('nomi delle feste: Immacolata, Lunedì dell\'Angelo (6/4/2026), Ognissanti; niente nei giorni feriali', f.dic8 === 'Immacolata Concezione' && f.pasquetta === "Lunedì dell'Angelo" && f.nov1 === 'Ognissanti' && f.feriale === '', JSON.stringify(f));
  await p.evaluate(() => { meseCorrente = 10; renderCalendario(); selezionaGiorno('2026-11-01'); });
  ok('giorno festivo: "· Ognissanti" accanto alla data', await p.evaluate(() => !el('festaGiornoSelezionatoV2').hidden && /Ognissanti/.test(el('festaGiornoSelezionatoV2').textContent)));
  ok('sotto il calendario non ci sono più "Cancella i turni" e "Prossimi 7 giorni"', await p.evaluate(() => !el('btnCancellaTurniMese').offsetParent && !el('prossimiEventiV2').offsetParent));
  await p.click('#tabTurni');
  ok('Turni → "Cancella i turni di un mese" con il mese aperto (Novembre 2026)', await p.evaluate(() => !!el('btnCancellaTurniTurni').offsetParent && /Novembre 2026/.test(el('meseCancellaTurni').textContent)));
  const img = await p.evaluate(() => { const cv = disegnaImmagineMese(); return { w: cv.width, h: cv.height, png: cv.toDataURL('image/png').length > 10000 }; });
  ok('Condividi il mese: immagine del mese 1080 px con i turni', img.w === 1080 && img.h > 1000 && img.png, JSON.stringify(img));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.13: guida alle novità');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.waitForTimeout(900);
  await p.evaluate(() => { localStorage.removeItem('simCedolino_novitaViste_v1'); avviaNovitaSeServe(); });
  await p.waitForTimeout(200);
  const passi = [];
  for(let i = 0; i < 1; i++){ passi.push(await p.evaluate(() => el('guidaNovitaTitolo').textContent + ' (' + el('guidaNovitaPasso').textContent + ')')); await p.click('#btnNovitaAvanti'); await p.waitForTimeout(150); }
  ok('chi usava già l\'app vede 1 fumetto: Classico rinnovato', passi.join(' | ') === 'Classico rinnovato (1 di 1)', passi.join(' | '));
  ok('"Ho capito": la guida si chiude e non torna', await p.evaluate(() => el('guidaNovita').hidden && localStorage.getItem('simCedolino_novitaViste_v1') === '3.8.33'));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.13: detta a voce');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.waitForTimeout(900);
  const capisci = (frase, giorno) => p.evaluate(([f, g]) => {
    const c = capisciFraseVoce(f, { oggi: '2026-10-09', giorno: g || '2026-10-09' });
    const { righe, avvisi } = righeDaAzioniVoce(c);
    return { righe: righe.map(r => r.tipo === 'turno' ? `${r.iso} ${r.nuovo.riposo ? 'riposo' : r.nuovo.modelloId || (r.nuovo.oraInizio + '-' + r.nuovo.oraFine)}`
      : r.tipo === 'assenza' ? `${r.giorni[0]}..${r.giorni[r.giorni.length - 1]} ${r.nome} ${r.giorni.length}`
      : r.tipo === 'straordinario' ? `${r.iso} str ${r.da}-${r.al}${r.prima ? ' prima' : ''}`
      : r.tipo === 'evento' ? `${r.iso} ev ${r.ora || 'tutto'} ${r.titolo}${r.promemoria !== null && r.promemoria !== undefined ? ' pr' + r.promemoria : ''}`
      : r.tipo === 'nota' ? `${r.iso} nota ${r.testo}`
      : r.tipo === 'cancella' ? `${r.iso} cancella`
      : r.tipo === 'togliStr' ? `${r.iso} togli str ${r.quale}`
      : r.tipo === 'togliInd' ? `${r.iso} togli ${r.chiave}`
      : r.tipo === 'togliNota' ? `${r.iso} togli nota`
      : r.tipo === 'togliEvento' ? `${r.iso} togli ev ${r.titolo}`
      : r.tipo === 'togliAssenza' ? `${r.giorni[0]}..${r.giorni[r.giorni.length - 1]} togli ${r.nome} ${r.giorni.length}`
      : `${r.iso} ind ${r.chiave}`), avvisi };
  }, [frase, giorno]);
  let r = await capisci('domani notte e domenica riposo');
  ok('"domani notte e domenica riposo"', r.righe.join(' | ') === '2026-10-10 notte | 2026-10-11 riposo', JSON.stringify(r));
  r = await capisci('Lunedì riposo, martedì mattina');
  ok('"lunedì riposo, martedì mattina" (i prossimi)', r.righe.join(' | ') === '2026-10-12 riposo | 2026-10-13 mattina', JSON.stringify(r));
  r = await capisci('ferie dal 12 al 18 ottobre');
  ok('"ferie dal 12 al 18 ottobre": congedo per 6 giorni, il riposo del 15 resta riposo', r.righe.join(' | ') === '2026-10-12..2026-10-18 Congedo ordinario 6', JSON.stringify(r));
  r = await capisci('ferie dal 3 al 10 dicembre');
  ok('"ferie dal 3 al 10 dicembre"', r.righe.join(' | ') === '2026-12-03..2026-12-10 Congedo ordinario 8', JSON.stringify(r));
  r = await capisci('oggi straordinario due ore dopo');
  ok('"oggi straordinario due ore dopo" (Notte 01-07 → 07-09)', r.righe.join(' | ') === '2026-10-09 str 07:00-09:00', JSON.stringify(r));
  r = await capisci('straordinario un\'ora e mezza prima', '2026-10-13');
  ok('"straordinario un\'ora e mezza prima" sul giorno aperto', r.righe.join(' | ') === '2026-10-13 str 05:30-07:00 prima', JSON.stringify(r));
  r = await capisci('giovedì alle 10 dentista');
  ok('"giovedì alle 10 dentista": evento', r.righe.join(' | ') === '2026-10-15 ev 10:00 Dentista', JSON.stringify(r));
  r = await capisci('giovedì 22 alle 10 e mezza dentista');
  ok('"giovedì 22 alle 10 e mezza dentista": conta il 22', r.righe.join(' | ') === '2026-10-22 ev 10:30 Dentista', JSON.stringify(r));
  r = await capisci('Aggiungi dentista alle ore 15.00');
  ok('"Aggiungi dentista alle ore 15.00": evento alle 15, senza "Aggiungi" nel titolo', r.righe.join(' | ') === '2026-10-09 ev 15:00 Dentista', JSON.stringify(r));
  r = await capisci('lunedì ore 9 e 30 visita medica con promemoria');
  ok('"lunedì ore 9 e 30 visita medica con promemoria": 30 minuti prima', r.righe.join(' | ') === '2026-10-12 ev 09:30 Visita medica pr30', JSON.stringify(r));
  r = await capisci('domani alle 18 palestra avvisami un\'ora prima');
  ok('"domani alle 18 palestra avvisami un\'ora prima": un\'ora prima', r.righe.join(' | ') === '2026-10-10 ev 18:00 Palestra pr60', JSON.stringify(r));
  r = await capisci('sabato compleanno di Marco');
  ok('"sabato compleanno di Marco": evento di tutto il giorno', r.righe.join(' | ') === '2026-10-10 ev tutto Compleanno di Marco', JSON.stringify(r));
  r = await capisci('il 20 dalle 8 alle 14');
  ok('"il 20 dalle 8 alle 14": turno con orario', r.righe.join(' | ') === '2026-10-20 08:00-14:00', JSON.stringify(r));
  r = await capisci('domani e dopodomani sera con reperibilità');
  ok('"domani e dopodomani sera con reperibilità"', r.righe.join(' | ') === '2026-10-10 sera | 2026-10-11 sera | 2026-10-10 ind reperibilita | 2026-10-11 ind reperibilita', JSON.stringify(r));
  r = await capisci('venerdì prossimo riposo compensativo');
  ok('"venerdì prossimo riposo compensativo": assenza, non il turno Riposo', r.righe.join(' | ') === '2026-10-16..2026-10-16 Riposo compensativo 1', JSON.stringify(r));
  r = await capisci('servizio svolto arrivi nord');
  ok('"servizio svolto arrivi nord" sul giorno aperto', r.righe.join(' | ') === '2026-10-09 nota Arrivi nord', JSON.stringify(r));
  r = await capisci('domani sera, servizio svolto pattuglia e scorta Termini');
  ok('"domani sera, servizio svolto pattuglia e scorta Termini": la nota resta intera', r.righe.join(' | ') === '2026-10-10 sera | 2026-10-10 nota Pattuglia e scorta Termini', JSON.stringify(r));
  r = await capisci('servizio svolto stadio Olimpico domenica');
  ok('"servizio svolto stadio Olimpico domenica": il giorno detto alla fine', r.righe.join(' | ') === '2026-10-11 nota Stadio Olimpico', JSON.stringify(r));
  // v3.8.15: togliere a voce
  await p.evaluate(() => { const T = AppState.turni; Object.assign(T['2026-10-10'], { straordinarioDopoInizio: '19:00', straordinarioDopoFine: '21:00', straordinarioPrimaInizio: '12:00', straordinarioPrimaFine: '13:00', reperibilita: true, servizioSvolto: 'OP Stadio' }); AppState.eventiGiorno['2026-10-15'] = [{ id: 'ev_t1', titolo: 'Dentista', oraInizio: '10:00' }, { id: 'ev_t2', titolo: 'Palestra', oraInizio: '18:00' }]; });
  r = await capisci('togli lo straordinario e la reperibilità di domani');
  ok('"togli lo straordinario e la reperibilità di domani"', r.righe.join(' | ') === '2026-10-10 togli str prima | 2026-10-10 togli str dopo | 2026-10-10 togli reperibilita', JSON.stringify(r));
  r = await capisci('domani togli lo straordinario dopo');
  ok('"domani togli lo straordinario dopo": solo quello dopo', r.righe.join(' | ') === '2026-10-10 togli str dopo', JSON.stringify(r));
  r = await capisci('cancella il servizio svolto di domani');
  ok('"cancella il servizio svolto di domani"', r.righe.join(' | ') === '2026-10-10 togli nota', JSON.stringify(r));
  r = await capisci('domani cancella il servizio svolto e metti servizio svolto Pattuglia');
  ok('"cancella il servizio svolto e metti servizio svolto Pattuglia" (il 10 è riposo: lo dice)', r.righe.join(' | ') === '2026-10-10 togli nota' && r.avvisi.length === 1 && /servizio svolto del sab 10/.test(r.avvisi[0]), JSON.stringify(r));
  r = await capisci('cancella il servizio svolto e metti servizio svolto Pattuglia', '2026-10-13');
  ok('…e su un giorno di turno: toglie e mette "Pattuglia"', r.righe.join(' | ') === '2026-10-13 nota Pattuglia' && r.avvisi.length === 1, JSON.stringify(r));
  r = await capisci('cancella il servizio svolto, martedì elimina il turno', '2026-10-13');
  ok('frasi separate da virgola: ognuna col suo giorno', r.righe.join(' | ') === '2026-10-13 cancella' && r.avvisi.length === 1 && /mar 13 ott non c'è il servizio svolto da rimuovere/.test(r.avvisi[0]), JSON.stringify(r));
  r = await capisci('giovedì togli il dentista');
  ok('"giovedì togli il dentista": solo quell\'evento', r.righe.join(' | ') === '2026-10-15 togli ev Dentista', JSON.stringify(r));
  r = await capisci('cancella il turno di domani');
  ok('"cancella il turno di domani"', r.righe.join(' | ') === '2026-10-10 cancella', JSON.stringify(r));
  r = await capisci('oggi niente buono pasto');
  ok('"oggi niente buono pasto": c\'era? se no lo dice', r.righe.length === 0 && r.avvisi.length === 1, JSON.stringify(r));
  r = await capisci('togli la reperibilità di domani e metti servizio esterno');
  ok('"togli … e metti …": la seconda parte aggiunge (sullo stesso giorno)', r.righe.join(' | ') === '2026-10-10 togli reperibilita' && r.avvisi.length === 1 && /sab 10/.test(r.avvisi[0]), JSON.stringify(r));
  await p.evaluate(() => { giornoSelezionato = '2026-10-09'; mostraRisultatoVoce('togli lo straordinario e la reperibilità di domani, giovedì togli il dentista'); });
  await p.click('#schedaVoce [data-voce="salva"]');
  ok('Salva: straordinario, reperibilità ed evento tolti', await p.evaluate(() => { const t = AppState.turni['2026-10-10']; return !t.straordinarioDopoInizio && !t.straordinarioPrimaInizio && !t.reperibilita && !(AppState.eventiGiorno['2026-10-15'] || []).some(e => e.id === 'ev_t1') && (AppState.eventiGiorno['2026-10-15'] || []).some(e => e.id === 'ev_t2'); }));
  await p.click('.toast-azione'); await p.waitForTimeout(200);
  ok('Annulla: tutto torna com\'era', await p.evaluate(() => { const t = AppState.turni['2026-10-10']; return t.straordinarioDopoInizio === '19:00' && t.reperibilita && (AppState.eventiGiorno['2026-10-15'] || []).some(e => e.id === 'ev_t1'); }));
  await p.evaluate(() => { delete AppState.eventiGiorno['2026-10-15']; salvaEventiGiornoStorage(); });
  r = await capisci('venerdì mattina e poi quello lungo');
  ok('una parte non capita: si dice quale', r.righe.join(' | ') === '2026-10-09 mattina' && r.avvisi.some(a => a.includes('quello lungo')), JSON.stringify(r));
  // La scheda: niente si salva finché non si tocca Salva; poi Annulla rimette tutto com'era.
  const prima = await p.evaluate(() => JSON.stringify(AppState.turni['2026-10-10']));
  await p.evaluate(() => mostraRisultatoVoce('domani notte e giovedì alle 10 dentista'));
  ok('scheda "Ho capito così" con 2 righe, nulla ancora salvato', await p.evaluate(() => el('schedaVoce') && !el('schedaVoce').hidden && document.querySelectorAll('.voce-riga').length === 2) && prima === await p.evaluate(() => JSON.stringify(AppState.turni['2026-10-10'])));
  await p.click('#schedaVoce [data-voce="salva"]');
  await p.waitForTimeout(200);
  ok('Salva: turno ed evento salvati', await p.evaluate(() => AppState.turni['2026-10-10'].modelloId === 'notte' && (AppState.eventiGiorno['2026-10-15'] || []).some(e => e.titolo === 'Dentista' && e.oraInizio === '10:00')));
  await p.click('.toast-azione');
  await p.waitForTimeout(200);
  ok('Annulla: turno ed evento tornano com\'erano', await p.evaluate(p0 => JSON.stringify(AppState.turni['2026-10-10']) === p0 && !(AppState.eventiGiorno['2026-10-15'] || []).some(e => e.titolo === 'Dentista'), prima));
  await p.evaluate(() => { giornoSelezionato = '2026-10-09'; mostraRisultatoVoce('servizio svolto arrivi nord'); });
  await p.click('#schedaVoce [data-voce="salva"]');
  ok('Salva: il servizio svolto va nel giorno', await p.evaluate(() => AppState.turni['2026-10-09'].servizioSvolto === 'Arrivi nord'));
  ok('nel menu ＋ c\'è "Detta a voce"', await p.evaluate(() => !el('btnDettaVoceFab').hidden));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.16: barra del pennello');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.waitForTimeout(900);
  await p.evaluate(() => { mostraScheda('turni'); });
  await p.click('#btnRiempiGiorniTurni');
  const r = await p.evaluate(() => {
    const chip = [...document.querySelectorAll('#chipPennello .pennello-chip')];
    const barra = el('barraPennello').getBoundingClientRect();
    const tuttiVisibili = chip.every(c => { const b = c.getBoundingClientRect(); return b.left >= barra.left && b.right <= barra.right; });
    const mese = meseCorrente;
    const tocco = (tipo, x, bersaglio) => { const t = new Touch({ identifier: 1, target: bersaglio, clientX: x, clientY: 600 }); bersaglio.dispatchEvent(new TouchEvent(tipo, { bubbles: true, touches: tipo === 'touchend' ? [] : [t], changedTouches: [t] })); };
    const c0 = chip[chip.length - 1];
    tocco('touchstart', 300, c0); tocco('touchend', 60, c0);
    return { primo: chip[0].dataset.pennello, tuttiVisibili, meseUguale: meseCorrente === mese };
  });
  ok('"Cancella" per primo e tutti i turni in vista, senza scorrere', r.primo === '__gomma' && r.tuttiVisibili, JSON.stringify(r));
  ok('scorrere il dito sulla barra non cambia il mese', r.meseUguale, JSON.stringify(r));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.16: Agenda come una vera agenda');
{
  const eventi = { '2026-10-12': [{ id: 'ev_a1', titolo: 'Dentista', oraInizio: '10:00', oraFine: '11:00', luogo: 'Via Roma 3', promemoria: [{ min: 30 }], ricordami: true }], '2026-10-03': [{ id: 'ev_a2', titolo: 'Corso tiro', oraInizio: '09:00' }] };
  const t = turniDiProva(); t['2026-10-05'].servizioSvolto = 'OP Stadio Olimpico';
  const { p, ctx, errori } = await apri({ turni: t, eventi });
  await p.waitForTimeout(900);
  await p.evaluate(() => impostaVistaCalendario('agenda'));
  await p.waitForTimeout(200);
  const a = await p.evaluate(() => ({ filtri: [...document.querySelectorAll('[data-filtro-agenda]')].map(b => b.textContent).join('|'), piu: document.querySelectorAll('.agenda-piu').length, numeri: document.querySelectorAll('button.agenda-data[data-agenda-nuovo]').length, dett: document.querySelector('[data-evento-id="ev_a1"]')?.textContent || '' }));
  ok('filtri Tutto · Eventi · Turni; niente ＋ su ogni giorno, si tocca il numero del giorno', a.filtri === 'Tutto|Eventi|Turni' && a.piu === 0 && a.numeri >= 14, JSON.stringify(a));
  ok('evento con ora di fine e luogo', /10:00–11:00/.test(a.dett) && /Via Roma 3/.test(a.dett), a.dett);
  await p.click('[data-filtro-agenda="eventi"]');
  ok('"Eventi": solo i giorni con eventi, senza turni', await p.evaluate(() => document.querySelectorAll('.agenda-giorno').length >= 1 && !document.querySelector('#agendaElenco .agenda-corpo') && [...document.querySelectorAll('.agenda-giorno')].every(g => g.querySelector('.agenda-evento'))));
  await p.click('[data-filtro-agenda="tutto"]');
  await p.click('#btnAgendaPrecedenti');
  ok('"Mostra i giorni prima": si vede anche il 3 ottobre (passato)', await p.evaluate(() => !!document.querySelector('.agenda-giorno.passato[data-agenda-giorno="2026-10-03"]')));
  await p.click('[data-agenda-cerca]');
  await p.fill('#campoCercaAgenda', 'stadio');
  ok('Cerca "stadio": trova il servizio svolto del 5 ottobre', await p.evaluate(() => /OP Stadio Olimpico/.test(el('agendaElenco').textContent) && /Passati/.test(el('agendaElenco').textContent)));
  await p.fill('#campoCercaAgenda', 'dentista');
  ok('Cerca "dentista": trova l\'evento', await p.evaluate(() => !!document.querySelector('#agendaElenco [data-evento-id="ev_a1"]')));
  await p.click('[data-agenda-cerca]');
  await p.click('button.agenda-data[data-agenda-nuovo="2026-10-14"]');
  ok('＋ sul 14: si apre "Nuovo evento" su quel giorno', await p.evaluate(() => !el('overlayEvento').hidden && giornoSelezionato === '2026-10-14'));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.9: Utilità (scadenze, note, cambi, veicolo)');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.waitForTimeout(900);
  await p.evaluate(() => mostraScheda('altro'));
  ok('in Altro c\'è «Utilità» con 4 voci', await p.evaluate(() => ['utilScadenze', 'utilNote', 'utilScambi', 'utilVeicolo'].every(id => el(id) && el(id).offsetParent)));
  // Scadenze
  await p.click('#utilScadenze');
  await p.click('[data-ut="nuova-scadenza"]');
  await p.click('[data-ut="tipo-scadenza"][data-id="tiro"]');
  await p.fill('#editorUt [data-campo="data"]', '2026-10-20');
  await p.click('[data-ut="salva-scadenza"]');
  ok('nuova scadenza «Tiro annuale» tra 11 giorni, che si ripete ogni anno', await p.evaluate(() => U.scadenze.length === 1 && U.scadenze[0].nome === 'Tiro annuale' && U.scadenze[0].ripeti === '1' && /tra 11 giorni/.test(el('paginaUt').textContent)));
  await p.click('#paginaUt [data-ut="chiudi"]');
  await p.evaluate(() => { mostraScheda('calendario'); renderCalendario(); });
  ok('striscia in cima al calendario: «Tiro annuale tra 11 giorni»', await p.evaluate(() => /Tiro annuale tra 11 giorni/.test(el('bannerScadenze')?.textContent || '')));
  // Note
  await p.evaluate(() => apriUtilita('note'));
  await p.click('[data-ut="nuova-nota"]');
  await p.fill('#editorUt [data-campo="titolo"]', 'Consegne');
  await p.fill('#editorUt [data-campo="testo"]', 'Chiavi al capo turno');
  await p.fill('#editorUt [data-campo="giorno"]', '2026-10-13');
  await p.click('[data-ut="salva-nota"]');
  await p.fill('#utCercaNote', 'chiavi');
  ok('nota salvata, legata al 13 ottobre, e la ricerca la trova', await p.evaluate(() => U.note.length === 1 && U.note[0].giorno === '2026-10-13' && /Consegne/.test(el('paginaUt').textContent)));
  await p.click('#paginaUt [data-ut="chiudi"]');
  // Nel giorno: scambio e uscita del veicolo
  await p.evaluate(() => apriModaleTurno('2026-10-13'));
  ok('in Modifica il giorno: Veicolo, Scambio con un collega e la nota del giorno', await p.evaluate(() => /Registra l'uscita del veicolo/.test(el('utilitaGiorno').textContent) && /Segna uno scambio/.test(el('utilitaGiorno').textContent) && /Consegne/.test(el('utilitaGiorno').textContent)));
  await p.click('[data-ut-giorno="nuovo-scambio"]');
  await p.fill('#editorUt [data-campo="collega"]', 'Rossi');
  await p.click('[data-ut="salva-scambio"]');
  ok('scambio: «Devi un turno a Rossi», segno ⇄ sul 13', await p.evaluate(() => U.scambi.length === 1 && U.scambi[0].verso === 'devo' && saldoScambi().devo === 1 && !!document.querySelector('.giorno-cella[data-data="2026-10-13"] .ut-segno-scambio')));
  await p.click('[data-ut-giorno="nuova-uscita"]');
  await p.fill('#editorUt [data-campo-mezzo="sigla"]', 'Volante 12');
  await p.fill('#editorUt [data-campo-mezzo="targa"]', 'polizia m1234');
  await p.fill('#editorUt [data-campo="kmInizio"]', '128456');
  await p.fill('#editorUt [data-campo="kmFine"]', '128598');
  ok('km percorsi calcolati subito: 142 km', await p.evaluate(() => el('utKmPercorsi').textContent === '142 km'));
  await p.click('#editorUt [data-ut="carburante"][data-campo-carb="carbInizio"][data-id="3"]');
  await p.click('#editorUt [data-ut="carburante"][data-campo-carb="carbFine"][data-id="2"]');
  await p.click('[data-ut="salva-uscita"]');
  ok('uscita salvata con il mezzo nuovo (targa in maiuscolo) e carburante ¾ → ½', await p.evaluate(() => U.mezzi[0].targa === 'POLIZIA M1234' && U.uscite[0].kmFine === '128598' && U.uscite[0].carbInizio === 3 && /142 km · carburante ¾ → ½/.test(el('utilitaGiorno').textContent)));
  await p.evaluate(() => { document.querySelectorAll('.overlay').forEach(o => o.hidden = true); el('pannelloTurno').hidden = true; apriUtilita('veicolo'); utStato.meseVeicolo = '2026-10'; renderPaginaUt(); });
  ok('Gestione veicolo: mese con 142 km e 1 uscita', await p.evaluate(() => /142\s*km/.test(el('paginaUt').querySelector('.ut-mese').textContent) && /1\s*uscita/.test(el('paginaUt').querySelector('.ut-mese').textContent)));
  await p.click('[data-ut="nuova-uscita"]');
  ok('nuova uscita: km di partenza = ultimi km del mezzo', await p.evaluate(() => el('editorUt').querySelector('[data-campo="kmInizio"]').value === '128598'));
  await p.click('#editorUt [data-ut="chiudi"]');
  // v3.8.18: le Utilità si vedono nel riquadro del giorno, in Settimana, in Agenda e nella ricerca
  await p.evaluate(() => { chiudiPaginaUt(2); chiudiPaginaUt(1); document.querySelectorAll('.overlay').forEach(o => o.hidden = true); el('pannelloTurno').hidden = true; mostraScheda('calendario'); selezionaGiorno('2026-10-13'); });
  ok('riquadro del giorno: «Volante 12 · 142 km», la nota e lo scambio', await p.evaluate(() => { const t = el('utilitaRiquadroGiorno').textContent; return /Volante 12 · 142 km/.test(t) && /Consegne/.test(t) && /Rossi ti ha sostituito/.test(t); }));
  await p.evaluate(() => { impostaVistaCalendario('diario'); selezionaGiorno('2026-10-13'); applicaVistaCalendario(); });
  ok('Diario: la riga del veicolo sotto il 13', await p.evaluate(() => /Volante 12 · 142 km/.test(document.querySelector('[data-diario-giorno="2026-10-13"]').textContent)));
  await p.evaluate(() => impostaVistaCalendario('agenda'));
  await p.click('[data-agenda-cerca]'); await p.fill('#campoCercaAgenda', 'volante');
  ok('Cerca «volante» in Agenda: trova l\'uscita', await p.evaluate(() => !!document.querySelector('#agendaElenco [data-ut-apri="uscita"]')));
  await p.click('#agendaElenco [data-ut-apri="uscita"]');
  ok('toccandola si apre la scheda dell\'uscita', await p.evaluate(() => !el('editorUt').hidden && /Uscita del veicolo/.test(el('editorUt').textContent)));
  await p.evaluate(() => { chiudiPaginaUt(2); el('campoCercaAgenda').value = ''; cercaAgenda = ''; impostaVistaCalendario('mese'); });
  // v3.8.18: «Elimina» in tutte e quattro: la conferma deve stare sopra la pagina e funzionare
  const elimina = async (pagina, apri, bottone) => {
    await p.evaluate(pg => { chiudiPaginaUt(2); apriUtilita(pg); if(pg === 'veicolo'){ utStato.meseVeicolo = '2026-10'; renderPaginaUt(); } }, pagina);
    await p.click(apri); await p.click(bottone);
    const sopra = await p.evaluate(() => { const r = el('btnConfermaAvviso').getBoundingClientRect(); const x = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!(x && x.closest('#overlayAvviso')); });
    await p.click('#btnConfermaAvviso');
    return sopra;
  };
  const conferme = [];
  conferme.push(await elimina('note', '[data-ut="apri-nota"]', '[data-ut="elimina-nota"]'));
  conferme.push(await elimina('scambi', '[data-ut="apri-scambio"]', '[data-ut="elimina-scambio"]'));
  conferme.push(await elimina('veicolo', '[data-ut="apri-uscita"]', '[data-ut="elimina-uscita"]'));
  conferme.push(await elimina('veicolo', '[data-ut="apri-mezzo"]', '[data-ut="elimina-mezzo"]'));
  const dopo = await p.evaluate(() => ({ note: U.note.length, scambi: U.scambi.length, uscite: U.uscite.length, mezzi: U.mezzi.length }));
  ok('«Elimina» in Note, Cambi e Veicolo: la conferma è sopra la pagina e cancella', conferme.every(Boolean) && !dopo.note && !dopo.scambi && !dopo.uscite && !dopo.mezzi, JSON.stringify({ conferme, dopo }));
  await p.evaluate(() => { U.note.push({ id: 'n_b', titolo: 'B', testo: '', giorno: '', fissata: false, modificata: Date.now() }); U.uscite.push({ id: 'u_b', giorno: '2026-10-13', mezzoId: '', kmInizio: '1', kmFine: '2' }); U.mezzi.push({ id: 'm_b', sigla: 'V', targa: '' }); });
  ok('il backup contiene le Utilità', await p.evaluate(() => { const d = costruisciDatiBackup(); return d.utilita && d.utilita.scadenze.length === 1 && d.utilita.uscite.length === 1 && d.utilita.note.length === 1; }));
  conferme.length = 0;
  conferme.push(await elimina('scadenze', '[data-ut="apri-scadenza"]', '[data-ut="elimina-scadenza"]'));
  ok('«Elimina» anche in Scadenze', conferme[0] && await p.evaluate(() => U.scadenze.length === 0));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.19: Link utili, tasto indietro, note che si salvano da sole');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.waitForTimeout(900);
  await p.evaluate(() => { mostraScheda('altro'); });
  await p.click('#utilLink');
  const l = await p.evaluate(() => ({ link: document.querySelectorAll('#paginaUt a.ut-link[target="_blank"]').length, fonti: [...document.querySelectorAll('#paginaUt .ut-fonte')].every(x => /^Fonte: /.test(x.textContent)), irpef: !!document.querySelector('#paginaUt a[href^="https://www.finanze.gov.it"]'), siulp: !!document.querySelector('#paginaUt a[href^="https://siulp.it"]'), sap: !!document.querySelector('#paginaUt a[href^="https://sap-nazionale.org"]') }));
  ok('Link utili: solo i tre siti essenziali, ognuna con «Fonte: …»', l.link === 3 && l.fonti && l.irpef && l.siulp && l.sap, JSON.stringify(l));
  await p.click('[data-ut="stella-norma"][data-id="cds"]');
  ok('stella sul Codice della strada: va in cima ed è salvata', await p.evaluate(() => document.querySelector('#utListaNorme .ut-norma b').textContent === 'Codice della strada' && U.preferitiNorme.includes('cds')));
  ok('Normativa: niente più «Cerca una norma» e «Apri una legge»', await p.evaluate(() => !document.getElementById('utCercaNorme') && !document.getElementById('utAttoNum') && document.querySelectorAll('#utListaNorme .ut-norma').length === 8 && !!document.getElementById('utCercaLeggi')));
  ok('nessun link con «utm_source»', await p.evaluate(() => !document.querySelector('#paginaUt a[href*="utm_"]')));
  await p.click('[data-ut="nuovo-link"]');
  await p.fill('#editorUt [data-campo="titolo"]', 'Sindacato'); await p.fill('#editorUt [data-campo="url"]', 'www.siulp.it');
  await p.click('[data-ut="salva-link"]');
  ok('un link mio: «www.siulp.it» diventa https://www.siulp.it/', await p.evaluate(() => U.link.length === 1 && U.link[0].url === 'https://www.siulp.it/'));
  ok('il campo targa o telaio non c\'è più e restano i tre siti essenziali', await p.evaluate(() => !document.getElementById('utTargaCopia') && !!document.querySelector('#paginaUt a[href^="https://www.finanze.gov.it"]') && !!document.querySelector('#paginaUt a[href^="https://siulp.it/category"]') && !!document.querySelector('#paginaUt a[href^="https://sap-nazionale.org"]')));
  // Cerca nelle leggi: API open data di Normattiva (qui finta)
  const richieste = [];
  const attoFinto = i => ({ descrizioneAtto: 'LEGGE 2 dicembre 2025, n. ' + i, titoloAtto: '[Titolo di prova ' + i + '. (25G0018' + (i % 10) + ')  ]', dataGU: '2025-12-02', codiceRedazionale: '25G0018' + (i % 10) });
  await p.route('https://api.normattiva.it/**', r => { const b = JSON.parse(r.request().postData()); richieste.push(b);
    if(b.testoRicerca === 'guasto') return r.fulfill({ status: 500, body: '' });
    const pag = b.paginazione.paginaCorrente; r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ facetMap: { codice_tipo_provvedimento: [{ codice: 'PLE', valore: 9, descrizione: 'LEGGE' }, { codice: 'PLL', valore: 3, descrizione: 'DECRETO LEGISLATIVO' }] }, numeroAttiTrovati: 12, listaAtti: Array.from({ length: pag === 1 ? 10 : 2 }, (_, k) => attoFinto((pag - 1) * 10 + k + 1)) }) }); });
  await p.fill('#utCercaLeggi', 'perquisizione'); await p.press('#utCercaLeggi', 'Enter');
  await p.waitForFunction(() => document.querySelectorAll('#utRisultatiLeggi .ut-link').length === 10);
  const rl = await p.evaluate(() => { const a = document.querySelector('#utRisultatiLeggi .ut-link'); return { tit: a.querySelector('b').textContent, sotto: a.querySelector('small').textContent, href: a.href, blank: a.target, conta: document.querySelector('.ut-leggi-testa').textContent }; });
  ok('Cerca nelle leggi: manda la parola a Normattiva, 10 per pagina dai più recenti', richieste.length === 1 && richieste[0].testoRicerca === 'perquisizione' && richieste[0].orderType === 'recente' && richieste[0].paginazione.numeroElementiPerPagina === 10, JSON.stringify(richieste));
  ok('risultato: «Legge 2 dicembre 2025, n. 1», titolo pulito, link al testo su Normattiva', rl.tit === 'Legge 2 dicembre 2025, n. 1' && rl.sotto === 'Titolo di prova 1.' && rl.href === 'https://www.normattiva.it/atto/caricaDettaglioAtto?atto.dataPubblicazioneGazzetta=2025-12-02&atto.codiceRedazionale=25G00181' && rl.blank === '_blank' && /12 atti trovati/.test(rl.conta), JSON.stringify(rl));
  await p.click('[data-ut="leggi-altri"]');
  await p.waitForFunction(() => document.querySelectorAll('#utRisultatiLeggi .ut-link').length === 12);
  ok('«Mostra altri»: chiede la pagina 2 e poi il tasto sparisce', richieste[1].paginazione.paginaCorrente === 2 && await p.evaluate(() => !document.querySelector('[data-ut="leggi-altri"]')));
  await p.click('[data-ut="leggi-tipo"][data-v="PLL"]'); await p.waitForFunction(() => statoLeggi().stato === 'ok');
  await p.click('[data-ut="leggi-ordine"][data-v="vecchio"]'); await p.waitForFunction(() => statoLeggi().stato === 'ok');
  ok('filtro «D.Lgs.» e ordine «Più vecchie»: li manda a Normattiva e i bottoni restano tutti', richieste[3].filtriMap.codice_tipo_provvedimento === 'PLL' && richieste[3].orderType === 'vecchio' && await p.evaluate(() => document.querySelectorAll('[data-ut="leggi-tipo"]').length === 3 && document.querySelector('[data-ut="leggi-tipo"][data-v="PLL"]').classList.contains('attivo')), JSON.stringify(richieste[3]));
  await p.click('.ut-leggi-testa [data-ut="leggi-chiudi"]');
  ok('«✕ Chiudi»: la lista sparisce e la casella si svuota', await p.evaluate(() => !document.querySelector('#utRisultatiLeggi .ut-link') && el('utCercaLeggi').value === ''));
  await p.fill('#utCercaLeggi', 'guasto'); await p.click('#utFormLeggi button[type="submit"]');
  await p.waitForFunction(() => /non risponde/.test(el('utRisultatiLeggi').textContent));
  ok('Normattiva non risponde → avviso chiaro', true);
  await p.fill('#utCercaLeggi', 'ab'); await p.press('#utCercaLeggi', 'Enter');
  ok('meno di 3 lettere: non cerca', richieste.length === 5 && await p.evaluate(() => /almeno 3 lettere/.test(el('utRisultatiLeggi').textContent)));
  ok('la ricerca nelle leggi non viene salvata', await p.evaluate(() => !localStorage.getItem('simCedolino_utilita_v1').includes('perquisizione')));
  // Nota scritta e chiusa con ✕: si salva da sola
  await p.evaluate(() => { chiudiPaginaUt(1); apriUtilita('note'); });
  await p.click('[data-ut="nuova-nota"]');
  await p.fill('#editorUt [data-campo="testo"]', 'Appunto veloce');
  await p.click('#editorUt [data-ut="chiudi"]');
  ok('nota chiusa con ✕: salvata lo stesso', await p.evaluate(() => U.note.length === 1 && U.note[0].testo === 'Appunto veloce'));
  // Scadenza modificata e chiusa con ✕: chiede se uscire senza salvare
  await p.evaluate(() => apriUtilita('scadenze'));
  await p.click('[data-ut="nuova-scadenza"]');
  await p.fill('#editorUt [data-campo="nome"]', 'Prova');
  await p.click('#editorUt [data-ut="chiudi"]');
  ok('scadenza modificata e chiusa: «Uscire senza salvare?»', await p.evaluate(() => !el('overlayAvviso').hidden && /senza salvare/.test(el('overlayAvviso').textContent) && !el('editorUt').hidden));
  await p.click('#btnConfermaAvviso');
  ok('confermando si esce senza salvare', await p.evaluate(() => el('editorUt').hidden && U.scadenze.length === 0));
  // Tasto indietro: chiude in ordine editor, pagina, scheda Altro
  await p.evaluate(() => { chiudiPaginaUt(1); mostraScheda('altro'); apriUtilita('note'); apriEditorNota(U.note[0].id); });
  await p.goBack(); await p.waitForTimeout(200);
  const s1 = await p.evaluate(() => ({ editor: !el('editorUt').hidden, pagina: !el('paginaUt').hidden }));
  await p.goBack(); await p.waitForTimeout(200);
  const s2 = await p.evaluate(() => ({ pagina: !el('paginaUt').hidden, altro: el('tabAltro').classList.contains('attiva') }));
  await p.goBack(); await p.waitForTimeout(200);
  const s3 = await p.evaluate(() => el('tabCalendario').classList.contains('attiva'));
  ok('indietro: prima chiude la nota, poi la pagina, poi torna al Calendario (l\'app resta aperta)', !s1.editor && s1.pagina && !s2.pagina && s2.altro && s3, JSON.stringify({ s1, s2, s3 }));
  await p.evaluate(() => { giornoSelezionato = '2026-10-13'; apriModaleTurno('2026-10-13'); });
  await p.goBack(); await p.waitForTimeout(200);
  ok('indietro chiude anche «Modifica il giorno»', await p.evaluate(() => el('pannelloTurno').hidden));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('Domande a voce: l\'app risponde con i dati salvati');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.waitForTimeout(600);
  const r = await p.evaluate(() => {
    const d = f => eDomandaVoce(f), q = f => rispondiDomandaVoce(f);
    const g = q('il 14 settembre che turno ho fatto');
    return {
      domande: [d('il 15 agosto che turno ho fatto?'), d('quando sono di notte'), d('quante notti a ottobre'), d('quanti giorni di congedo mi restano')],
      comandi: [d('domani notte'), d('giovedì alle 10 dentista'), d('ferie dal 3 al 10 dicembre'), d('elimina lo straordinario di oggi')],
      giorno: g.titolo + ' | ' + g.righe.map(x => x.html.replace(/<[^>]+>/g, ' ')).join(''),
      notti: q('quante notti ho fatto a settembre').titolo,
      riposo: (x => x.titolo + ' ' + x.righe.map(y => y.iso).join(','))(q('quando sono di riposo la prossima settimana')),
      congedo: q('quanti giorni di congedo mi restano').titolo,
      domani: q('domani che turno ho').titolo
    };
  });
  ok('riconosce le domande («che turno», «quando», «quante», «mi restano»)', r.domande.every(Boolean), JSON.stringify(r.domande));
  ok('le frasi per inserire restano comandi («domani notte», «elimina…»)', r.comandi.every(x => !x), JSON.stringify(r.comandi));
  ok('«il 14 settembre che turno ho fatto» → lunedì 14 settembre, Notte 01:00 – 07:00', /^Lunedì 14 settembre \|.*Notte.*01:00 – 07:00/.test(r.giorno), r.giorno);
  ok('«quante notti ho fatto a settembre» → 6 notti', r.notti === '6 notti a settembre', r.notti);
  ok('«quando sono di riposo la prossima settimana» → giovedì 15 ottobre', /^Riposo: 1 giorno la prossima settimana 2026-10-15$/.test(r.riposo), r.riposo);
  ok('«quanti giorni di congedo mi restano» → saldo del congedo ordinario', /^Congedo ordinario: te ne restan/.test(r.congedo), r.congedo);
  ok('«domani che turno ho» → sabato 10 ottobre', r.domani === 'Sabato 10 ottobre', r.domani);
  const prima = await p.evaluate(() => JSON.stringify(AppState.turni));
  await p.evaluate(() => mostraRisultatoVoce('il 14 settembre che turno ho fatto'));
  ok('la risposta non ha il tasto Salva e non cambia i turni', await p.evaluate(p0 => !document.querySelector('#schedaVoce [data-voce="salva"]') && /Lunedì 14 settembre/.test(el('schedaVoce').textContent) && JSON.stringify(AppState.turni) === p0, prima));
  await p.click('#schedaVoce [data-voce="apri-giorno"]');
  ok('toccando il giorno si apre nel calendario (settembre)', await p.evaluate(() => giornoSelezionato === '2026-09-14' && meseCorrente === 8 && el('schedaVoce').hidden));
  await p.evaluate(() => mostraRisultatoVoce('domani notte'));
  ok('«domani notte» propone ancora di salvare il turno', await p.evaluate(() => statoVoce.righe.length === 1 && !!document.querySelector('#schedaVoce [data-voce="salva"]')));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.25: lente del calendario, Impostazioni raccolte in Altro');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.waitForTimeout(600);
  ok('la lente è nella barra del mese', await p.evaluate(() => !!el('btnCercaCal').closest('.calendario-header-v2') && !!el('btnCercaCal').offsetParent));
  await p.click('#btnCercaCal');
  ok('tocco la lente: si apre la ricerca (in Agenda) con il microfono', await p.evaluate(() => vistaCalendario() === 'agenda' && !el('boxCercaAgenda').hidden && !!document.querySelector('[data-agenda-voce]')));
  await p.fill('#campoCercaAgenda', 'quante notti ho fatto a settembre');
  ok('una domanda nella ricerca: in cima la risposta «6 notti a settembre» con i giorni', await p.evaluate(() => /6 notti a settembre/.test(document.querySelector('.cerca-risposta')?.textContent || '') && document.querySelectorAll('[data-cerca-giorno]').length === 6));
  await p.click('[data-cerca-giorno]');
  ok('tocco un giorno della risposta: torna al mese su quel giorno', await p.evaluate(() => vistaCalendario() === 'mese' && giornoSelezionato === '2026-09-04' && meseCorrente === 8 && el('boxCercaAgenda').hidden));
  await p.click('#btnCercaCal'); await p.goBack(); await p.waitForTimeout(200);
  ok('indietro chiude la ricerca e torna alla vista di prima', await p.evaluate(() => vistaCalendario() === 'mese' && el('boxCercaAgenda').hidden));
  await p.evaluate(() => { U.scadenze = [{ id: 'sx', tipo: 'tiro', nome: 'Tiro annuale', data: '2026-10-20', ripeti: '1', avvisi: [], note: '' }]; salvaUtilita(); aggiornaBannerScadenze(); });
  ok('la scadenza vicina è una riga sottile sopra il mese', await p.evaluate(() => el('bannerScadenze').parentElement.id === 'calSopra' && /Tiro annuale tra 11 giorni/.test(el('bannerScadenze').textContent)));
  // v3.8.34: la × chiude la striscia, che torna negli ultimi 7 giorni.
  await p.click('#bannerScadenze [data-chiudi-banner]');
  const bx = await p.evaluate(() => { const via = !el('bannerScadenze'); U.scadenze[0].data = '2026-10-14'; aggiornaBannerScadenze(); const torna = !!el('bannerScadenze') && !el('bannerScadenze').querySelector('[data-chiudi-banner]'); return { via, torna, utilita: el('paginaUt') ? el('paginaUt').hidden !== false : true }; });
  ok('× sulla striscia: sparisce (senza aprire le Scadenze) e torna a 5 giorni, senza ×', bx.via && bx.torna && bx.utilita, JSON.stringify(bx));
  await p.evaluate(() => { U.scadenze = []; aggiornaBannerScadenze(); });
  ok('senza scadenze la riga sparisce', await p.evaluate(() => !el('bannerScadenze') && getComputedStyle(el('calSopra')).display === 'none'));
  await p.click('#tabAltro');
  ok('Altro: promemoria, widget, tema e tabelle chiusi sotto «Impostazioni»', await p.evaluate(() => el('listaImpostazioniAltro').hidden && !el('campoPromemoriaTurno').offsetParent && !el('settingsTabelle').offsetParent));
  await p.click('#btnImpostazioniAltro');
  ok('tocco «Impostazioni»: si aprono lì sotto', await p.evaluate(() => !el('listaImpostazioniAltro').hidden && !!el('settingsTabelle').offsetParent && el('btnImpostazioniAltro').getAttribute('aria-expanded') === 'true'));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('Ricerca: plurali, passato e futuro, errori di battitura, nuove domande, suggerimenti');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.waitForTimeout(600);
  const r = await p.evaluate(() => {
    const t = f => (rispondiDomandaVoce(f) || {}).titolo;
    AppState.turni['2026-10-13'] = { ...AppState.turni['2026-10-13'], straordinarioDopoInizio: '13:00', straordinarioDopoFine: '15:00', buonoPasto: true, reperibilita: true };
    U.scambi = [{ id: 'c1', giorno: '2026-09-24', collega: 'Verdi', verso: 'mideve', turno: 'Mattino', restituito: null }];
    return {
      plurali: [t('quante nottate ho fatto a settembre'), t('quanti notturni a settembre'), t('quante notti ho fatto a settembre')],
      errori: t('quante nottii ho fato a setembre'),
      futuro: t('quante notti farò a novembre'),
      ore: t('quante ore ho lavorato a settembre'),
      prossimo: t('quando è il prossimo riposo'),
      prossima: t('quando sarà la prossima notte'),
      settimana: t('quando lavorerò di sera la prossima settimana'),
      str: t('quanti straordinari a ottobre'),
      rep: t('quante reperibilità a ottobre'),
      chi: t('chi mi deve un turno'),
      sugg: [suggerimentiDomanda('').length, suggerimentiDomanda('quante').every(x => /^quante/.test(x)), suggerimentiDomanda('chi')[0]]
    };
  });
  ok('plurali e sinonimi: nottate, notturni, notti → 6 notti a settembre', r.plurali.every(x => x === '6 notti a settembre'), JSON.stringify(r.plurali));
  ok('errori di battitura: «nottii ho fato a setembre» → 6 notti a settembre', r.errori === '6 notti a settembre', r.errori);
  ok('futuro: «quante notti farò a novembre» → novembre di quest\'anno', /notti a novembre$/.test(r.futuro || ''), r.futuro);
  ok('«quante ore ho lavorato a settembre» → ore di servizio', /^\d+ h di servizio a settembre$/.test(r.ore || ''), r.ore);
  ok('«il prossimo riposo» e «la prossima notte» (maschile e femminile)', /^Prossimo riposo: /.test(r.prossimo || '') && /^Prossima notte: /.test(r.prossima || ''), r.prossimo + ' | ' + r.prossima);
  ok('«la prossima settimana» resta un periodo, non «il prossimo»', /la prossima settimana$/.test(r.settimana || ''), r.settimana);
  ok('straordinari e reperibilità contati a ottobre', r.str === '2 h di straordinario a ottobre' && r.rep === '1 reperibilità a ottobre', r.str + ' | ' + r.rep);
  ok('«chi mi deve un turno» → Verdi', r.chi === 'Verdi ti deve un turno', r.chi);
  ok('suggerimenti: 4 a casella vuota, completano quello che scrivi', r.sugg[0] === 4 && r.sugg[1] && r.sugg[2] === 'chi mi deve un turno?', JSON.stringify(r.sugg));
  await p.click('#btnCercaCal');
  ok('aprendo la lente compaiono 4 domande pronte', await p.evaluate(() => document.querySelectorAll('#cercaSuggerimenti .cerca-sugg').length === 4));
  await p.click('#cercaSuggerimenti .cerca-sugg');
  ok('tocco un suggerimento: la frase va nella casella e risponde', await p.evaluate(() => el('campoCercaAgenda').value === 'domani che turno ho?' && !!document.querySelector('.cerca-risposta')));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.27: vista Anno, maniglia, date sulle assenze, anni sfogliabili');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.waitForTimeout(600);
  await p.evaluate(() => { localStorage.setItem('simCedolino_saldiPartenza_v1', JSON.stringify({ data: '2026-09-01', congedoAnni: { 2026: 30 }, recuperoRiposo: 0, recuperoFestivo: 0, riposoCompensativoOre: 0 }));
    const co = AppState.assenze.find(a => a.nome === 'Congedo ordinario');
    ['2026-10-01', '2026-12-21', '2026-12-22', '2026-12-23', '2027-01-04', '2027-01-05', '2025-12-29'].forEach(iso => { AppState.turni[iso] = { data: iso, assenzaTipo: co.id }; });
    salvaTurniStorage(); impostaVistaCalendario('anno'); });
  ok('vista Anno: 12 mesi, titolo 2026, le ferie con il bordino', await p.evaluate(() => document.querySelectorAll('#vistaAnnoCal .anno-mese').length === 12 && el('etichettaMese').textContent === '2026' && document.querySelectorAll('#vistaAnnoCal em.assenza').length === 4));
  await p.click('#btnMeseSucc');
  ok('freccia › nella vista Anno: 2027', await p.evaluate(() => el('etichettaMese').textContent === '2027'));
  await p.click('#btnMesePrec');
  await p.click('#vistaAnnoCal [data-anno-mese="11"]');
  ok('tocco dicembre: si apre il mese di dicembre', await p.evaluate(() => vistaCalendario() === 'mese' && meseCorrente === 11 && annoCorrente === 2026));
  // v3.8.42: l'Anno si ingrandisce con ＋/− (3, 2 o 1 colonna) e ricorda la scelta.
  const za = await p.evaluate(() => { impostaVistaCalendario('anno'); const col = () => getComputedStyle(document.querySelector('.anno-griglia')).gridTemplateColumns.split(' ').length; const a = col(); document.querySelector('[data-anno-zoom="1"]').click(); const b = col(); document.querySelector('[data-anno-zoom="1"]').click(); const c = col(); const salvato = zoomAnno(); document.querySelector('[data-anno-zoom="-1"]').click(); document.querySelector('[data-anno-zoom="-1"]').click(); const d = col(); impostaVistaCalendario('mese'); return { a, b, c, d, salvato }; });
  ok('vista Anno: ＋ porta da 3 a 2 a 1 colonna, − torna a 3', za.a === 3 && za.b === 2 && za.c === 1 && za.d === 3 && za.salvato === 3, JSON.stringify(za));
  // v3.8.35: niente più maniglia da trascinare: la vista si cambia solo dal menu in alto.
  ok('niente maniglia sotto il calendario: scorrendo la pagina la vista non cambia', await p.evaluate(() => !el('manigliaVista') && typeof cambiaVistaConManiglia === 'undefined'));
  await p.evaluate(() => impostaVistaCalendario('mese'));
  await p.click('#tabAltro'); await p.evaluate(() => { mostraScheda('assenze'); });
  const co = await p.evaluate(() => [...document.querySelectorAll('.card-assenza')].find(c => /Congedo ordinario/.test(c.textContent)).querySelector('.card-assenza-compact-nome').innerText);
  ok('Congedo ordinario 2026: le date chieste, unite se di fila', /1 ott/.test(co) && /21–23 dic/.test(co) && !/29 dic/.test(co) && !/gen/.test(co.replace(/2027/, '')), co);
  ok('…e i giorni già chiesti per il 2027', /\+ 2 già chiesti per il 2027/.test(co), co);
  await p.click('[data-anno-assenze="1"]');
  ok('› sulle Assenze: 2027 con le sue date (4–5 gen)', await p.evaluate(() => /2027/.test(el('annoAssenzeNav').textContent) && /4–5 gen/.test(document.querySelector('#corpoAssenze').innerText)));
  await p.click('[data-anno-assenze="-1"]'); await p.click('[data-anno-assenze="-1"]');
  ok('‹ due volte: 2025 con le date vecchie (29 dic)', await p.evaluate(() => /2025/.test(el('annoAssenzeNav').textContent) && /29 dic/.test(document.querySelector('#corpoAssenze').innerText)));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('v3.8.28: vista Diario (agenda di carta)');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.waitForTimeout(600);
  await p.evaluate(() => { AppState.eventiGiorno = { '2026-10-07': [{ id: 'd1', titolo: 'Dentista', oraInizio: '15:00' }] }; selezionaGiorno('2026-10-08'); impostaVistaCalendario('diario'); });
  const r = await p.evaluate(() => ({ giorni: [...document.querySelectorAll('#vistaDiarioCal [data-diario-giorno]')].map(x => x.dataset.diarioGiorno), testo: el('vistaDiarioCal').innerText, spirale: !!document.querySelector('.diario-spirale'), oggi: !!document.querySelector('.diario-giorno.oggi') }));
  ok('Diario: 7 giorni da lunedì 5 a domenica 11, con la spirale', r.giorni.length === 7 && r.giorni[0] === '2026-10-05' && r.giorni[6] === '2026-10-11' && r.spirale, JSON.stringify(r.giorni));
  ok('Diario: turno con orario e appuntamento con l\'ora (15:00 Dentista)', /15:00\s*Dentista/.test(r.testo) && /Notte\s*01:00–07:00/.test(r.testo), r.testo.slice(0, 200));
  await p.click('#btnMeseSucc');
  ok('freccia ›: settimana dopo e la pagina si gira', await p.evaluate(() => document.querySelector('[data-diario-giorno]').dataset.diarioGiorno === '2026-10-12' && document.querySelector('.diario-libro').classList.contains('volta-avanti')));
  await p.click('[data-diario-giorno="2026-10-13"]');
  ok('tocco un giorno: si apre la sua pagina con le note di servizio', await p.evaluate(() => diarioGiornoAperto === '2026-10-13' && giornoSelezionato === '2026-10-13' && !!document.querySelector('.dpg-note')));
  await p.click('[data-dpg-modifica]');
  ok('dalla pagina del giorno, toccando il turno si apre «Modifica il giorno»', await p.evaluate(() => !el('pannelloTurno').hidden));
  await p.evaluate(() => { el('pannelloTurno').hidden = true; document.querySelectorAll('.overlay').forEach(o => o.hidden = true); });
  await p.click('[data-dpg-settimana]');
  // v3.8.32: niente più «Note della settimana»: chi le aveva le ritrova nelle note di servizio del lunedì.
  ok('Diario: 7 giorni, senza il riquadro «Note della settimana»', await p.evaluate(() => document.querySelectorAll('.diario-libro .diario-giorno').length === 7 && !document.querySelector('.diario-note-testo')));
  const mig = await p.evaluate(() => { U.noteSettimana = { '2026-10-12': 'Divisa in lavanderia' }; unisciNoteSettimana(); const n = notaDiarioDi('2026-10-12'); return { testo: n && n.testo, via: !U.noteSettimana, backup: JSON.stringify(datiUtilitaPerBackup()).includes('Divisa in lavanderia'), cerca: /Note di servizio/.test(risultatiCercaAgenda('lavanderia')) }; });
  ok('le vecchie note della settimana diventano le note di servizio del lunedì (backup e lente compresi)', mig.testo === 'Divisa in lavanderia' && mig.via && mig.backup && mig.cerca, JSON.stringify(mig));
  // Dalla finestra del giorno le note di servizio si scrivono sulla pagina del giorno.
  await p.evaluate(() => { selezionaGiorno('2026-10-15'); apriModaleTurno('2026-10-15'); aggiornaUtilitaGiorno(); });
  const btnNote = await p.$('#utilitaGiorno [data-diario-apri="2026-10-15"]');
  if(btnNote) await btnNote.evaluate(b => b.click()); // la sezione «Altro per questo giorno» è chiusa: basta il tocco
  ok('finestra del giorno: «Scrivi le note di servizio» apre la pagina del giorno', !!btnNote && await p.evaluate(() => diarioGiornoAperto === '2026-10-15' && el('pannelloTurno').hidden && !!document.querySelector('.dpg-note')));
  // In Agenda il pulsante in alto riporta al calendario, nella vista di prima.
  await p.evaluate(() => impostaVistaCalendario('agenda'));
  ok('in Agenda il pulsante dice «‹ Calendario»', await p.evaluate(() => el('etichettaVistaCalendario').textContent === '‹ Calendario'));
  await p.click('#btnVistaCalendario');
  ok('«‹ Calendario» torna al Diario (la vista di prima), senza aprire il menu', await p.evaluate(() => vistaCalendario() === 'diario' && el('menuVistaCalendario').hidden));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('Premium spento: l\'app resta tutta gratuita come prima');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.click('#tabAltro');
  ok('niente etichette PREMIUM, niente righe Premium e caffè in Altro', await p.evaluate(() => !document.querySelector('.badge-pro') && el('listaProAltro').hidden && getComputedStyle(el('listaProAltro')).display === 'none'));
  ok('tutto sbloccato e nessun controllo del regalo', await p.evaluate(() => proAttivo() && localStorage.getItem('simCedolino_proRegalo_v1') === null));
  await apriImpostazioniAltro(p); await p.click('#campoPromemoriaTurno');
  ok('il promemoria del turno si accende senza chiedere niente', await p.evaluate(() => el('campoPromemoriaTurno').checked && el('overlayPro').hidden));
  await p.click('#tabReport'); await p.click('[data-apri-report="cedolino"]');
  ok('il cedolino si apre', await p.evaluate(() => !el('sezioneCedolino').hidden && el('overlayPro').hidden));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('Premium (acceso solo nella prova) e "Offrimi un caffè"');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), premium: true });
  ok('chi usava già l\'app (turni salvati) ha la Pro in regalo', await p.evaluate(() => proAttivo() && localStorage.getItem('simCedolino_proRegalo_v1') === '1'));
  // Da qui come un'installazione nuova, con il modulo acquisti di Google Play simulato.
  await p.evaluate(async () => {
    localStorage.setItem('simCedolino_proRegalo_v1', '0'); localStorage.removeItem('simCedolino_proAttivo_v1'); localStorage.removeItem('simCedolino_backupDriveAttivo_v1');
    window.__log = []; const asc = {};
    const emetti = (nome, dati) => (asc[nome] || []).forEach(f => f(dati));
    window.Capacitor = Object.assign(window.Capacitor || {}, { isNativePlatform: () => true, Plugins: Object.assign((window.Capacitor && window.Capacitor.Plugins) || {}, { PurchasePlugin: {
      init: async () => {}, getAvailableProducts: async a => { window.__log.push(['catalogo', a.inAppSkus.join()]); },
      addListener: async (nome, f) => { (asc[nome] = asc[nome] || []).push(f); return { remove: () => { asc[nome] = asc[nome].filter(x => x !== f); } }; },
      getPurchases: async () => { setTimeout(() => emetti('setPurchases', { purchases: window.__posseduti || [] }), 10); },
      buy: async a => { window.__log.push(['buy', a.productId]); setTimeout(() => emetti('purchasesUpdated', { purchases: [{ productId: a.productId, purchaseToken: 'tok-' + a.productId, acknowledged: false }] }), 10); },
      acknowledgePurchase: async a => { window.__log.push(['ack', a.purchaseToken]); },
      consumePurchase: async a => { window.__log.push(['consuma', a.purchaseToken]); }
    } }) });
    listenerAcquistiCollegato = false;
    await inizializzaPlayBilling(); aggiornaInterfacciaPro();
  });
  ok('catalogo di Google Play: Pro, caffè e vecchio backup', await p.evaluate(() => window.__log.some(x => x[0] === 'catalogo' && x[1] === 'turni_pro,offri_caffe,backup_drive_automatico')));
  await p.click('#tabReport');
  ok('senza Pro: Cedolino stimato e Statistiche con l\'etichetta PRO', await p.evaluate(() => !proAttivo() && document.querySelectorAll('#reportFondoV4 .badge-pro').length === 2));
  await p.click('[data-apri-report="cedolino"]');
  ok('senza Pro: toccando il cedolino si apre la pagina Pro, non il cedolino', await p.evaluate(() => !el('overlayPro').hidden && el('sezioneCedolino').hidden));
  await p.click('#btnOffriCaffePro'); await p.waitForTimeout(150);
  ok('caffè: si compra e si "consuma" (si può offrire di nuovo), la Pro resta bloccata', await p.evaluate(() => window.__log.some(x => x[0] === 'buy' && x[1] === 'offri_caffe') && window.__log.some(x => x[0] === 'consuma' && x[1] === 'tok-offri_caffe') && !proAttivo()), await p.evaluate(() => JSON.stringify(window.__log)));
  await p.click('#btnAcquistaPro'); await p.waitForTimeout(150);
  ok('Premium comprato: confermato a Google, sbloccato, niente etichette, pagina "Premium attivo"', await p.evaluate(() => window.__log.some(x => x[0] === 'ack' && x[1] === 'tok-turni_pro') && proAttivo() && !document.querySelector('.badge-pro') && /Premium attivo/.test(el('titoloPaginaPro').textContent) && getComputedStyle(el('btnAcquistaPro')).display === 'none'));
  await p.click('#btnChiudiPro');
  await p.click('[data-apri-report="cedolino"]');
  ok('con la Pro il cedolino si apre', await p.evaluate(() => !el('sezioneCedolino').hidden && el('overlayPro').hidden));
  await p.evaluate(async () => { localStorage.removeItem('simCedolino_proAttivo_v1'); window.__posseduti = [{ productId: 'backup_drive_automatico', purchaseToken: 'vecchio' }]; await verificaAcquistoBackupDrive(); aggiornaInterfacciaPro(); });
  ok('chi aveva comprato il backup Drive da 1,99 € ha la Pro', await p.evaluate(() => proAttivo()));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ───────────────────────────────────────
sezione('Promemoria (moduli Android simulati)');
{
  const ev = (id, titolo, ora, extra) => Object.assign({ id, titolo, tuttoIlGiorno:false, oraInizio:ora, oraFine:'', promemoria:[{min:10},{min:60}] }, extra || {});
  const eventi = { '2026-10-10': [ev('evento_1700000000123', 'Visita', '10:00')], '2026-01-01': [ev('evento_1700000000456', 'Corso', '19:00', { ripeti:'settimana', promemoria:[{min:30}] })], '2025-01-01': [ev('evento_1700000000789', 'Vecchio', '09:00')] };
  const { p, ctx, errori } = await apri({ eventi, nativo: true });
  await p.waitForFunction(() => window.__log.filter(x => x[0] === 'av.programma').length >= 4, null, { timeout: 15000 }).catch(() => {});
  const log = await p.evaluate(() => window.__log.filter(x => x[0] === 'av.programma').map(x => x[1]));
  const visita = log.filter(x => x.titolo === 'Visita'), corso = log.filter(x => x.titolo === 'Corso');
  ok('all\'apertura: 2 promemoria per "Visita", notifica normale (durata 0)', visita.length === 2 && visita.every(x => x.durataSec === 0));
  ok('evento settimanale: programmate le prossime 2 volte (15 e 22 ottobre)', corso.length === 2 && corso.map(x => new Date(x.quandoMs).getDate()).join() === '15,22');
  ok('evento passato non programmato', !log.some(x => x.titolo === 'Vecchio'));
  ok('all\'apertura non si annulla nulla (le notifiche già comparse restano)', await p.evaluate(() => !window.__log.some(x => x[0] === 'av.annulla')));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Turni: cambio orario di un modello');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'moderno' });
  await p.click('#tabTurni');
  // v3.8.49: saldi di partenza con ferie già programmate nel calendario: se l'ufficio le ha già tolte, non si tolgono di nuovo.
  const fp = await p.evaluate(() => { const salvaT = JSON.stringify(AppState.turni), salvaS = TurniPSStorage.getItem(CHIAVE_SALDI_PARTENZA);
    const co = AppState.assenze.find(a => a.nome === 'Congedo ordinario');
    const prima = Date.now() - 60000;
    ['2026-10-05', '2026-10-06', '2026-10-20', '2026-10-21'].forEach(iso => { AppState.turni[iso] = { data: iso, assenzaTipo: co.id, assenzaDal: prima }; });
    const conta = () => { renderAssenze(); const c = document.querySelector(`.card-assenza[data-id="${co.id}"] .card-assenza-compact-residuo`); return c ? c.textContent : '?'; };
    apriSaldiPartenza(); const blocco = !!document.querySelector('#formSaldiPartenza .partenza-programmato');
    document.querySelector('#saldoCongedo2026').value = '20'; document.querySelector('#saldoCongedo2025').value = '0';
    salvaSaldiPartenzaDaForm(); const dentro = conta();
    apriSaldiPartenza(); document.querySelector('#saldoCongedo2026').value = '20'; document.querySelector('#saldoCongedo2025').value = '0';
    document.querySelector('input[name="saldoProgrammato"][value="tolti"]').checked = true; salvaSaldiPartenzaDaForm(); const tolti = conta();
    apriSaldiPartenza(); const ricorda = document.querySelector('input[name="saldoProgrammato"][value="tolti"]').checked; el('overlaySaldiPartenza').hidden = true;
    AppState.turni = JSON.parse(salvaT); if(salvaS === null) TurniPSStorage.removeItem(CHIAVE_SALDI_PARTENZA); else TurniPSStorage.setItem(CHIAVE_SALDI_PARTENZA, salvaS); salvaTurniStorage(); renderAssenze();
    return { blocco, dentro, tolti, ricorda }; });
  ok('Saldi di partenza: con 2 giorni di ferie già nel calendario chiede se l\'ufficio li ha già tolti (20 → 18 oppure 20) e ricorda la scelta', fp.blocco && fp.dentro === '18' && fp.tolti === '20' && fp.ricorda, JSON.stringify(fp));
  // v3.8.56: sezione «Congedo parentale» nel Report: importi 80% e 30% scritti dall'utente, tolti dal netto di quel mese, salvati e nel backup.
  const ci = await p.evaluate(() => {
    const salva = JSON.stringify(AppState.congedoParentalePerMese);
    AppState.congedoParentalePerMese = {}; salvaCongedoParentaleStorage(); renderReportHero();
    const prima = generaAccreditoConto(annoCorrente, meseCorrente).netto, altroPrima = generaAccreditoConto(annoCorrente, (meseCorrente + 1) % 12).netto;
    const scrivi = (id, v) => { const c = el(id); c.value = v; c.dispatchEvent(new Event('input', { bubbles: true })); };
    scrivi('campoCongedo80', '200'); scrivi('campoCongedo30', '100.50');
    const dopo = generaAccreditoConto(annoCorrente, meseCorrente).netto, altroDopo = generaAccreditoConto(annoCorrente, (meseCorrente + 1) % 12).netto;
    const hero = el('reportHero').textContent, k = chiaveMese(annoCorrente, meseCorrente);
    const salvato = caricaCongedoParentale()[k], backup = costruisciDatiBackup().congedoParentalePerMese[k];
    const stato = el('statoCongedoParentale').textContent;
    scrivi('campoCongedo80', ''); scrivi('campoCongedo30', '');
    const azzerato = Object.keys(caricaCongedoParentale()).length === 0 && generaAccreditoConto(annoCorrente, meseCorrente).netto === prima;
    scrivi('campoCongedo80', '-50'); const negativo = generaAccreditoConto(annoCorrente, meseCorrente).netto === prima; // un importo negativo non conta
    AppState.congedoParentalePerMese = JSON.parse(salva); salvaCongedoParentaleStorage(); renderReportHero();
    return { diff: Math.round((prima - dopo) * 100) / 100, altroUguale: altroPrima === altroDopo, hero: /Congedo parentale/.test(hero) && /300,50/.test(hero), salvato: salvato && salvato.p80 === 200 && salvato.p30 === 100.5, backup: !!backup && backup.p80 === 200, stato, azzerato, negativo };
  });
  ok('Report «Congedo parentale»: 200 € (80%) + 100,50 € (30%) → netto −300,50 € solo in quel mese, riga nel riquadro, salvato e nel backup; vuoto/negativo non conta', ci.diff === 300.5 && ci.altroUguale && ci.hero && ci.salvato && ci.backup && /300,50/.test(ci.stato) && ci.azzerato && ci.negativo, JSON.stringify(ci));
  // Scrivendo cifra per cifra, il campo resta aperto e col cursore (non si richiude dopo la prima cifra).
  await p.evaluate(() => { const s = JSON.stringify(AppState.congedoParentalePerMese); window.__cpSalva = s; window.__cpScheda = !el('vistaStatistiche').hidden ? 'report' : !el('vistaAssenze').hidden ? 'turni' : !el('vistaImpostazioni').hidden ? 'altro' : 'calendario'; mostraScheda('report'); congedoParentaleAperto = true; renderReportHero(); });
  await p.click('#campoCongedo80');
  await p.keyboard.type('1234.56', { delay: 30 });
  const cd = await p.evaluate(() => { const r = { v: el('campoCongedo80').value, aperto: !el('sezioneCongedoParentale').hidden, focus: document.activeElement === el('campoCongedo80') }; AppState.congedoParentalePerMese = JSON.parse(window.__cpSalva); salvaCongedoParentaleStorage(); document.activeElement && document.activeElement.blur(); congedoParentaleAperto = false; renderReportHero(); mostraScheda(window.__cpScheda); return r; });
  ok('Congedo parentale: si può scrivere una cifra intera (1234.56) senza che il campo si chiuda o perda il cursore', cd.v === '1234.56' && cd.aperto && cd.focus, JSON.stringify(cd));
  // Titolo del calendario: tutti i mesi scritti allo stesso modo (tutti interi o tutti abbreviati) e grandi uguali.
  const tm = await p.evaluate(async () => {
    const scheda = !el('vistaStatistiche').hidden ? 'report' : !el('vistaAssenze').hidden ? 'turni' : !el('vistaImpostazioni').hidden ? 'altro' : 'calendario';
    const m0 = meseCorrente; mostraScheda('calendario');
    const fuori = [];
    for(let m = 0; m < 12; m++){ meseCorrente = m; renderCalendario(); adattaTitoloCalendario(); const t = el('etichettaMese'); fuori.push([t.textContent, getComputedStyle(t).fontSize]); }
    meseCorrente = m0; renderCalendario(); mostraScheda(scheda);
    const interi = fuori.filter(([x]) => NOMI_MESI.some(n => x.startsWith(n + ' '))).length;
    return { interi, dimensioni: new Set(fuori.map(x => x[1])).size, esempi: fuori.map(x => x.join('@')).join(' | ') };
  });
  ok('Calendario: i mesi in alto sono scritti tutti uguali (interi o abbreviati) e con la stessa grandezza', (tm.interi === 0 || tm.interi === 12) && tm.dimensioni === 1, JSON.stringify(tm));
  // Un backup vecchio senza le due voci nuove: dopo il ripristino compaiono subito (senza riaprire l'app).
  const bv = await p.evaluate(() => {
    const salvaS = TurniPSStorage.getItem(CHIAVE_SNAPSHOT_RIPRISTINO), salvaA = JSON.stringify(AppState.assenze), salvaTutto = JSON.stringify(costruisciDatiBackup());
    const vecchio = JSON.parse(salvaTutto); vecchio.assenze = vecchio.assenze.filter(a => !/Congedo parentale (80|30)%/.test(a.nome));
    TurniPSStorage.setItem(CHIAVE_SNAPSHOT_RIPRISTINO, JSON.stringify(vecchio)); ripristinaSnapshotPreRipristino();
    const nomi = AppState.assenze.map(a => a.nome);
    TurniPSStorage.setItem(CHIAVE_SNAPSHOT_RIPRISTINO, salvaTutto); ripristinaSnapshotPreRipristino();
    if(salvaS === null) TurniPSStorage.removeItem(CHIAVE_SNAPSHOT_RIPRISTINO); else TurniPSStorage.setItem(CHIAVE_SNAPSHOT_RIPRISTINO, salvaS);
    AppState.assenze = JSON.parse(salvaA); salvaAssenzeStorage();
    return { c80: nomi.includes('Congedo parentale 80%'), c30: nomi.includes('Congedo parentale 30%') };
  });
  ok('Ripristino di un backup vecchio: «Congedo parentale 80%» e «30%» compaiono subito', bv.c80 && bv.c30, JSON.stringify(bv));
  // v3.8.56: Congedo parentale 80% e 30% (solo giorni): voci nuove anche per chi ha già l'app, conteggi separati, sigle e dettatura a voce.
  const cp = await p.evaluate(() => {
    const salvaT = JSON.stringify(AppState.turni), salvaA = TurniPSStorage.getItem(CHIAVE_ASSENZE);
    // Chi aveva già l'app: elenco salvato senza le due voci nuove → compaiono da sole
    const vecchie = AppState.assenze.filter(a => !/parentale (80|30)%/.test(a.nome));
    TurniPSStorage.setItem(CHIAVE_ASSENZE, JSON.stringify(vecchie)); const ricaricate = caricaAssenze();
    const nomi = ricaricate.map(a => a.nome), i = nomi.indexOf('Congedo parentale');
    AppState.assenze = ricaricate;
    const a80 = AppState.assenze.find(a => a.nome === 'Congedo parentale 80%'), a30 = AppState.assenze.find(a => a.nome === 'Congedo parentale 30%'), a0 = AppState.assenze.find(a => a.nome === 'Congedo parentale');
    const dopo = Date.now() + 1000; // segnati adesso: contano anche se i saldi di partenza sono di oggi
    AppState.turni['2026-10-20'] = { data: '2026-10-20', assenzaTipo: a80.id, assenzaDal: dopo }; AppState.turni['2026-10-21'] = { data: '2026-10-21', assenzaTipo: a80.id, assenzaDal: dopo };
    AppState.turni['2026-10-22'] = { data: '2026-10-22', assenzaTipo: a30.id, assenzaDal: dopo }; AppState.turni['2026-10-23'] = { data: '2026-10-23', assenzaTipo: a0.id, assenzaDal: dopo };
    const usate = a => contaGiorniUsatiAssenza(a.id); // conteggio generico dei giorni segnati (uguale per tutte le assenze)
    const sig = nomeGiornoVista(AppState.turni['2026-10-20']) + '|' + siglaAssenza('Congedo parentale 80%') + '|' + siglaAssenza('Congedo parentale 30%');
    const voce = f => { const r = capisciFraseVoce(f, { oggi: '2026-10-09', giorno: '2026-10-20' }); const x = (r.azioni || r.righe || r).find ? (r.azioni || r.righe || r).find(z => z.tipo === 'assenza') : null; return x && x.nome; };
    const dett = { a80: voce("congedo parentale all'80%"), a30: voce('congedo parentale al 30 per cento'), semplice: voce('congedo parentale') };
    const conti = { u80: usate(a80), u30: usate(a30), u0: usate(a0) };
    TurniPSStorage.setItem(CHIAVE_ASSENZE, salvaA); AppState.assenze = caricaAssenze(); AppState.turni = JSON.parse(salvaT);
    return { dopoParentale: nomi[i + 1] + ',' + nomi[i + 2], ...conti, sig, dett };
  });
  ok('Congedo parentale 80% e 30%: voci nuove anche per chi ha già l\'app (dopo «Congedo parentale»), giorni contati separati (2 / 1 / 1), sigle C.P.80 e C.P.30, dettatura le distingue', cp.dopoParentale === 'Congedo parentale 80%,Congedo parentale 30%' && cp.u80 === 2 && cp.u30 === 1 && cp.u0 === 1 && /C\.P\.80\|C\.P\.30$/.test(cp.sig) && cp.dett.a80 === 'Congedo parentale 80%' && cp.dett.a30 === 'Congedo parentale 30%' && cp.dett.semplice === 'Congedo parentale', JSON.stringify(cp));
  // v3.8.53: Notte 23:30–07:00 segnata lunedì 12/10 = inizia domenica 11/10 alle 23:30.
  const sp = await p.evaluate(() => {
    const salvaT = JSON.stringify(AppState.turni), salvaM = JSON.stringify(AppState.modelliTurno), salvaP = TurniPSStorage.getItem(CHIAVE_PROMEMORIA_TURNO);
    const notte = AppState.modelliTurno.find(m => m.id === 'notte'); notte.oraInizio = '23:30'; notte.oraFine = '07:00'; delete notte.seraPrima;
    const t = { data: '2026-10-12', oraInizio: '23:30', oraFine: '07:00', modelloId: 'notte' };
    AppState.turni['2026-10-12'] = t; AppState.turni['2026-10-11'] = { data: '2026-10-11', oraInizio: '07:00', oraFine: '13:00', modelloId: 'mattina' };
    const c = classificaTurno(t), cOre = c.oreTotali;
    const sera = classificaTurno({ data: '2026-10-11', oraInizio: '19:00', oraFine: '01:00', modelloId: 'sera' });
    const notteDopo = iniziaSeraPrima({ data: '2026-10-12', oraInizio: '01:00', oraFine: '07:00', modelloId: 'notte' });
    salvaImpostazioniPromemoriaTurno({ attivo: true, modo: 'sera', ora: '20:00', minuti: 60 });
    const pS = promemoriaTurnoDaProgrammare(new Date(2026, 9, 9, 10)).find(x => /23:30/.test(x.body));
    salvaImpostazioniPromemoriaTurno({ attivo: true, modo: 'prima', ora: '20:00', minuti: 60 });
    const pP = promemoriaTurnoDaProgrammare(new Date(2026, 9, 9, 10)).find(x => /23:30/.test(x.body));
    const dom = turniNellaGiornata('2026-10-11').map(b => `${b.da}-${b.a}${b.perDomani ? 'D' : ''}`).join(), lun = turniNellaGiornata('2026-10-12').map(b => `${b.da}-${b.a}${b.iniziatoIeri ? 'I' : ''}`).join(), mar = turniNellaGiornata('2026-10-13').filter(b => b.daIeri).length;
    const ics = creaIcsTurni(false).testo;
    notte.seraPrima = false; const spento = iniziaSeraPrima(t) ? 0 : 1; // v3.8.54: automatico, la vecchia scelta salvata non conta più
    AppState.turni = JSON.parse(salvaT); AppState.modelliTurno = JSON.parse(salvaM); if(salvaP === null) TurniPSStorage.removeItem(CHIAVE_PROMEMORIA_TURNO); else TurniPSStorage.setItem(CHIAVE_PROMEMORIA_TURNO, salvaP);
    return { ore: cOre, festDom: c.domenicali + c.festive + c.notturneFestive, notturne: c.notturne, seraNo: sera.oreTotali === 6, notteDopo, pS: pS && (new Date(pS.quando).toISOString() + ' ' + pS.title + ' | ' + pS.body), pP: pP && new Date(pP.quando).toISOString(), dom, lun, mar, ics: /DTSTART;TZID=Europe\/Rome:20261011T233000\r\nDTEND;TZID=Europe\/Rome:20261012T070000/.test(ics), spento };
  });
  ok('Notte 23:30 «inizia la sera prima»: parte domenica (½ h domenicale), avviso «Stasera alle 23:30» domenica 20:00 o 22:30, viste e .ics dal giorno prima; Sera e Notte 01:00 come prima', sp.ore === 7.5 && sp.festDom === 0.5 && sp.seraNo && !sp.notteDopo && sp.pS === '2026-10-11T18:00:00.000Z Prossimo turno: Notte | Stasera alle 23:30 · fino alle 07:00' && sp.pP === '2026-10-11T20:30:00.000Z' && sp.dom === '420-780,1410-1440D' && sp.lun === '0-420I' && sp.mar === 0 && sp.ics && sp.spento === 0, JSON.stringify(sp));
  // v3.8.50: i conti ricordati durante il disegno di una schermata danno gli stessi numeri di quelli rifatti ogni volta.
  const cc = await p.evaluate(() => { const tutto = () => JSON.stringify([calcolaRiepilogoOreMese(2026, 9), calcolaRiepilogoOreMese(2026, 10), calcolaOreCompensateAccumulate(), AppState.assenze.map(a => saldoAssenza(a))]);
    const fuori = tutto(); const dentro = conCacheConti(tutto); const dopo = tutto();
    return { uguali: fuori === dentro && dentro === dopo, lungo: fuori.length, festivo: [eFestivoFisso('2026-12-25'), eFestivoFisso('2026-04-06'), eFestivoFisso('2026-10-14'), eFestivoFisso('2026-12-25')] }; });
  ok('Conti ricordati (Report, Assenze, festivi): stessi risultati di prima', cc.uguali && cc.lungo > 200 && cc.festivo.join() === 'true,true,false,true', JSON.stringify(cc));
  // v3.8.48: nella scheda del giorno un turno con un colore chiarissimo (bianco, pastello) si legge lo stesso.
  const cl = await p.evaluate(() => { const vecchi = JSON.parse(JSON.stringify(AppState.modelliTurno)); AppState.modelliTurno.find(m => m.id === 'pomeriggio').colore = '#FFFFFF'; AppState.modelliTurno.find(m => m.id === 'mattina').colore = '#FFFDE7'; apriModaleTurno('2026-10-14'); const lum = c => { const [r, g, b] = c.match(/\d+/g).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05); }; const r = ['pomeriggio', 'mattina', 'sera'].map(id => { const b = document.querySelector(`#sceltaModelloGiorno [data-modello-giorno="${id}"]`); return b.classList.contains('attivo') ? 9 : lum(getComputedStyle(b).color); }); el('pannelloTurno').hidden = true; AppState.modelliTurno = vecchi; return r; });
  ok('scheda del giorno: Pom. bianco e Matt. giallo chiarissimo restano leggibili (contrasto almeno 3:1)', cl.every(x => x >= 3), JSON.stringify(cl));
  // v3.8.46: nel calendario Moderno un servizio dal nome lungo mostra la sua sigla (non «Vola…»); i turni restano Matt., Pom., Sera…
  const sv = await p.evaluate(() => { const vecchi = AppState.modelliTurno.slice(), p1 = AppState.turni['2026-10-14'], p2 = AppState.turni['2026-10-15']; const stile = TurniPSStorage.getItem(CHIAVE_STILE_CALENDARIO); TurniPSStorage.setItem(CHIAVE_STILE_CALENDARIO, 'moderno'); AppState.modelliTurno.push({ id: 'personalizzato_vol', nome: 'Volante', oraInizio: '08:00', oraFine: '14:00', sigla: 'VO' }, { id: 'personalizzato_pf', nome: 'Posto fisso', oraInizio: '08:00', oraFine: '14:00' }); AppState.turni['2026-10-14'] = { data: '2026-10-14', oraInizio: '08:00', oraFine: '14:00', modelloId: 'personalizzato_vol' }; AppState.turni['2026-10-15'] = { data: '2026-10-15', oraInizio: '08:00', oraFine: '14:00', modelloId: 'personalizzato_pf' }; aggiornaClasseCalendarioColori(); renderCalendario(); const testo = iso => { const b = document.querySelector(`.giorno-cella[data-data="${iso}"] .mod-turno b`); return b ? b.textContent : ''; }; const r = { vol: testo('2026-10-14'), pf: testo('2026-10-15'), matt: testo('2026-10-12') || testo('2026-10-08'), riposo: [...document.querySelectorAll('.giorno-cella .mod-turno b')].some(b => b.textContent === 'Riposo') }; AppState.modelliTurno = vecchi; AppState.turni['2026-10-14'] = p1; AppState.turni['2026-10-15'] = p2; if(stile === null) TurniPSStorage.removeItem(CHIAVE_STILE_CALENDARIO); else TurniPSStorage.setItem(CHIAVE_STILE_CALENDARIO, stile); aggiornaClasseCalendarioColori(); renderCalendario(); return r; });
  ok('Moderno: «Volante» mostra la sigla VO, «Posto fisso» senza sigla POS; i turni restano Matt./Pom./Sera e Riposo', sv.vol === 'VO' && sv.pf === 'POS' && /^(Matt\.|Pom\.|Sera|Notte)$/.test(sv.matt) && sv.riposo, JSON.stringify(sv));
  // v3.8.45: divisione fissa Turni / Servizi, anche se un servizio è usato spesso; nella scheda del giorno la scritta «Servizio».
  const ts = await p.evaluate(() => { const vecchi = AppState.modelliTurno.slice(), prima = AppState.turni['2026-10-14']; AppState.modelliTurno.push({ id: 'personalizzato_vol', nome: 'Volante', oraInizio: '07:00', oraFine: '13:00', sigla: 'VO' }); AppState.turni['2026-10-14'] = { data: '2026-10-14', oraInizio: '07:00', oraFine: '13:00', modelloId: 'personalizzato_vol' }; renderModelliTabTurni(); const sopra = [...document.querySelectorAll('.elenco-turni-v4 [data-modello-tab]')].map(b => b.dataset.modelloTab); const sotto = [...document.querySelectorAll('.altri-v4 [data-modello-tab]')].map(b => b.dataset.modelloTab); apriModaleTurno('2026-10-14'); const kids = [...el('sceltaModelloGiorno').children]; const iTit = kids.findIndex(k => k.classList.contains('titolo-servizi-giorno')); const prima4 = kids.slice(0, iTit).map(k => k.dataset.modelloGiorno).join(); const volDopo = kids.slice(iTit).some(k => k.dataset.modelloGiorno === 'personalizzato_vol'); el('pannelloTurno').hidden = true; AppState.modelliTurno = vecchi; AppState.turni['2026-10-14'] = prima; renderModelliTabTurni(); return { volSotto: sotto.includes('personalizzato_vol') && !sopra.includes('personalizzato_vol'), prima4, volDopo, bottone: el('btnNuovoTurnoTab').textContent }; });
  ok('Turni e Servizi divisi sempre: un servizio usato spesso resta in «Servizi»; nel giorno prima i 4 turni e Riposo, poi «Servizio»; pulsante «Nuovo servizio»', ts.volSotto && ts.prima4 === 'sera,pomeriggio,mattina,notte,riposo' && ts.volDopo && /Nuovo servizio/.test(ts.bottone), JSON.stringify(ts));
  const tab = await p.evaluate(() => ({ tessere: [...document.querySelectorAll('.elenco-turni-v4 [data-modello-tab]')].map(b => b.dataset.modelloTab).join(), altri: [...document.querySelectorAll('.altri-v4 [data-modello-tab]')].map(b => b.dataset.modelloTab).join(), sera: document.querySelector('[data-modello-tab="sera"]').innerText, assenzeQui: !!document.querySelector('#vistaAssenze #btnApriAssenzeV64') }));
  ok('Turni: in alto i 5 modelli usati, gli altri 4 (con OP Stadio) in "Servizi"', tab.tessere === 'sera,pomeriggio,mattina,notte,riposo' && tab.altri === 'aggiornamentoProfessionale,addestramentoTiro,ufficio,opStadio', tab.tessere + ' | ' + tab.altri);
  // v3.8.43: OP Stadio 18:00–00:00 è tra i turni di serie, con un colore suo; chi l'aveva già creato non lo ha doppio.
  const ops = await p.evaluate(() => { const m = AppState.modelliTurno.find(x => x.id === 'opStadio'); const doppio = aggiungiModelliMancantiV2([{ id: 'personalizzato_1', nome: 'OP Stadio', oraInizio: '18:00', oraFine: '00:00' }]).filter(x => /op stadio/i.test(x.nome)).length; return { orario: m && m.oraInizio + '-' + m.oraFine, sigla: m && m.sigla, colore: m && coloreModelloV2(m), doppio }; });
  ok('OP Stadio di serie: 18:00–00:00, sigla OP, blu indaco; non si duplica se già creato', ops.orario === '18:00-00:00' && ops.sigla === 'OP' && ops.colore === '#3949AB' && ops.doppio === 1, JSON.stringify(ops));
  ok('riga con nome e orario', /Sera/.test(tab.sera) && /19:00 – 01:00/.test(tab.sera), tab.sera);
  ok('"Assenze e permessi" non è più in Turni', !tab.assenzeQui);
  ok('i modelli hanno colori diversi', await p.evaluate(() => new Set([...document.querySelectorAll('#listaModelliTabTurni .sigla-v4')].map(b => b.style.background)).size >= 4));
  await p.locator('#listaModelliTabTurni [data-modello-tab="sera"]').click();
  ok('la finestra "Modifica turno" si apre dalla scheda Turni', await p.locator('#overlayModificaModello').isVisible());
  await p.fill('#campoModModelloInizio', '18:40');
  await p.fill('#campoModModelloFine', '00:15');
  await p.click('#btnSalvaModello');
  ok('compare la domanda "Aggiornare il calendario?"', await p.locator('#overlayAggiornaTurni').isVisible());
  await p.click('#btnAggTurniFuturi');
  const r = await p.evaluate(() => ({ futuro: AppState.turni['2026-10-11'].oraInizio, passato: AppState.turni['2026-10-06'].oraInizio }));
  ok('"da oggi in poi": l\'11/10 diventa 18:40, il 6/10 resta 19:00', r.futuro === '18:40' && r.passato === '19:00');
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Assenze nella barra e sequenza automatica');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'moderno' });
  await p.click('#tabAssenze');
  ok('Assenze nella barra apre la pagina delle assenze', await p.evaluate(() => !!document.getElementById('sezioneAssenze').offsetParent && document.getElementById('tabAssenze').classList.contains('attiva') && !document.getElementById('btnApriAssenzeV64')));
  const ass = await p.evaluate(() => ({ titolo: document.querySelector('#sezioneAssenze h2').textContent, hero: document.getElementById('assenzeSummaryGrid').innerText.replace(/\s+/g, ' '), anelli: document.querySelectorAll('#corpoAssenze .saldo-anello').length, colonne: getComputedStyle(document.getElementById('corpoAssenze')).display === 'grid' ? getComputedStyle(document.getElementById('corpoAssenze')).gridTemplateColumns.split(' ').length : 1, congedo: document.querySelector('#corpoAssenze .card-assenza-compact')?.innerText.replace(/\s+/g, ' '), nomi: [...document.querySelectorAll('#corpoAssenze .card-assenza-compact-nome')].map(n => n.textContent), nuova: document.getElementById('btnNuovaAssenzaTesta').textContent, aggiungi: !!document.getElementById('btnAggiungiAssenzaPersonalizzata').offsetParent }));
  ok('senza saldi di partenza: nessun numero inventato, "congedo ordinario da inserire"', ass.titolo === 'Assenze' && /Ti restano nel 2026\s*— giorni/.test(ass.hero) && /da inserire/.test(ass.hero) && /permesso breve/.test(ass.hero), ass.hero);
  ok('…riquadro "Da dove partiamo?" e scheda del congedo che chiede i giorni', await p.evaluate(() => /Da dove partiamo/.test(el('saldiPartenzaBox').textContent) && /Quanti giorni ti restano oggi/.test(document.querySelector('#corpoAssenze .card-da-inserire')?.textContent || '')));
  ok('ogni voce su una riga con l\'anello piccolo, una sotto l\'altra', ass.anelli > 3 && ass.colonne === 1, JSON.stringify(ass));
  ok('ogni voce: quanto rimane su quanto spetta (Congedo straordinario: 45 / 45 gg)', /Congedo straordinario/.test(ass.congedo) && /45 \/ 45 gg/.test(ass.congedo), ass.congedo);
  // Saldi di partenza: un recupero guadagnato prima della data non conta, uno dopo sì.
  await p.evaluate(() => { AppState.turni['2026-10-01'].compensazioneRiposo = true; AppState.turni['2026-10-15'].compensazioneRiposo = true; salvaTurniStorage(); });
  await p.click('#saldiPartenzaBox [data-apri-saldi]');
  ok('"Inserisci i saldi di partenza" apre la finestra con i campi', await p.evaluate(() => !el('overlaySaldiPartenza').hidden && !!el('saldoCongedo2026') && !!el('saldoCongedo2025') && !!el('saldoCongedo2024') && !!el('saldoRiposoCompensativo')));
  await p.fill('#saldoCongedo2026', '30'); await p.fill('#saldoCongedo2025', '8'); await p.fill('#saldoCongedo2024', '3');
  ok('congedo diviso per anno: il totale si calcola da solo (30 + 8 + 3 = 41)', await p.evaluate(() => el('saldoCongedoTotale').textContent === '41 giorni'), await p.evaluate(() => el('saldoCongedoTotale').textContent)); await p.fill('#saldoRecuperoRiposo', '2'); await p.fill('#saldoRiposoCompensativo', '6');
  await p.click('[data-saldo-campo="saldoRecuperoFestivo"][data-saldo-delta="1"]');
  await p.click('#btnSalvaSaldiPartenza');
  const sp = await p.evaluate(() => { const v = n => saldoAssenza(AppState.assenze.find(a => a.nome === n), rifAssenze()); return { salvati: JSON.parse(localStorage.getItem('simCedolino_saldiPartenza_v1')), hero: el('assenzeSummaryGrid').innerText.replace(/\s+/g, ' '), riass: el('saldiPartenzaBox').innerText.replace(/\s+/g, ' '), co: v('Congedo ordinario').rimangono, rr: v('Recupero riposo').rimangono, rf: v('Recupero festivo').rimangono, rc: v('Riposo compensativo').rimangono }; });
  ok('saldi salvati con la data di oggi (+1 col pulsante per il recupero festivo)', sp.salvati.data === '2026-10-09' && sp.salvati.congedo === 41 && sp.salvati.congedoVecchi === 11 && sp.salvati.congedoAnni['2024'] === 3 && sp.salvati.recuperoFestivo === 1, JSON.stringify(sp.salvati));
  ok('dopo: «Giorni di partenza al 9/10/2026» in cima con Modifica', /41 giorni/.test(sp.hero) && /Giorni di partenza al 9\/10\/2026/.test(sp.riass) && /Modifica/.test(sp.riass), sp.hero + ' | ' + sp.riass);
  ok('recupero riposo: 2 di partenza + quello del 15 (quello del 1° non conta più) = 3; festivo 1; riposo compensativo 6 h', sp.rr === 3 && sp.rf === 1 && sp.rc === 6, JSON.stringify(sp));
  await p.evaluate(() => { window.__originali = { a: AppState.turni['2026-10-05'], b: AppState.turni['2026-10-21'] }; const co = AppState.assenze.find(a => a.nome === 'Congedo ordinario').id; AppState.turni['2026-10-05'] = { data: '2026-10-05', assenzaTipo: co }; AppState.turni['2026-10-21'] = { data: '2026-10-21', assenzaTipo: co }; salvaTurniStorage(); renderAssenze(); });
  const co2 = await p.evaluate(() => { const v = saldoAssenza(AppState.assenze.find(a => a.nome === 'Congedo ordinario'), rifAssenze()); const c = [...document.querySelectorAll('#corpoAssenze .card-assenza')].find(x => /Congedo ordinario/.test(x.textContent)); return { r: v.rimangono, u: v.usate, card: c.querySelector('.card-assenza-compact').innerText.replace(/\s+/g, ' '), usati: c.querySelector('.saldo-usati').textContent.replace(/\s+/g, ' ') }; });
  ok('congedo: si scalano solo i giorni dopo i saldi (il 21 sì, il 5 no): 40 / 41, con i giorni per anno sotto il nome', co2.r === 40 && co2.u === 1 && /40 \/ 41 gg/.test(co2.card) && /Usati 1 su 41/.test(co2.usati) && /2026: 30/.test(co2.card) && /2024: 2/.test(co2.card), JSON.stringify(co2));
  const anni = await p.evaluate(() => { const s = calcolaSaldoCongedoOrdinario(2027); return s; });
  ok('a gennaio 2027: i 40 avanzati + i 30 spettanti = 70', anni.valoreEffettivo === 70 && anni.riporto === 40, JSON.stringify(anni));
  ok('per anno: il giorno usato si toglie dal 2024 (il più vecchio); nel 2027 restano 2024: 2, 2025: 8, 2026: 30, 2027: 30', JSON.stringify(anni.perAnno) === JSON.stringify({ 2024: 2, 2025: 8, 2026: 30, 2027: 30 }), JSON.stringify(anni.perAnno));
  await p.click('#corpoAssenze .card-assenza[data-id] .card-assenza-compact');
  ok('scheda Congedo ordinario aperta: rimasti per anno 2024 · 2025 · 2026', await p.evaluate(() => { const t = document.querySelector('#corpoAssenze .card-assenza-aperta .congedo-anni')?.innerText.replace(/\s+/g, ' ') || ''; return /2024 2 gg/.test(t) && /2025 8 gg/.test(t) && /2026 30 gg/.test(t); }), await p.evaluate(() => document.querySelector('#corpoAssenze .card-assenza-aperta')?.innerText.replace(/\s+/g, ' ').slice(0, 200)));
  await p.click('#corpoAssenze .card-assenza[data-id] .card-assenza-compact');
  await p.click('#saldiPartenzaBox [data-apri-saldi]');
  ok('"Correggi" riapre i numeri per anno (a oggi, senza il congedo del 21 che verrà)', await p.evaluate(() => el('saldoCongedo2026').value === '30' && el('saldoCongedo2025').value === '8' && el('saldoCongedo2024').value === '3' && el('saldoRecuperoRiposo').value === '2'));
  await p.click('#btnChiudiSaldiPartenza');
  ok('saldi salvati col formato di prima (totale 45, di cui 8 dell\'anno scorso): diventano 2026: 37 e 2025: 8', await p.evaluate(() => { const prima = localStorage.getItem('simCedolino_saldiPartenza_v1'); localStorage.setItem('simCedolino_saldiPartenza_v1', JSON.stringify({ data: '2026-10-09', congedo: 45, congedoVecchi: 8, recuperoRiposo: 0, recuperoFestivo: 0, riposoCompensativoOre: 0 })); const a = saldiPartenza().congedoAnni; localStorage.setItem('simCedolino_saldiPartenza_v1', prima); return a[2026] === 37 && a[2025] === 8; }));
  await p.evaluate(() => { AppState.turni['2026-10-05'] = window.__originali.a; AppState.turni['2026-10-21'] = window.__originali.b; salvaTurniStorage(); });
  ok('i saldi di partenza finiscono nel backup', await p.evaluate(() => JSON.stringify(costruisciDatiBackup()).includes('saldiPartenza')));
  ok('tutte le assenze in un elenco sempre aperto, quelle a zero in fondo; «＋ Assenza» in alto e «＋» in fondo', ass.nomi.some(n => n.includes('Riposo festivo')) && ass.nomi.findIndex(n => n.includes('Riposo festivo')) > ass.nomi.findIndex(n => n.includes('Congedo straordinario')) && ass.nuova === '＋ Assenza' && ass.aggiungi, JSON.stringify(ass.nomi));
  await p.click('.card-assenza[data-id] .card-assenza-compact');
  ok('tocco su una scheda: si apre il dettaglio a tutta larghezza', await p.evaluate(() => { const c = document.querySelector('#corpoAssenze .card-assenza-aperta'); return !!c && c.getBoundingClientRect().width > document.getElementById('corpoAssenze').getBoundingClientRect().width - 24 && !!c.querySelector('.card-assenza-edit').offsetParent; }));
  await p.click('#tabAltro');
  await p.click('#settingsAnagrafica');
  await p.click('[data-passo="campoAnni"][data-delta="1"]');
  await p.selectOption('#campoRegione', 'Toscana');
  const an = await p.evaluate(() => ({ salvata: JSON.parse(localStorage.getItem('simCedolino_anagrafica_v1')), testata: document.querySelector('.testata-anagrafica').innerText, ancoraQui: !document.getElementById('vistaAnagrafica').hidden }));
  ok('Anagrafica: si salva da sola (anni +1, regione) senza uscire dalla pagina', an.salvata.anni == 1 && an.salvata.regione === 'Toscana' && an.ancoraQui, JSON.stringify(an.salvata));
  ok('testata: qualifica, parametro e regione', /Assistente Capo/.test(an.testata) && /116,50/.test(an.testata) && /Toscana/.test(an.testata), an.testata);
  await p.click('#btnChiudiAnagrafica');
  await p.evaluate(() => { const v = AppState.assenze.find(a => a.nome === 'Congedo ordinario'); AppState.turni['2026-10-20'] = { data: '2026-10-20', assenzaTipo: v.id }; salvaTurniStorage(); });
  await p.click('#tabTurni'); await p.click('#settingsSequenza');
  ok('la sequenza si apre a pagina intera', await p.evaluate(() => !document.getElementById('vistaSequenza').hidden && document.getElementById('vistaAssenze').hidden));
  await p.locator('[data-modifica-pattern="pattern_quinta5"]').click();
  await p.locator('#sceltaFaseSequenza [data-fase="3"]').click();
  const etichetta = await p.locator('#btnGeneraEditorPatternV2').innerText();
  ok('pulsante: "Genera 92 giorni · fino al 08/01/2027"', etichetta === 'Genera 92 giorni · fino al 08/01/2027', etichetta);
  ok('anteprima: il 20 (ferie) resta tratteggiato', await p.evaluate(() => [...document.querySelectorAll('#anteprimaSeqGriglia .g-resta em')].map(e => e.textContent).join() === '20'));
  await p.click('#btnGeneraEditorPatternV2');
  const r = await p.evaluate(() => ({ g9: AppState.turni['2026-10-09'].modelloId, g10: !!AppState.turni['2026-10-10'].riposo, g11: AppState.turni['2026-10-11'].modelloId, g20: !!AppState.turni['2026-10-20'].assenzaTipo, g21: AppState.turni['2026-10-21'].modelloId, gen8: !!AppState.turni['2027-01-08']?.riposo, gen9: !!AppState.turni['2027-01-09'] }));
  ok('"Quel giorno fai: Notte": 9/10 Notte, 10 Riposo, 11 Sera', r.g9 === 'notte' && r.g10 && r.g11 === 'sera');
  ok('le ferie del 20 restano, il 21 continua il ciclo; si ferma l\'8 gennaio', r.g20 && r.g21 === 'sera' && r.gen8 && !r.gen9, JSON.stringify(r));
  await p.click('#tabTurni');
  ok('in Turni: "In uso: Turno in quinta · fino al 08/01/2027"', await p.evaluate(() => document.getElementById('statoSequenzaTurni').textContent === 'In uso: Turno in quinta · fino al 08/01/2027'));
  await p.click('#settingsSequenza');
  await p.click('[data-continua-pattern="pattern_quinta5"]');
  const c = await p.evaluate(() => ({ da: document.getElementById('campoEditorPatternDataInizio').value, fase: document.querySelector('#sceltaFaseSequenza .attivo').textContent }));
  ok('"Continua": riparte dal 9 gennaio con Sera (dopo il Riposo dell\'8: il ciclo non si sfasa)', c.da === '2027-01-09' && c.fase === 'Sera', JSON.stringify(c));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Modifica il giorno, Tabelle, avvisi');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'moderno' });
  await p.evaluate(() => { giornoSelezionato = '2026-10-01'; renderCalendario(); });
  await p.click('#btnModificaGiornoSelezionatoV2');
  const e = await p.evaluate(() => { const r = document.getElementById('pannelloTurno').getBoundingClientRect(); return { pieno: !document.getElementById('pannelloTurno').hidden && r.top <= 1 && r.height >= innerHeight - 1, sotto: document.getElementById('sottotitoloModaleTurno').textContent, tipo: document.querySelector('#sceltaTipoGiorno .attivo')?.dataset.tipoGiorno }; });
  ok('"Modifica il giorno" a pagina intera, con il turno in alto (Sera · 19:00 – 01:00)', e.pieno && e.tipo === 'turno' && e.sotto === 'Sera · 19:00 – 01:00', JSON.stringify(e));
  await p.click('[data-modello-giorno="notte"]');
  await p.click('[data-indennita-giorno="campoReperibilita"]');
  ok('straordinario chiuso in una riga "＋ Aggiungi" quando il giorno non ne ha', await p.evaluate(() => !el('btnApriStraordinario').hidden && el('riquadroStraordinarioGiorno').hidden));
  await p.click('#btnApriStraordinario');
  await p.click('[data-passo-ore="campoStrOre1"][data-delta="0.5"]');
  await p.click('[data-passo-ore="campoStrOre1"][data-delta="0.5"]');
  await p.click('#bloccoStrPrimo [data-valore="dopo"]');
  await p.click('#btnSalvaTurnoTesta');
  ok('riaprendo un giorno con straordinario, la sezione è già aperta', await p.evaluate(() => { apriModaleTurno('2026-10-01'); const ok = el('btnApriStraordinario').hidden && !el('riquadroStraordinarioGiorno').hidden; el('pannelloTurno').hidden = true; return ok; }));
  const t = await p.evaluate(() => AppState.turni['2026-10-01']);
  ok('salvato: Notte 01–07, reperibilità, 1 h di straordinario dopo (07–08)', t.oraInizio === '01:00' && t.oraFine === '07:00' && t.modelloId === 'notte' && t.reperibilita && t.straordinarioPrimaInizio === '07:00' && t.straordinarioPrimaFine === '08:00', JSON.stringify(t));
  await p.click('#btnModificaGiornoSelezionatoV2');
  // v3.8.45: Riposo non è più una scheda in alto ma un pulsante accanto a Sera, Pom., Matt., Notte.
  await p.click('#sceltaModelloGiorno [data-modello-giorno="riposo"]');
  const rv = await p.evaluate(() => ({ schede: [...document.querySelectorAll('#sceltaTipoGiorno [data-tipo-giorno]')].map(b => b.dataset.tipoGiorno).join(), attivo: document.querySelector('#sceltaModelloGiorno [data-modello-giorno="riposo"]').classList.contains('attivo'), orariNascosti: el('campiOrario').style.display === 'none', testo: !el('testoRiposoGiorno').hidden, pulsantiVisibili: !el('sceltaTurnoGiorno').hidden, schedaTurno: document.querySelector('[data-tipo-giorno="turno"]').classList.contains('attivo') }));
  ok('Riposo tra i pulsanti dei turni: in alto solo Turno e Assenza; toccato, si accende e nasconde orari e indennità', rv.schede === 'turno,assenza' && rv.attivo && rv.orariNascosti && rv.testo && rv.pulsantiVisibili && rv.schedaTurno, JSON.stringify(rv));
  await p.click('#btnSalvaTurno');
  ok('"Riposo" salva il giorno come riposo', await p.evaluate(() => AppState.turni['2026-10-01'].riposo === true));
  const dr = await p.evaluate(() => { apriModaleTurno('2026-10-01'); document.querySelector('#sceltaModelloGiorno [data-modello-giorno="mattina"]').click(); const t = leggiTurnoDalModale(); const vis = el('campiOrario').style.display !== 'none'; el('pannelloTurno').hidden = true; return { riposo: t.riposo, orario: t.oraInizio + '-' + t.oraFine, mod: t.modelloId, rep: t.reperibilita, vis }; });
  ok('da Riposo, toccando «Matt.» torna turno Mattino 07–13 con gli orari in vista', !dr.riposo && dr.orario === '07:00-13:00' && dr.mod === 'mattina' && !dr.rep && dr.vis, JSON.stringify(dr));
  await p.click('#btnModificaGiornoSelezionatoV2');
  await p.click('[data-tipo-giorno="assenza"]');
  const idCO = await p.evaluate(() => AppState.assenze.find(a => a.nome === 'Congedo ordinario').id);
  ok('"Assenza": elenco da toccare con quanto resta (Congedo ordinario 30 / 30 gg)', await p.evaluate(id => /30\s*\/ 30 gg/.test(document.querySelector(`[data-assenza-giorno="${id}"]`).innerText), idCO));
  await p.click(`[data-assenza-giorno="${idCO}"]`);
  await p.click('#btnSalvaTurno');
  ok('l\'assenza toccata viene salvata', await p.evaluate(id => AppState.turni['2026-10-01'].assenzaTipo === id && !AppState.turni['2026-10-01'].riposo, idCO));
  ok('l\'avviso sta solo nel Calendario', await p.evaluate(() => !!document.querySelector('#vistaTurni #appAlerts')));
  await p.click('#tabAltro'); await apriImpostazioniAltro(p); await p.click('#settingsTabelle');
  await p.click('#toggleTabelleAvanzate');
  ok('Tabelle: niente più valore in euro del buono pasto', await p.evaluate(() => !document.querySelector('input[data-t="buonoPastoValore"]')));
  ok('Tabelle: numeri in formato italiano (es. 22.775,75) e nessun valore risulta modificato solo perché arrotondato', await p.evaluate(() => { const i = [...document.querySelectorAll('input[data-t^="stipendiAnniAttuale"], input[data-t^="stipendiAnnuiAttuale"]')][0]; return !!i && /^\d{1,3}(\.\d{3})*(,\d+)?$/.test(i.value) && i.value.includes('.') && !document.querySelector('[data-table-row].mod'); }), await p.evaluate(() => document.querySelector('input[data-t^="stipendiAnnuiAttuale"]')?.value));
  await p.evaluate(() => { const i = document.querySelector('input[data-t="reperibilitaGiornaliera"]'); i.value = '18'; i.dispatchEvent(new Event('change', { bubbles: true })); });
  ok('Tabelle: si salvano da sole (reperibilità 18 €)', await p.evaluate(() => JSON.parse(localStorage.getItem('simCedolino_tabelle_v1') || '{}').modifiche.reperibilitaGiornaliera === 18 && /Salvato/.test(document.getElementById('statoSalvataggioTabelle').textContent)));
  ok('Tabelle: il valore cambiato si vede (blu, ↺) e il gruppo dice "1 modificata"', await p.evaluate(() => { const r = document.querySelector('input[data-t="reperibilitaGiornaliera"]'); r.dispatchEvent(new Event('input', { bubbles: true })); const riga = r.closest('[data-table-row]'); return riga.classList.contains('mod') && riga.closest('.gruppo-tabelle-v5').querySelector('.conta-mod-v5').textContent === '1 modificata' && !document.querySelector('.tabella-notice-v17') && el('contaFiltroModificate').textContent === '1'; }));
  await p.click('#filtroModificateTabelle');
  ok('"Solo modificate" mostra solo la reperibilità, col suo gruppo aperto', await p.evaluate(() => [...document.querySelectorAll('[data-table-row]')].filter(r => r.offsetParent).map(r => r.querySelector('input').dataset.t).join() === 'reperibilitaGiornaliera'));
  await p.click('[data-reset-table="reperibilitaGiornaliera"]');
  ok('↺ riporta il valore ufficiale', await p.evaluate(() => !document.querySelector('[data-table-row].mod') && JSON.parse(localStorage.getItem('simCedolino_tabelle_v1') || '{}').modifiche?.reperibilitaGiornaliera === undefined));
  await p.click('#toggleTabelleAvanzate');
  await p.click('#btnControllaTabelle');
  ok('"Controlla aggiornamenti" risponde anche con "Modifica i valori a mano" spento', await p.waitForFunction(() => document.querySelector('#toastContainer .toast-v20'), null, { timeout: 9000 }).then(() => true, () => false));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Anagrafica completa e quota sindacale');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.click('#tabReport');
  ok('Report: "Completa i tuoi dati" solo con gli anni di servizio (reddito facoltativo, comunale 0,8%)', await p.evaluate(() => !el('avvisoReportMancanti').hidden && /Da inserire: anni di servizio\./.test(el('avvisoReportMancanti').textContent)), await p.evaluate(() => el('avvisoReportMancanti').textContent));
  await p.click('[data-completa-anagrafica]');
  ok('"Completa" apre l\'Anagrafica con "Manca 1 dato", la riga "da inserire" e 0,8% già scritto', await p.evaluate(() => !!el('sezioneAnagrafica').offsetParent && /Manca 1 dato/.test(el('avvisoAnagraficaMancanti').textContent) && document.querySelectorAll('#sezioneAnagrafica .da-inserire-v5').length === 1 && el('campoAddComunale').value === '0,8'));
  const nettoPrima = await p.evaluate(() => generaCedolino(2026, 9).sindacato);
  await p.fill('#campoAnni', '18'); await p.dispatchEvent('#campoAnni', 'change');
  await p.fill('#campoAddComunale', '0.5'); await p.dispatchEvent('#campoAddComunale', 'change');
  await p.fill('#campoRedditoAnnoPrec', '37.533'); await p.dispatchEvent('#campoRedditoAnnoPrec', 'change');
  ok('inseriti anni, addizionale e reddito: l\'avviso sparisce e l\'addizionale comunale entra nel calcolo', await p.evaluate(() => el('avvisoAnagraficaMancanti').hidden && AppState.anagrafica.addComunale === 0.5 && generaCedolino(2026, 9).aliqComunale === 0.5));
  ok('sindacato Sì: compare la quota mensile, già con il valore delle tabelle', await p.evaluate(() => !el('rigaQuotaSindacale').hidden && leggiNumeroItaliano(el('campoQuotaSindacale').value) === AppState.tabelle.sindacatoMensile));
  await p.fill('#campoQuotaSindacale', '12'); await p.dispatchEvent('#campoQuotaSindacale', 'change');
  ok('Anagrafica: numeri in formato italiano (37.533 € e 0,5%)', await p.evaluate(() => el('campoRedditoAnnoPrec').value === '37.533' && el('campoAddComunale').value === '0,5' && AppState.anagrafica.redditoAnnoPrecedente === 37533));
  ok('quota sindacale 12 €: entra nel cedolino al posto di quella delle tabelle', await p.evaluate(([prima]) => AppState.anagrafica.quotaSindacale === 12 && Math.abs(generaCedolino(2026, 9).sindacato - (prima - AppState.tabelle.sindacatoMensile + 12)) < 0.01, [nettoPrima]));
  await p.selectOption('#campoSindacato', 'no');
  ok('sindacato No: la quota sparisce e non si paga', await p.evaluate(() => el('rigaQuotaSindacale').hidden && generaCedolino(2026, 9).sindacato === 0));
  ok('Tabelle: niente più quota sindacale (sta in Anagrafica)', await p.evaluate(() => { mostraScheda('tabelle'); return true; }) && await p.evaluate(() => { const t = el('toggleTabelleAvanzate'); t.checked = true; t.dispatchEvent(new Event('change')); return !document.querySelector('input[data-t="sindacatoMensile"]'); }));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Netto come il cedolino NoiPA (febbraio e luglio 2026)');
{
  const { p, ctx, errori } = await apri({ turni: {} });
  const c = await p.evaluate(() => {
    AppState.anagrafica = { qualifica: 'Assistente Capo Coordinatore', regione: 'Piemonte', anni: '22', coniugeACarico: 'si', figliOver21: 0, sindacato: 'si', quotaSindacale: 9.77, addComunale: 0.8, addComunaleConfermata: true, redditoAnnoPrecedente: 37533, addRegionaleAnnoPrecedente: 782 };
    const g = generaCedolino(2026, 6), f = g.comp.fisse;
    return { vacanza: f.vacanzaContrattuale, fisse: g.comp.totaleFisse, contributi: g.contributi, lav: g.detrazioniLavoro, fam: g.detrazioniFamiliari, reg: g.addRegionale, com: g.addComunale, sind: g.sindacato, gen: generaCedolino(2026, 0).addizionali };
  });
  ok('vacanza contrattuale automatica 19,79 € (1% di 1.979,44)', c.vacanza === 19.79, JSON.stringify(c));
  ok('contributi sulle voci fisse come il cedolino di luglio (2.905,25 € → 336,21 €)', Math.abs(c.contributi - 336.21) < 0.02, String(c.contributi));
  ok('detrazioni sul reddito dell\'anno scorso: lavoratore 116 €, coniuge 58 € (come da febbraio)', c.lav === 116 && c.fam === 58, `${c.lav} + ${c.fam}`);
  ok('addizionale regionale dalla CU: 782 € in 9 rate (≈ 86,90 €), niente a gennaio', Math.abs(c.reg - 86.89) < 0.02 && c.gen === 0, String(c.reg));
  ok('senza la cifra della CU: Piemonte con le aliquote 2025 sul reddito 2025 = 782 € (come la CU)', await p.evaluate(() => Math.abs(addizionaleRegionaleAnnua('Piemonte', 37533, 2025) - 782.06) < 0.02 && addizionaleRegionaleAnnua('Piemonte', 37533, 2026) > 900));
  ok('regole regionali: Valle d\'Aosta esente fino a 15.000 €, Lazio 1,73% su tutto fino a 28.000 €, FVG 1,23% su tutto oltre 15.000 €', await p.evaluate(() => addizionaleRegionaleAnnua('Valle d\'Aosta', 14000, 2026) === 0 && addizionaleRegionaleAnnua('Lazio', 20000, 2026) === 346 && addizionaleRegionaleAnnua('Friuli Venezia Giulia', 20000, 2026) === 246));
  ok('addizionale comunale 0,8% di 37.533 € in 9 rate (≈ 33 €)', Math.abs(c.com - 33.36) < 0.02, String(c.com));
  ok('sindacato 9,77 € (niente fondo assistenza)', c.sind === 9.77);
  ok('niente indennità di rischio', await p.evaluate(() => { AppState.turni['2026-10-05'] = { data: '2026-10-05', oraInizio: '07:00', oraFine: '13:00', servizioEsterno: true }; return !('indRischio' in calcolaCompetenze(2026, 9).accessorie); }));
  ok('reddito di due anni fa: da giugno chiede la nuova CU', await p.evaluate(() => { AppState.anagrafica.redditoAnnoPrecedenteAnno = 2024; const m = datiAnagraficaMancanti(); AppState.anagrafica.redditoAnnoPrecedenteAnno = 2025; return m.some(x => /reddito 2025 \(nuova CU\)/.test(x)) && !datiAnagraficaMancanti().length; }));
  ok('figli over 21: 950 € × (95.000 − reddito) / 95.000', await p.evaluate(() => Math.abs(detrazioneFigliOver21Annua(37533, 1) - 950 * (95000 - 37533) / 95000) < 0.01 && Math.abs(detrazioneFigliOver21Annua(37533, 2) - 2 * 950 * (110000 - 37533) / 110000) < 0.01));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Riposo compensativo, colori delle assenze, cambio turno');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  const rc = () => p.evaluate(() => saldoAssenza(AppState.assenze.find(x => x.nome === 'Riposo compensativo')).spettanti);
  await p.evaluate(() => salvaSaldiPartenza({ congedoAnni: { 2026: 20 }, recuperoRiposo: 0, recuperoFestivo: 0, riposoCompensativoOre: 6 }));
  const prima = await rc();
  await p.clock.runFor(2000);
  await p.evaluate(() => { const iso = '2026-10-05'; const t = { data: iso, oraInizio: '07:00', oraFine: '13:00', straordinarioDopoInizio: '13:00', straordinarioDopoFine: '15:00', compensaStraordinario: true }; AppState.turni[iso] = segnaQuandoNuovo(t, AppState.turni[iso]); salvaTurniStorage(); });
  ok('straordinario a riposo compensativo segnato dopo i saldi su un giorno passato: le ore si aggiungono', (await rc()) === prima + 2, `${prima} → ${await rc()}`);
  ok('assenze: ogni voce ha un colore suo (nessun colore ripetuto)', await p.evaluate(() => { const c = AppState.assenze.filter(a => !a.personalizzata).map(coloreAnelloAssenza); return new Set(c).size === c.length; }));
  await p.click('#tabAssenze');
  ok('assenze a 0 / 0: anello grigio pieno', await p.evaluate(() => { const r = [...document.querySelectorAll('#corpoAssenze .card-assenza-compact')].find(x => /Riposo festivo/.test(x.textContent)); const c = r && r.querySelector('.saldo-anello-pieno'); return !!c && c.getAttribute('stroke') === COLORE_ASSENZA_VUOTA && c.getAttribute('stroke-opacity') !== '0'; }));
  await p.evaluate(() => { AppState.turni['2026-10-20'] = { data: '2026-10-20', oraInizio: '07:00', oraFine: '13:00', cambioTurno: true }; salvaTurniStorage(); renderCalendario(); });
  await p.click('#tabReport');
  ok('Report: cambio turno del mese e dell\'anno con quanto varrà a luglio', await p.evaluate(() => /Cambio turno: 1 a ottobre, 1 nel 2026 · 10,00 € a luglio 2027/.test(document.querySelector('.mese-cambio-v5')?.textContent || '')), await p.evaluate(() => document.querySelector('.mese-cambio-v5')?.textContent));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Primo avvio, promemoria del turno, widget, esporta calendario');
{
  // Installazione nuova: niente anagrafica, niente turni → si apre la guida. Premium acceso solo qui (senza service worker, che salterebbe la modifica).
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Europe/Rome', serviceWorkers: 'block' });
  await ctx.route('**/js/pro.js', async r => { const resp = await r.fetch(); await r.fulfill({ response: resp, body: (await resp.text()).replace('const PREMIUM_ACCESO = false;', 'const PREMIUM_ACCESO = true;') }); });
  const p = await ctx.newPage();
  const errori = []; p.on('pageerror', e => errori.push(e.message));
  await p.clock.setFixedTime(new Date('2026-10-09T10:00:00+02:00'));
  await p.goto(URL_APP); await p.waitForFunction(() => typeof renderCalendario === 'function' && document.querySelector('.giorno-cella'));
  ok('installazione nuova: si apre il primo avvio guidato', await p.evaluate(() => !document.getElementById('overlayBenvenuto').hidden));
  await p.selectOption('#benvenutoQualifica', 'Sovrintendente');
  await p.fill('#benvenutoAddComunale', '0.6');
  await p.click('[data-seg-benvenuto="sindacato"] [data-valore="si"]');
  ok('primo avvio: sindacato Sì mostra la quota mensile già compilata', await p.evaluate(() => !el('benvenutoRigaQuota').hidden && leggiNumeroItaliano(el('benvenutoQuotaSindacale').value) > 0));
  await p.fill('#benvenutoQuotaSindacale', '10');
  await p.fill('#benvenutoReddito', '36000');
  await p.click('[data-passo-benvenuto-figli="1"]');
  await p.click('#btnBenvenutoAvanti');
  ok('primo avvio: salvati addizionale comunale, figli, sindacato e quota', await p.evaluate(() => { const a = AppState.anagrafica; return a.addComunale === 0.6 && a.redditoAnnoPrecedente === 36000 && a.figliOver21 === 1 && a.sindacato === 'si' && a.quotaSindacale === 10 && a.coniugeACarico === 'no'; }), await p.evaluate(() => JSON.stringify(AppState.anagrafica)));
  await p.click('[data-benvenuto-pattern="pattern_quinta5"]');
  await p.click('[data-benvenuto-fase="1"]');
  ok('guida: anteprima della settimana che parte da Pom. oggi', await p.evaluate(() => { const s = [...document.querySelectorAll('#benvenutoSettimana span')].map(x => x.textContent); return s.length === 7 && s[0] === 'P' && s[1] === 'M' && document.getElementById('btnBenvenutoAvanti').textContent === 'Crea i turni'; }));
  await p.click('#btnBenvenutoAvanti');
  ok('guida passo 3: "Quanto ti resta?" con congedo (30 proposti), recuperi e riposo compensativo', await p.evaluate(() => !document.querySelector('[data-passo-benvenuto="3"]').hidden && el('benvenutoSaldoCongedo2026').value === '30' && !!el('benvenutoSaldoCongedo2024') && !!el('benvenutoSaldoRecuperoRiposo') && !!el('benvenutoSaldoRiposoCompensativo')));
  await p.fill('#benvenutoSaldoCongedo2026', '35');
  await p.click('#btnBenvenutoAvanti');
  ok('guida: saldi di partenza salvati (35 giorni)', await p.evaluate(() => JSON.parse(localStorage.getItem('simCedolino_saldiPartenza_v1') || '{}').congedo === 35));
  ok('guida passo 4: tema e avvisi, promemoria e widget spenti', await p.evaluate(() => !document.querySelector('[data-passo-benvenuto="4"]').hidden && !el('benvenutoPromemoria').checked && !el('benvenutoWidget').checked && document.querySelector('[data-benvenuto-tema="auto"]').classList.contains('attivo')));
  await p.click('#btnBenvenutoAvanti');
  ok('guida passo 5: riepilogo con profilo e giorni inseriti', await p.evaluate(() => /Sovrintendente/.test(el('benvenutoRiepilogo').textContent) && /92 giorni nel calendario/.test(el('benvenutoRiepilogo').textContent) && document.getElementById('btnBenvenutoAvanti').textContent === 'Vai al calendario'));
  await p.click('#btnBenvenutoAvanti');
  const b = await p.evaluate(() => ({ q: AppState.anagrafica.qualifica, oggi: AppState.turni['2026-10-09']?.modelloId, n: Object.keys(AppState.turni).length, chiuso: document.getElementById('overlayBenvenuto').hidden }));
  ok('guida: anagrafica salvata, "Oggi fai: Pom." e 3 mesi di turni', b.q === 'Sovrintendente' && b.oggi === 'pomeriggio' && b.n === 92 && b.chiuso, JSON.stringify(b));
  await p.reload(); await p.waitForFunction(() => document.querySelector('.giorno-cella'));
  ok('la guida non si riapre', await p.evaluate(() => document.getElementById('overlayBenvenuto').hidden));
  // Promemoria del turno e widget: spenti all'inizio.
  const spenti = await p.evaluate(() => ({ prom: impostazioniPromemoriaTurno().attivo, lista: promemoriaTurnoDaProgrammare().length, widget: datiWidget().attivo }));
  ok('promemoria del turno e widget partono spenti', spenti.prom === false && spenti.lista === 0 && spenti.widget === false, JSON.stringify(spenti));
  await p.click('#tabAltro');
  // v3.9: installazione nuova senza Pro: accendere il promemoria apre la pagina Pro e resta spento.
  ok('senza Pro: etichetta PRO su promemoria e widget, niente regalo per le installazioni nuove', await p.evaluate(() => !proAttivo() && localStorage.getItem('simCedolino_proRegalo_v1') === '0' && !!document.querySelector('#campoPromemoriaTurno').closest('.riga-strumento-turni').querySelector('.badge-pro')));
  await apriImpostazioniAltro(p); await p.click('#campoPromemoriaTurno');
  ok('senza Pro: il promemoria non si accende e si apre la pagina Pro (3,99 €)', await p.evaluate(() => !el('campoPromemoriaTurno').checked && !el('overlayPro').hidden && /3,99/.test(el('btnAcquistaPro').textContent)));
  await p.click('#btnChiudiPro');
  await p.evaluate(() => { localStorage.setItem('simCedolino_proAttivo_v1', '1'); aggiornaInterfacciaPro(); });
  ok('con la Pro: niente più etichette PRO', await p.evaluate(() => proAttivo() && !document.querySelector('.badge-pro') && el('overlayPro').hidden));
  await apriImpostazioniAltro(p); await p.click('#campoPromemoriaTurno');
  const prom = await p.evaluate(() => promemoriaTurnoDaProgrammare()[0]);
  ok('acceso: «Prossimo turno: Mattino — Domani alle 07:00 · fino alle 13:00» il giorno prima alle 20:00', prom.title === 'Prossimo turno: Mattino' && prom.body === 'Domani alle 07:00 · fino alle 13:00' && new Date(prom.quando).toISOString() === '2026-10-09T18:00:00.000Z', JSON.stringify(prom));
  // v3.8.53: la Notte (dopo mezzanotte) è «Stanotte alle 01:00», e i promemoria passano dal modulo nativo degli avvisi (puntuale anche di notte).
  const pn = await p.evaluate(async () => {
    const lista = promemoriaTurnoDaProgrammare(); const notte = lista.find(x => /01:00/.test(x.body));
    const chiamate = { programma: [], annulla: [], cancelCapacitor: 0 };
    const vecchio = window.Capacitor;
    localStorage.setItem('turni_promemoria_turno_ids', JSON.stringify([ID_BASE_PROMEMORIA_TURNO + 1]));
    window.Capacitor = { isNativePlatform: () => true, Plugins: {
      LocalNotifications: { cancel: async () => { chiamate.cancelCapacitor++; }, checkPermissions: async () => ({ display: 'granted' }), schedule: async () => { throw new Error('non deve usare Capacitor'); }, createChannel: async () => {} },
      AvvisoEvento: { programma: async o => { chiamate.programma.push(o); }, annulla: async o => { chiamate.annulla.push(o.id); } } } };
    let prog2 = -1, prog3 = -1, prog4 = -1, cancel2 = -1;
    try{
      await riprogrammaPromemoriaTurni();
      const prima = chiamate.programma.length, cancPrima = chiamate.cancelCapacitor;
      // v3.8.55: secondo salvataggio senza modifiche → nessun avviso rifatto; un turno cambiato → solo quello; all'apertura → tutti.
      await riprogrammaPromemoriaTurni(); prog2 = chiamate.programma.length - prima; cancel2 = chiamate.cancelCapacitor - cancPrima;
      const k = Object.keys(AppState.turni).filter(iso => iso > dataISO(new Date()) && AppState.turni[iso].oraInizio && !AppState.turni[iso].riposo).sort()[2];
      const salvato = AppState.turni[k].oraInizio; AppState.turni[k].oraInizio = '06:30';
      const p3 = chiamate.programma.length; await riprogrammaPromemoriaTurni(); prog3 = chiamate.programma.length - p3;
      AppState.turni[k].oraInizio = salvato;
      const p4 = chiamate.programma.length; await riprogrammaPromemoriaTurni(true); prog4 = chiamate.programma.length - p4;
    } finally { window.Capacitor = vecchio; }
    const primoGiro = lista.length;
    return { titolo: notte && (notte.title + ' | ' + notte.body), n: lista.length, prog: chiamate.programma.slice(0, primoGiro).length, durata0: chiamate.programma.every(o => o.durataSec === 0 && o.quandoMs > 0), annullaVecchio: chiamate.annulla.includes(ID_BASE_PROMEMORIA_TURNO + 1), cancel: chiamate.cancelCapacitor - Math.max(0, cancel2), prog2, prog3, prog4, cancel2 };
  });
  ok('promemoria: la Notte è «Stanotte alle 01:00: Notte»; programmati col modulo nativo (puntuale di notte), tolti i vecchi', pn.titolo === 'Prossimo turno: Notte | Stanotte alle 01:00 · fino alle 07:00' && pn.n > 0 && pn.prog === pn.n && pn.durata0 && pn.annullaVecchio && pn.cancel === 1, JSON.stringify(pn));
  ok('promemoria: dopo un salvataggio si rifanno solo gli avvisi cambiati (0 se niente cambia, 1 per un turno), all\'apertura tutti', pn.prog2 === 0 && pn.cancel2 === 0 && pn.prog3 === 1 && pn.prog4 === pn.n, JSON.stringify(pn));
  await apriImpostazioniAltro(p); await p.click('#campoWidget');
  const w = await p.evaluate(() => datiWidget());
  ok('widget acceso: oggi Pomeriggio 13:00 – 19:00', w.attivo && w.giorni['2026-10-09'].nome === 'Pomeriggio' && w.giorni['2026-10-09'].orario === '13:00 – 19:00', JSON.stringify(w.giorni['2026-10-09']));
  await p.click('#tabTurni'); await p.click('#btnApriEsportaCalendario');
  const ics = await p.evaluate(() => creaIcsTurni(false).testo);
  ok('file .ics: turni con orari di Roma, la Sera finisce il giorno dopo', /BEGIN:VCALENDAR/.test(ics) && /DTSTART;TZID=Europe\/Rome:20261009T130000/.test(ics) && /DTSTART;TZID=Europe\/Rome:20261013T190000\r\nDTEND;TZID=Europe\/Rome:20261014T010000/.test(ics) && !/SUMMARY:Riposo/.test(ics));
  ok('con "Includi riposi": i riposi come giornata intera', await p.evaluate(() => /DTSTART;VALUE=DATE:\d{8}\r\nDTEND;VALUE=DATE:\d{8}\r\nSUMMARY:Riposo/.test(creaIcsTurni(true).testo)));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Report');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.click('#tabReport');
  const r = await p.evaluate(() => ({ hero: document.getElementById('reportHero').innerText, atteso: euro(generaAccreditoConto(2026, 9).netto), mese: document.getElementById('reportMeseEtichetta').innerText, tiles: [...document.querySelectorAll('#meseTilesReport b')].map(b => b.innerText), cards: [...document.querySelectorAll('#contenitoreStatistiche .stat-riga-v5 span:nth-child(2), #contenitoreStatistiche .mese-tiles span')].map(s => s.innerText) }));
  ok('riquadro blu: accredito del mese visualizzato (ottobre)', r.mese === 'Ottobre 2026' && /a ottobre/.test(r.hero) && r.hero.includes(r.atteso));
  ok('importi con il punto delle migliaia', /^\d\.\d{3},\d{2} €$/.test(r.atteso));
  ok('"Il mese": turni e riposi', r.tiles[0] === '24' && r.tiles[1] === '6');
  const netti = await p.evaluate(() => ({ righe: [...document.querySelectorAll('[data-stat-corpo="netto"] .stat-v-row b')].map(b => b.innerText), set: euro(generaCedolino(2026, 8).netto), ott: euro(generaCedolino(2026, 9).netto), storico: Object.keys(AppState.storico || {}).length }));
  ok('netto di ogni mese con turni calcolato da solo (senza Genera cedolino)', netti.storico === 0 && netti.righe[8] === netti.set && netti.righe[9] === netti.ott && netti.righe[7] === '—', netti.righe.join(' '));
  ok('statistiche: niente righe a zero, ore sempre', !r.cards.includes('Missioni') && r.cards.includes('ore'), JSON.stringify(r.cards));
  ok('prossimo turno e riepilogo mese tolti', await p.evaluate(() => !document.getElementById('prossimoTurnoWidget').offsetParent && !document.getElementById('riepilogoTurniV45').offsetParent));
  ok('Report: cedolino e statistiche chiusi, si aprono dalla loro riga', await p.evaluate(() => el('sezioneCedolino').hidden && el('sezioneStatisticheGrafici').hidden));
  await p.click('[data-apri-report="cedolino"]');
  ok('toccando "Cedolino stimato" il cedolino si apre', await p.evaluate(() => !el('sezioneCedolino').hidden && el('sezioneStatisticheGrafici').hidden));
  await p.click('[data-apri-report="statistiche"]');
  ok('toccando "Statistiche dell\'anno" si aprono le statistiche', await p.evaluate(() => !el('sezioneStatisticheGrafici').hidden));
  await p.click('#btnGeneraCedolino');
  ok('Genera cedolino funziona', await p.evaluate(() => !document.getElementById('contenitoreCedolino').hidden));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Tutte le schede, tema chiaro e scuro');
for(const scuro of [false, true]){
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'moderno', scuro });
  for(const t of ['tabReport', 'tabTurni', 'tabAltro', 'tabCalendario']){ await p.click('#' + t); }
  await p.click('#tabAltro'); await p.click('#settingsAnagrafica');
  await p.click('#tabAltro'); await apriImpostazioniAltro(p); await p.click('#settingsTabelle');
  const sfondo = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  ok(`tema ${scuro ? 'scuro' : 'chiaro'}: sfondo ${sfondo}`, scuro ? sfondo === 'rgb(41, 45, 53)' : sfondo !== 'rgb(41, 45, 53)');
  ok(`tema ${scuro ? 'scuro' : 'chiaro'}: tutte le schede si aprono senza errori`, !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Scelta del tema (Automatico / Chiaro / Scuro)');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), stile: 'moderno' });
  const sfondo = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await p.click('#tabAltro');
  ok('"Tema e colore" chiuso all\'inizio, con il riassunto "Come il telefono · Blu"', await p.evaluate(() => el('opzioniTemaColore').hidden && el('riassuntoTemaColore').textContent === 'Come il telefono · Blu'));
  await apriImpostazioniAltro(p); await p.click('#rigaTemaColore');
  ok('pulsanti del tema visibili, "Auto" attivo', await p.evaluate(() => document.querySelector('.scelta-tema [data-tema="auto"]').classList.contains('attivo') && !!document.querySelector('.scelta-tema [data-tema="nero"]').offsetParent));
  await p.click('.scelta-tema [data-tema="grigio"]');
  ok('"Grigio" con il telefono in chiaro: sfondo grigio scuro', await sfondo() === 'rgb(41, 45, 53)');
  await p.reload();
  await p.waitForFunction(() => document.querySelector('.giorno-cella'));
  ok('"Grigio" resta dopo la riapertura', await sfondo() === 'rgb(41, 45, 53)' && await p.evaluate(() => document.documentElement.dataset.tema === 'scuro'));
  await p.emulateMedia({ colorScheme: 'dark' });
  await p.click('#tabAltro');
  await apriImpostazioniAltro(p); await p.click('#rigaTemaColore');
  await p.click('.scelta-tema [data-tema="chiaro"]');
  ok('"Chiaro" con il telefono in scuro: sfondo chiaro', await sfondo() !== 'rgb(41, 45, 53)');
  await p.click('.scelta-tema [data-tema="auto"]');
  ok('"Auto" segue il telefono (scuro)', await sfondo() === 'rgb(41, 45, 53)' && await p.evaluate(() => document.documentElement.getAttribute('data-tema') === 'scuro')); // v3.8.40: in Auto si scrive scuro/chiaro, così vale per tutte le schermate
  await p.click('.scelta-tema [data-tema="nero"]');
  ok('"Nero": sfondo quasi nero', await sfondo() === 'rgb(10, 12, 16)');
  await p.click('#tabCalendario');
  ok('v3.8.10: nel calendario non c\'è più il pulsante del tema (si cambia in Altro)', await p.evaluate(() => !document.getElementById('btnTemaVeloce').offsetParent));
  ok('alba e tramonto a Roma il 9 ottobre: circa 7:15 e 18:40', await p.evaluate(() => { const { alba, tramonto } = albaTramonto(new Date('2026-10-09T12:00:00+02:00')); const m = d => d.getUTCHours() * 60 + d.getUTCMinutes() + 120; return Math.abs(m(alba) - 435) < 15 && Math.abs(m(tramonto) - 1120) < 15; }));
  await p.click('#tabAltro');
  await p.click('.scelta-tema [data-tema="luce"]');
  ok('"Luce" senza sensore (web): alle 10 di mattina è chiaro, la sera scuro', await p.evaluate(() => document.documentElement.dataset.tema === 'chiaro' && statoLuce.fonte === 'sole' && scuroDalSole(new Date('2026-10-09T21:00:00+02:00'))));
  await p.evaluate(() => { statoLuce.fonte = 'sensore'; clearInterval(statoLuce.intervallo); gestisciLux(3); });
  ok('"Luce": al buio non cambia subito', await p.evaluate(() => document.documentElement.dataset.tema === 'chiaro'));
  await p.waitForTimeout(3400);
  ok('"Luce": dopo 3 secondi di buio passa allo scuro', await p.evaluate(() => document.documentElement.dataset.tema === 'scuro'));
  await p.evaluate(() => { gestisciLux(200); gestisciLux(3); });
  await p.waitForTimeout(3400);
  ok('"Luce": un lampo di luce (o il dito sul sensore) non fa scattare il tema', await p.evaluate(() => document.documentElement.dataset.tema === 'scuro'));
  await p.click('.scelta-tema [data-tema="grigio"]');
  ok('lasciando "Luce" il sensore si ferma', await p.evaluate(() => !statoLuce.attivo));
  ok('il vecchio "Scuro" salvato vale come Grigio', await p.evaluate(() => { TurniPSStorage.setItem(CHIAVE_TEMA, 'scuro'); applicaTema(); return temaScelto() === 'grigio' && getComputedStyle(document.body).backgroundColor === 'rgb(41, 45, 53)'; }));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Stampa / Esporta PDF nell\'app Android');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva(), nativo: true, scuro: true });
  await p.click('#tabReport');
  await p.click('[data-apri-report="cedolino"]');
  await p.click('#btnStampaCedolino');
  await p.waitForFunction(() => window.__log.some(x => x[0] === 'stampa'), null, { timeout: 3000 }).catch(() => {});
  const s = await p.evaluate(() => window.__log.find(x => x[0] === 'stampa'));
  ok('si apre la finestra di stampa di Android (non window.print)', !!s && s[1].titolo === 'Cedolino stimato' && s[3]);
  ok('durante la stampa il foglio è chiaro anche col tema scuro', !!s && s[2] === 'chiaro');
  await p.waitForTimeout(500);
  ok('chiusa la stampa, il tema torna come prima', await p.evaluate(() => document.documentElement.getAttribute('data-tema') === (temaAttualeScuro() ? 'scuro' : 'chiaro')));
  ok('barre di Android in tinta con l\'app (sfondo e icone)', await p.evaluate(() => { scegliTema('nero'); const b = window.__log.filter(x => x[0] === 'barre').pop(); return !!b && b[1].colore === '#0A0C10' && b[1].iconeChiare === true; }));
  ok('in Chiaro le barre diventano chiare con icone scure', await p.evaluate(() => { scegliTema('chiaro'); const b = window.__log.filter(x => x[0] === 'barre').pop(); return b[1].colore === '#ECEFEA' && b[1].iconeChiare === false; }));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Riquadro del giorno e assenze nel menu');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.evaluate(() => selezionaGiorno('2026-10-09'));
  const r = await p.evaluate(() => ({
    data: document.querySelector('.giorno-v3-data')?.textContent,
    nome: document.querySelector('.giorno-v3-nome')?.textContent,
    orario: document.querySelector('.giorno-v3-orario')?.textContent || '',
    link: document.getElementById('btnCancellaTurniMese').textContent
  }));
  ok('il riquadro dice giorno della settimana e nome del turno', r.data === 'Venerdì 9 ottobre' && !!r.nome && r.nome !== 'Nessun turno', JSON.stringify(r));
  ok('"Cancella i turni" dice il mese visualizzato', r.link === 'Cancella i turni di ottobre…', r.link);
  await p.evaluate(() => { giornoPerPopupV2 = '2026-10-09'; apriSelettoreModelliV2('assenze'); });
  const m = await p.evaluate(() => ({
    righe: document.querySelectorAll('#listaModelliAssenze .riga-assenza-giorno[data-assenza]').length,
    saldo: !!document.querySelector('#listaModelliAssenze .riga-assenza-giorno em small'),
    titoli: [...document.querySelectorAll('#listaModelliAssenze .titolo-menu-v2')].map(x => x.textContent).join('|'),
    chiuso: !!document.querySelector('#listaModelliAssenze details')
  }));
  ok('Assenze nel menu: elenco con quanto resta', m.righe > 3 && m.saldo, JSON.stringify(m));
  ok('voci a zero in "Altre assenze", sempre visibili (v3.8.14)', m.titoli === 'Le tue assenze|Altre assenze' && !m.chiuso, JSON.stringify(m));
  const co = await p.evaluate(() => AppState.assenze.find(a => a.nome === 'Congedo ordinario').id);
  await p.click(`#listaModelliAssenze [data-assenza="${co}"]`);
  ok('toccando un\'assenza si applica al giorno', await p.evaluate(id => AppState.turni['2026-10-09'].assenzaTipo === id, co));
  ok('il backup porta con sé promemoria del turno e widget', await p.evaluate(() => { TurniPSStorage.setItem(CHIAVE_PROMEMORIA_TURNO, JSON.stringify({ attivo: true, modo: 'prima', minuti: 30 })); TurniPSStorage.setItem(CHIAVE_WIDGET, '1'); const d = costruisciDatiBackup(); return JSON.parse(d.promemoriaTurno).minuti === 30 && d.widget === '1'; }));
  ok('i colori dei turni sono nel backup gratuito e non ci sono più pulsanti a pagamento', await p.evaluate(() => { AppState.coloriTurni = Object.assign({}, AppState.coloriTurni, { sera: '#123456' }); const d = costruisciDatiBackup(); return d.coloriTurni.sera === '#123456' && !document.getElementById('btnEsportaColoriTurni') && typeof esportaBackupColori === 'undefined'; }));
  ok('al primo avvio il calendario è Moderno e a colori', await p.evaluate(() => { localStorage.removeItem(CHIAVE_STILE_CALENDARIO); localStorage.removeItem(CHIAVE_CALENDARIO_A_COLORI); return calendarioModernoAttivo() && calendarioAColoriAttivo(); }));
  ok('il riquadro mostra l\'assenza', await p.evaluate(() => document.querySelector('.giorno-v3-nome').textContent === 'Congedo ordinario'));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Modificare ed eliminare un turno');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.evaluate(() => generaTurniDaCiclo({ sequenza: sequenzaDaPatternV2('pattern_quinta5'), dataInizioIso: '2026-10-01', numeroGiorni: 30, fase: 0, patternId: 'pattern_quinta5' }));
  await p.evaluate(() => { apriModificaModelloV2('sera'); el('campoModModelloInizio').value = '18:40'; el('campoModModelloFine').value = '00:15'; salvaModificaModelloV2(); });
  ok('cambiando l\'orario di un turno si chiede se aggiornare i giorni', await p.evaluate(() => !el('overlayAggiornaTurni').hidden && /18:40–00:15/.test(el('testoAggiornaTurni').textContent)));
  await p.evaluate(() => el('btnAggTurniFuturi').click());
  ok('"da oggi in poi": i giorni futuri prendono il nuovo orario, quelli passati no', await p.evaluate(() => AppState.turni['2026-10-11'].oraInizio === '18:40' && AppState.turni['2026-10-01'].oraInizio === '19:00' && AppState.modelliTurno[0].id === 'sera'));
  await p.evaluate(() => apriModificaModelloV2('sera'));
  ok('turno di base: niente "Elimina", c\'è "↺ Orario di base" se l\'orario è cambiato', await p.evaluate(() => el('btnEliminaModello').hidden && !el('btnOrarioBaseModello').hidden));
  await p.evaluate(() => el('btnOrarioBaseModello').click());
  ok('"↺ Orario di base" rimette 19:00–01:00 nei campi', await p.evaluate(() => el('campoModModelloInizio').value === '19:00' && el('campoModModelloFine').value === '01:00' && el('btnOrarioBaseModello').hidden));
  await p.evaluate(() => { document.querySelectorAll('.overlay').forEach(o => o.hidden = true); AppState.modelliTurno.push({ id: 'personalizzato_8', nome: 'Servizio', oraInizio: '09:00', oraFine: '15:00', sigla: 'SV' }); AppState.pattern[0].giorni[1].modelloId = 'personalizzato_8'; apriModificaModelloV2('personalizzato_8'); });
  ok('turno creato da te: "Elimina" c\'è', await p.evaluate(() => !el('btnEliminaModello').hidden));
  await p.evaluate(() => el('btnEliminaModello').click());
  ok('se è usato in una sequenza non si elimina (spiega perché)', await p.evaluate(() => AppState.modelliTurno.some(m => m.id === 'personalizzato_8') && /sequenza/.test(el('testoAvviso').textContent)));
  await p.evaluate(() => { AppState.pattern[0].giorni[1].modelloId = 'pomeriggio'; document.querySelectorAll('.overlay').forEach(o => o.hidden = true); AppState.modelliTurno.push({ id: 'personalizzato_9', nome: 'Scorta', oraInizio: '08:00', oraFine: '14:00', sigla: 'SC' }); AppState.turni['2026-10-02'].modelloId = 'personalizzato_9'; apriModificaModelloV2('personalizzato_9'); el('btnEliminaModello').click(); });
  ok('eliminare un turno chiede conferma e dice che i giorni restano', await p.evaluate(() => AppState.modelliTurno.some(m => m.id === 'personalizzato_9') && /restano/.test(el('testoAvviso').textContent)));
  await p.evaluate(() => el('btnConfermaAvviso').click());
  ok('confermato: il turno sparisce, il giorno resta con il suo orario', await p.evaluate(() => !AppState.modelliTurno.some(m => m.id === 'personalizzato_9') && AppState.turni['2026-10-02'].oraInizio && !AppState.turni['2026-10-02'].modelloId));
  // Situazione rimasta dalle versioni prima: "Sera" eliminato e ricreato con un altro id.
  await p.evaluate(() => {
    AppState.modelliTurno = AppState.modelliTurno.filter(m => m.id !== 'sera');
    AppState.modelliTurno.push({ id: 'personalizzato_1', nome: 'Sera', oraInizio: '18:40', oraFine: '00:15', sigla: 'SE' });
    salvaModelliTurnoStorage(); TurniPSStorage.setItem(CHIAVE_TURNI, JSON.stringify(AppState.turni));
  });
  await p.reload(); await p.waitForFunction(() => document.querySelector('.giorno-cella'));
  ok('"Sera" eliminato e ricreato torna il turno di base: primo in elenco, giorni e sequenza ricollegati', await p.evaluate(() => AppState.modelliTurno[0].id === 'sera' && AppState.modelliTurno[0].oraInizio === '18:40' && !AppState.modelliTurno.some(m => m.id === 'personalizzato_1') && AppState.turni['2026-10-01'].modelloId === 'sera' && AppState.pattern.find(x => x.id === 'pattern_quinta5').giorni[0].modelloId === 'sera'));
  ok('la sequenza genera di nuovo "Sera" e non riposo', await p.evaluate(() => { const s = sequenzaDaPatternV2('pattern_quinta5'); return s[0].tipo === 'personalizzato' && s[0].oraInizio === '18:40'; }));
  ok('nella scheda Turni "Sera" torna tra i turni usati', await p.evaluate(() => { renderModelliTabTurni(); return [...document.querySelectorAll('.turno-v4 strong, .tessera-turno strong, [data-modifica-modello]')].some(x => /Sera/.test(x.textContent)) && typeof turnoUsaModello === 'function' && turnoUsaModello(AppState.turni['2026-10-01'], AppState.modelliTurno.find(m => m.id === 'sera')); }));
  await p.evaluate(() => { document.querySelectorAll('.overlay').forEach(o => o.hidden = true); giornoSelezionato = '2026-10-11'; apriModaleTurno('2026-10-11'); });
  ok('Modifica il giorno con l\'orario del turno: nessuna nota', await p.evaluate(() => el('notaOrarioSoloGiorno').hidden));
  await p.evaluate(() => { el('campoOraFine').value = '02:30'; el('campoOraFine').dispatchEvent(new Event('input', { bubbles: true })); el('campoOraFine').dispatchEvent(new Event('change', { bubbles: true })); aggiornaEditorGiornoV3(); });
  ok('orario diverso: "Orario solo per questo giorno … scheda Turni"', await p.evaluate(() => !el('notaOrarioSoloGiorno').hidden && /solo per questo giorno/.test(el('notaOrarioSoloGiorno').textContent) && /Sera di solito/.test(el('notaOrarioSoloGiorno').textContent)));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Report: lordo, trattenute e netto');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  await p.evaluate(() => { AppState.turni['2026-10-02'].straordinarioDopoInizio = AppState.turni['2026-10-02'].oraFine; AppState.turni['2026-10-02'].straordinarioDopoFine = '23:00'; salvaTurniStorage(); });
  await p.click('#tabReport');
  const num = t => Number(String(t).replace(/[^0-9,−-]/g, '').replace('−', '-').replace(/\./g, '').replace(',', '.'));
  const hero = await p.evaluate(() => ({ cifra: document.querySelector('.report-hero-cifra').textContent, righe: [...document.querySelectorAll('#reportHero .report-hero-righe b')].map(b => b.textContent), tag: !!document.querySelector('.report-hero .tag-netto') }));
  const sommaHero = hero.righe.reduce((s, x) => s + num(x), 0);
  ok('riquadro in alto: stipendio + accessorie − tasse = netto, con etichetta "netto"', hero.tag && Math.abs(sommaHero - num(hero.cifra)) < 0.02, JSON.stringify(hero));
  const ced = await p.evaluate(() => { const l = [...document.querySelectorAll('#cedolinoRiassuntoV3 .ced-sintesi-v4 .ced-lista-v4')]; return { n: l.length, lordo: [...l[0].querySelectorAll('.ced-riga-v4 > b')].map(b => b.textContent), totL: l[0].querySelector('h3 b').textContent, tratt: [...l[1].querySelectorAll('.ced-riga-v4 > b')].map(b => b.textContent), totT: l[1].querySelector('h3 b').textContent, netto: document.querySelector('#cedolinoRiassuntoV3 .report-hero-cifra').textContent }; });
  const totL = num(ced.totL), totT = num(ced.totT);
  ok('cedolino: stipendio + indennità + straordinario = lordo', ced.n === 2 && Math.abs(ced.lordo.reduce((s, x) => s + num(x), 0) - totL) < 0.02, JSON.stringify(ced));
  ok('cedolino: le tasse sommano al totale e lordo − tasse = netto', Math.abs(ced.tratt.reduce((s, x) => s + num(x), 0) - totT) < 0.02 && Math.abs(totL + totT - num(ced.netto)) < 0.02 && totT < 0);
  ok('Report: i due netti spiegati (arriva sul conto / mese lavorato)', await p.evaluate(() => /Stipendio di settembre \+ indennità di agosto/.test(document.querySelector('.report-hero:not(.ced-hero-v4) .report-hero-spiega')?.textContent || '') && /lo stipendio arriva a novembre, le indennità a dicembre/.test(document.querySelector('.ced-hero-v4 .report-hero-spiega')?.textContent || '')));
  ok('cedolino: il netto è quello del calcolo', await p.evaluate(() => document.querySelector('#cedolinoRiassuntoV3 .report-hero-cifra').textContent === euro(generaCedolino(annoCorrente, meseCorrente).netto)));
  const mese = await p.evaluate(() => ({ righe: [...document.querySelectorAll('#meseDettaglioV3 .mese-ind-v3 b')].map(b => b.textContent), str: document.querySelector('.mese-info-v4')?.textContent || '', zeri: !!document.getElementById('btnMeseZeriV3'), ore: document.getElementById('meseTileOre').textContent }));
  ok('Il mese: "In busta a dicembre" e, nella ⓘ, lo straordinario lordo → netto', /In busta a dicembre/.test(mese.str) && /Straordinario di ottobre: .* lordi → \+.* netti/.test(mese.str), mese.str);
  ok('Il mese: nessuna indennità a zero in vista', mese.righe.filter(x => !x.startsWith('~')).every(x => num(x) > 0) && mese.zeri, JSON.stringify(mese));
  const nett = await p.evaluate(() => { const na = calcolaNettoAccessorie(annoCorrente, meseCorrente); const righe = [...document.querySelectorAll('#meseDettaglioV3 .mese-ind-v3 .netto-v3')].map(x => x.textContent); return { na, righe }; });
  ok('indennità: ogni voce ha anche il netto, e il netto totale è tra 0 e il lordo', nett.righe.length > 0 && nett.righe.every(t => /^~\d+ €$/.test(t)) && nett.na.netto > 0 && nett.na.netto < nett.na.lordo, JSON.stringify(nett));
  await p.click('#btnMeseZeriV3');
  ok('"Mostra anche le voci a zero" le fa comparire', await p.evaluate(() => [...document.querySelectorAll('#meseDettaglioV3 .mese-ind-v3 b')].some(b => b.textContent.startsWith('0,00'))));
  await p.click('[data-apri-report="cedolino"]');
  ok('cedolino: storico mensile tolto, chiuso all\'inizio', await p.evaluate(() => !document.getElementById('sezioneStorico') && document.getElementById('contenitoreCedolino').hidden));
  await p.click('#btnGeneraCedolino');
  const tutte = await p.evaluate(() => { const l = [...document.querySelectorAll('#contenitoreCedolino .ced-lista-v4 h3 b')].map(b => b.textContent); return { l, vis: !document.getElementById('contenitoreCedolino').hidden, testo: document.getElementById('btnGeneraCedolino').textContent, sintesi: !!document.querySelector('.ced-sintesi-v4').offsetParent, salvato: TurniPSStorage.getItem(CHIAVE_CEDOLINO_TUTTE_VOCI), netto: euro(generaCedolino(annoCorrente, meseCorrente).netto) }; });
  ok('"Tutte le voci": stipendio, indennità e tasse al posto dei due elenchi; il conto torna col netto', tutte.vis && /Meno voci/.test(tutte.testo) && !tutte.sintesi && tutte.l.length === 3 && Math.abs(num(tutte.l[0]) + num(tutte.l[1]) + num(tutte.l[2]) - num(tutte.netto)) < 0.02, JSON.stringify(tutte));
  await p.reload(); await p.waitForFunction(() => document.querySelector('.giorno-cella'));
  await p.click('#tabReport'); await p.click('[data-apri-report="cedolino"]');
  ok('la scelta "Tutte le voci" resta ricordata', await p.evaluate(() => !document.getElementById('contenitoreCedolino').hidden && /Meno voci/.test(document.getElementById('btnGeneraCedolino').textContent)));
  await p.click('#btnGeneraCedolino');
  ok('"Meno voci" torna ai due elenchi e lo ricorda', await p.evaluate(() => document.getElementById('contenitoreCedolino').hidden && !!document.querySelector('.ced-sintesi-v4').offsetParent && TurniPSStorage.getItem(CHIAVE_CEDOLINO_TUTTE_VOCI) === '0'));
  await p.click('#btnConguaglioV4');
  ok('"± Conguaglio" mostra il campo', await p.evaluate(() => !document.getElementById('boxConguaglioV4').hidden));
  await p.click('#btnChiudiCedolinoV4');
  ok('la ✕ chiude il cedolino', await p.evaluate(() => el('sezioneCedolino').hidden));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

// ─────────────────────────────────────────────────────────────
sezione('Tabelle: modifiche personali e aggiornamento dal sito');
{
  const { p, ctx, errori } = await apri({ turni: turniDiProva() });
  // Vecchio formato (copia completa con il buono pasto cambiato): diventa "solo le modifiche".
  await p.evaluate(() => { const t = clonaTabelleConSoglie(TABELLE_PREDEFINITE); t.buonoPastoValore = 9; localStorage.setItem('simCedolino_tabelle_v1', JSON.stringify(t)); });
  await p.reload(); await p.waitForFunction(() => document.querySelector('.giorno-cella'));
  const mig = await p.evaluate(() => ({ salv: JSON.parse(localStorage.getItem('simCedolino_tabelle_v1')), bp: AppState.tabelle.buonoPastoValore }));
  ok('tabelle salvate nel vecchio formato: restano solo le modifiche fatte a mano', mig.salv.formato === 2 && JSON.stringify(mig.salv.modifiche) === '{"buonoPastoValore":9}' && mig.bp === 9, JSON.stringify(mig.salv));
  const agenteApp = await p.evaluate(() => AppState.tabelle.stipendiAnnuiAttuale['Agente']);
  const nuovo = await p.evaluate(() => { const t = JSON.parse(JSON.stringify(TABELLE_PREDEFINITE)); t.stipendiAnnuiAttuale['Agente'] = 21000; t.buonoPastoValore = 8; return { formato: 1, versione: '2099.01', aggiornato: '2099-01-10', nota: 'Prova', tabelle: t }; });
  await ctx.unroute('https://progetti.creationstudio.workers.dev/**');
  await ctx.route('https://progetti.creationstudio.workers.dev/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(nuovo) }));
  const agg = await p.evaluate(async () => ({ fatto: await aggiornaTabelleDalSito({ forza: true }), agente: AppState.tabelle.stipendiAnnuiAttuale['Agente'], bp: AppState.tabelle.buonoPastoValore, info: applicaTabelleSito() }));
  ok('tabelle dal sito più nuove: i valori ufficiali si aggiornano', agg.fatto === true && agg.agente === 21000 && agenteApp !== 21000 && agg.info.versione === '2099.01', JSON.stringify(agg));
  ok('…e le modifiche fatte a mano restano (buono pasto 9 €)', agg.bp === 9);
  await p.reload(); await p.waitForFunction(() => document.querySelector('.giorno-cella'));
  ok('dopo la riapertura l\'app usa ancora le tabelle del sito', await p.evaluate(() => AppState.tabelle.stipendiAnnuiAttuale['Agente'] === 21000 && applicaTabelleSito().fonte === 'sito'));
  const vecchia = await p.evaluate(async () => { localStorage.setItem('simCedolino_tabelleSitoControllo_v1', '0'); return aggiornaTabelleDalSito({ forza: true }); });
  ok('stessa versione: non cambia niente', vecchia === false);
  await ctx.unroute('https://progetti.creationstudio.workers.dev/**');
  await ctx.route('https://progetti.creationstudio.workers.dev/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ formato: 1, versione: '2999.01', tabelle: { stipendiAnnuiAttuale: { Agente: 'tanti' } } }) }));
  const rotto = await p.evaluate(async () => ({ r: await aggiornaTabelleDalSito({ forza: true }), agente: AppState.tabelle.stipendiAnnuiAttuale['Agente'] }));
  ok('file del sito non valido: le tabelle restano quelle di prima', rotto.r === false && rotto.agente === 21000, JSON.stringify(rotto));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await ctx.close();
}

sezione('Agenda (vista del calendario)');
{
  const { p, errori } = await apri({ turni: turniDiProva(), eventi: { '2026-10-12': [{ id: 'evento_1', titolo: 'Visita medica', oraInizio: '10:00', colore: '#2E9E5B' }] } });
  const prima = await p.evaluate(() => ({ nascosta: el('agendaSottoCalendario').hidden, campo: el('campoAgendaSotto').checked, prossimi: !el('prossimiEventiV2').hidden && getComputedStyle(el('prossimiEventiV2')).display !== 'none' }));
  ok('all\'inizio l\'agenda è spenta; "Prossimi 7 giorni" non c\'è più sotto il mese (c\'è la vista Agenda)', prima.nascosta && !prima.campo && !prima.prossimi, JSON.stringify(prima));
  ok('in Altro non c\'è più l\'interruttore dell\'agenda (si sceglie dal calendario)', await p.evaluate(() => !el('campoAgendaSotto').offsetParent));
  await p.evaluate(() => impostaVistaCalendario('agenda'));
  const a = await p.evaluate(() => {
    const righe = [...document.querySelectorAll('.agenda-giorno')];
    return { n: righe.length, primo: righe[0].dataset.agendaGiorno, oggi: righe[0].classList.contains('oggi'), testoPrimo: righe[0].textContent,
      griglia: getComputedStyle(el('calendarioGriglia')).display, mese: el('etichettaMese').textContent, settimana: document.querySelector('.agenda-settimana').textContent,
      riposo: document.querySelector('[data-agenda-giorno="2026-10-10"]').textContent, evento: document.querySelector('[data-agenda-giorno="2026-10-12"] .agenda-evento')?.textContent || '',
      prossimi: getComputedStyle(el('prossimiEventiV2')).display };
  });
  ok('vista Agenda dal menu: 14 giorni da oggi, a tutta pagina (senza il mese)', a.n === 14 && a.primo === '2026-10-09' && a.oggi && a.griglia === 'none' && /Agenda/.test(a.mese), JSON.stringify(a));
  ok('Agenda: turno con nome e orario, riposo e "Oggi"', /Oggi/.test(a.testoPrimo) && /Notte/.test(a.testoPrimo) && /01:00 – 07:00/.test(a.testoPrimo) && /Riposo/.test(a.riposo), a.testoPrimo);
  ok('Agenda: ore di servizio della settimana (30:00)', /Questa settimana/.test(a.settimana) && /30:00 ore di servizio/.test(a.settimana), a.settimana);
  const om = await p.evaluate(() => { AppState.turni['2026-10-14'] = { data: '2026-10-14', oraInizio: '12:40', oraFine: '19:15', modelloId: 'pomeriggio' }; renderAgenda(); return document.querySelector('[data-agenda-giorno="2026-10-14"] .agenda-ore').textContent; });
  ok('Agenda: ore in ore e minuti (12:40–19:15 = 6:35, non 6,58)', om === '6:35', om);
  const tot = await p.evaluate(() => {
    ['12','13','14','16','17','18'].forEach(g => { const iso = `2026-10-${g}`; AppState.turni[iso] = g === '16' ? { data: iso, oraInizio: '18:40', oraFine: '00:15', modelloId: 'sera' } : { data: iso, oraInizio: '12:40', oraFine: '19:15', modelloId: 'pomeriggio' }; });
    AppState.turni['2026-10-15'] = { data: '2026-10-15', riposo: true };
    renderAgenda(); return document.querySelectorAll('.agenda-settimana')[1].textContent;
  });
  ok('Agenda: il totale della settimana è la somma dei giorni (5 × 6:35 + 5:35 = 38:30)', /38:30 ore di servizio/.test(tot), tot);
  ok('Agenda: eventi sotto il giorno, "Prossimi 7 giorni" nascosto', /10:00/.test(a.evento) && /Visita medica/.test(a.evento) && a.prossimi === 'none', JSON.stringify(a));
  await p.click('#btnAgendaAltri');
  ok('"Mostra altri" aggiunge altri 14 giorni (v3.8.16: e arrivano da soli scorrendo)', await p.evaluate(() => document.querySelectorAll('.agenda-giorno').length >= 28));
  await p.reload(); await p.waitForFunction(() => document.querySelector('.giorno-cella'));
  ok('dopo la riapertura resta la vista Agenda', await p.evaluate(() => !el('agendaSottoCalendario').hidden && vistaCalendario() === 'agenda' && document.querySelectorAll('.agenda-giorno').length >= 14 && document.querySelector('.agenda-giorno.oggi')));
  ok('la scelta finisce nel backup', await p.evaluate(() => JSON.stringify(costruisciDatiBackup()).includes('"agendaSottoCalendario":true')));
  await p.click('[data-agenda-giorno="2026-10-13"] .agenda-corpo');
  const g = await p.evaluate(() => ({ t: el('titoloModaleTurno').textContent, iso: giornoSelezionato }));
  ok('tocco su un giorno: si apre la modifica di quel giorno', g.iso === '2026-10-13' && /13/.test(g.t), JSON.stringify(g));
  await p.click('#btnChiudiTurno');
  await p.click('[data-agenda-giorno="2026-10-12"] .agenda-evento');
  ok('tocco su un evento: si apre la modifica dell\'evento', await p.evaluate(() => !el('overlayEvento').hidden && el('campoEventoTitolo').value === 'Visita medica'));
  await p.evaluate(() => { el('overlayEvento').hidden = true; });
  await p.click('#btnVistaCalendario'); // in Agenda il pulsante è «‹ Calendario»
  ok('«‹ Calendario»: torna il calendario del mese', await p.evaluate(() => el('agendaSottoCalendario').hidden && getComputedStyle(el('calendarioGriglia')).display !== 'none'));
  // v3.8.30: il menu ha quattro viste in una riga; Settimana è confluita nel Diario, Agenda resta per la lente.
  await p.click('#btnVistaCalendario');
  const mv = await p.evaluate(() => ({ viste: [...document.querySelectorAll('#menuVistaCalendario [data-vista-calendario]')].map(b => b.dataset.vistaCalendario).join(), condividi: !!el('btnCondividiMese'), colonne: getComputedStyle(document.querySelector('.menu-vista-griglia')).gridTemplateColumns.split(' ').length }));
  ok('menu delle viste: Diario, Mese, Anno in una riga, senza «Condividi il mese»', mv.viste === 'diario,mese,anno' && !mv.condividi && mv.colonne === 3, JSON.stringify(mv));
  await p.click('#btnVistaCalendario');
  ok('chi aveva scelto la Settimana ritrova il Diario', await p.evaluate(() => { TurniPSStorage.setItem(CHIAVE_VISTA_CALENDARIO, 'settimana'); const v = vistaCalendario(); applicaVistaCalendario(); const vista = !el('vistaDiarioCal').hidden && el('vistaSettimanaCal').hidden; impostaVistaCalendario('mese'); return v === 'diario' && vista; }));
  await p.evaluate(() => { selezionaGiorno('2026-10-13'); });
  // v3.8.31: niente più vista Giorno; chi l'aveva scelta ritrova il Mese. Il Diario mostra rientro e indennità.
  ok('chi aveva scelto la vista Giorno ritrova il Mese', await p.evaluate(() => { TurniPSStorage.setItem(CHIAVE_VISTA_CALENDARIO, 'giorno'); const v = vistaCalendario(); TurniPSStorage.setItem(CHIAVE_VISTA_CALENDARIO, 'mese'); return v === 'mese'; }));
  const dia = await p.evaluate(() => { Object.assign(AppState.turni['2026-10-13'], { secondoAttivo: true, secondoOraInizio: '15:00', secondoOraFine: '18:00', servizioEsterno: true, buonoPasto: true }); impostaVistaCalendario('diario'); const g = document.querySelector('[data-diario-giorno="2026-10-13"]'); return { testo: g.textContent, icone: g.querySelectorAll('.diario-indennita i').length }; });
  ok('Diario: il rientro e le icone delle indennità', /15:00–18:00 rientro/.test(dia.testo) && dia.icone >= 2, JSON.stringify(dia));
  // v3.8.32: pagina del giorno con le note di servizio; frecce di un giorno; si cercano con la lente.
  await p.click('[data-diario-giorno="2026-10-13"]');
  await p.fill('.dpg-note', 'Servizio allo stadio'); await p.click('#btnMeseSucc'); await p.waitForTimeout(150);
  const pg = await p.evaluate(() => ({ aperto: diarioGiornoAperto, nota: (notaDiarioDi('2026-10-13') || {}).testo, cerca: risultatiUtilitaPerCerca(t => /stadio/i.test(t)).length }));
  // v3.8.39: la nota si salva mentre scrivi (senza uscire dal campo) e la tastiera che si apre non la fa perdere.
  await p.click('.dpg-note'); await p.keyboard.type('Scritta senza uscire');
  const vp = p.viewportSize(); await p.setViewportSize({ width: vp.width, height: Math.round(vp.height * 0.55) }); await p.waitForTimeout(700);
  const sn = await p.evaluate(() => ({ fuoco: !!document.activeElement && document.activeElement.classList.contains('dpg-note'), salvata: (notaDiarioDi(diarioGiornoAperto) || {}).testo }));
  await p.setViewportSize(vp); await p.fill('.dpg-note', '');
  ok('note di servizio: salvate mentre scrivi, il campo resta attivo con la tastiera aperta', sn.fuoco && sn.salvata === 'Scritta senza uscire', JSON.stringify(sn));
  ok('pagina del giorno: c\'è il microfono per dettare le note', await p.evaluate(() => !!document.querySelector('[data-dpg-detta]')));
  ok('pagina del giorno: nota salvata, › va al giorno dopo, la lente la trova', pg.aperto === '2026-10-14' && pg.nota === 'Servizio allo stadio' && pg.cerca >= 1, JSON.stringify(pg));
  await p.click('[data-dpg-settimana]');
  ok('«‹ Settimana» torna al Diario della settimana con la nota', await p.evaluate(() => !diarioGiornoAperto && /Servizio allo stadio/.test(document.querySelector('[data-diario-giorno="2026-10-13"]').textContent)));
  // v3.8.34: in fondo al Diario le ore della settimana; nella pagina del giorno il microfono per dettare le note.
  ok('Diario: in fondo «Settimana N · ore» fuori dal libro', await p.evaluate(() => { const f = document.querySelector('#vistaDiarioCal > .diario-sett'); return !!f && /\d+:\d{2} ore/.test(f.textContent); }));
  // v3.8.32: in Agenda il rientro si vede e la nota di servizio riapre la pagina del giorno.
  const ag = await p.evaluate(() => { impostaVistaCalendario('agenda'); agendaDa = '2026-10-12'; renderAgenda(); const g = document.querySelector('[data-agenda-giorno="2026-10-13"]'); return { rientro: /Rientro 15:00 – 18:00/.test(g.textContent), nota: !!g.querySelector('[data-diario-apri="2026-10-13"]') }; });
  ok('Agenda: il rientro sotto l\'orario e la nota di servizio del giorno', ag.rientro && ag.nota, JSON.stringify(ag));
  await p.click('[data-agenda-giorno="2026-10-13"] [data-diario-apri]');
  ok('toccando la nota in Agenda si apre la pagina del giorno nel Diario', await p.evaluate(() => vistaCalendario() === 'diario' && diarioGiornoAperto === '2026-10-13' && document.querySelector('.dpg-note').value === 'Servizio allo stadio' && el('pannelloTurno').hidden));
  await p.click('[data-dpg-settimana]');
  await p.click('#btnVistaCalendario'); await p.click('[data-vista-calendario="mese"]');
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await p.context().close();
}

sezione('Velocità del calcolo delle ore');
{
  const { p, errori } = await apri({ turni: turniDiProva() });
  // Valori presi dal vecchio conteggio minuto per minuto: il nuovo (a blocchi di un'ora) deve dare gli stessi.
  const attesi = [["2026-10-24","22:00","06:00",{"ordinarie":0,"notturne":2,"festive":0,"domenicali":0,"notturneFestive":7,"serali":0},"notte"],["2026-03-28","23:30","07:15",{"ordinarie":0,"notturne":0.5,"festive":0,"domenicali":1.25,"notturneFestive":5,"serali":0},"notte"],["2026-04-05","18:40","00:15",{"ordinarie":0,"notturne":0,"festive":0,"domenicali":3.33,"notturneFestive":2.25,"serali":3.33},"sera"],["2026-12-24","12:40","19:15",{"ordinarie":6.58,"notturne":0,"festive":0,"domenicali":0,"notturneFestive":0,"serali":1.25},"pomeriggio"]];
  const r = await p.evaluate(attesi => attesi.map(([g, a, b, cat, momento]) => {
    const [hs, ms] = a.split(':').map(Number), [he, me] = b.split(':').map(Number);
    const i = new Date(g + 'T00:00:00'); i.setHours(hs, ms, 0, 0); const f = new Date(g + 'T00:00:00'); f.setHours(he, me, 0, 0); if(f <= i) f.setDate(f.getDate() + 1);
    return JSON.stringify(classificaFinestra(i, f)) === JSON.stringify(cat) && categoriaTurno(a, b, g) === momento;
  }), attesi);
  ok('ore notturne, festive e serali uguali a prima (anche col cambio dell\'ora e a Pasqua)', r.every(Boolean), JSON.stringify(r));
  const ms = await p.evaluate(() => { const s = performance.now(); for(let i = 0; i < 1000; i++) classificaTurno({ data: '2026-10-11', oraInizio: '18:40', oraFine: '00:15' }); return performance.now() - s; });
  ok('1000 turni calcolati in meno di 300 ms', ms < 300, Math.round(ms) + ' ms');
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await p.context().close();
}

sezione('Colore dell\'app e Scrivi allo sviluppatore');
{
  const { p, errori } = await apri({ turni: turniDiProva(), stile: 'moderno' });
  ok('all\'inizio il colore è Blu (nessun cambio)', await p.evaluate(() => accentoScelto() === 'blu' && ![...document.documentElement.classList].some(c => c.startsWith('accento-'))));
  await p.click('#tabAltro');
  await apriImpostazioniAltro(p); await p.click('#rigaTemaColore');
  await p.click('[data-accento="verde"]');
  ok('il riassunto di "Tema e colore" segue la scelta', await p.evaluate(() => /Verde/.test(el('riassuntoTemaColore').textContent)));
  const v = await p.evaluate(() => ({ cls: document.documentElement.classList.contains('accento-verde'), desc: el('descrizioneAccento').textContent, ink: getComputedStyle(document.documentElement).getPropertyValue('--inchiostro').trim(), salvato: localStorage.getItem('simCedolino_accento_v1') }));
  ok('Verde: si applica subito e si salva', v.cls && v.desc === 'Verde' && v.ink.toUpperCase() === '#174A3E' && v.salvato === 'verde', JSON.stringify(v));
  await p.reload(); await p.waitForFunction(() => document.querySelector('.giorno-cella'));
  ok('dopo la riapertura resta Verde, ed entra nel backup', await p.evaluate(() => document.documentElement.classList.contains('accento-verde') && JSON.stringify(costruisciDatiBackup()).includes('"accento":"verde"')));
  await p.click('#tabAltro');
  ok('in Altro c\'è "Guida all\'app" che apre la pagina del sito', await p.evaluate(() => { const a = el('linkGuida'); return !!a && a.href === 'https://progetti.creationstudio.workers.dev/guida-turni.html' && a.target === '_blank' && a.offsetParent !== null; }));
  await p.click('#settingsSegnala');
  ok('"Segnala un problema" apre la finestra con le informazioni dell\'app', await p.evaluate(() => !el('overlaySegnala').hidden && /Saldi di partenza: no/.test(el('infoSegnala').textContent) && /Colore Verde/.test(el('infoSegnala').textContent)));
  await p.click('[data-tipo-segnala="Idea"]');
  await p.fill('#testoSegnala', 'Vorrei il turno spezzato');
  const link = await p.evaluate(() => linkEmailSegnalazione());
  ok('email già scritta: indirizzo, oggetto "Idea" e messaggio con le informazioni', link.startsWith('mailto:creationstudioapp@gmail.com?subject=') && decodeURIComponent(link).includes('[Turni & Accessorio PS] Idea') && decodeURIComponent(link).includes('Vorrei il turno spezzato') && decodeURIComponent(link).includes('Informazioni dell\'app'), link.slice(0, 160));
  await p.click('#campoInfoSegnala');
  ok('senza informazioni dell\'app: solo il messaggio', await p.evaluate(() => !decodeURIComponent(linkEmailSegnalazione()).includes('Informazioni dell\'app')));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await p.context().close();
}

sezione('Anagrafica: un solo riquadro e distintivo del grado');
{
  const { p, errori } = await apri({ turni: turniDiProva() });
  await p.click('#tabAltro');
  ok('in Altro la riga Anagrafica mostra il distintivo del grado', await p.evaluate(() => !!el('gradoAltro').querySelector('svg')));
  await p.click('#settingsAnagrafica');
  const g = await p.evaluate(() => ({ gruppi: document.querySelectorAll('#sezioneAnagrafica .gruppo-anagrafica').length, titoli: [...document.querySelectorAll('#sezioneAnagrafica .strumenti-turni-titolo')].map(x => x.textContent).join('|'), campi: ['campoQualifica','campoAnni','campoRegione','campoConiugeACarico','campoFigliOver21','campoSindacato'].every(id => el(id).closest('.gruppo-anagrafica')) }));
  ok('Anagrafica: un solo riquadro "I tuoi dati" con tutti e sei i campi', g.gruppi === 1 && g.titoli === 'I tuoi dati' && g.campi, JSON.stringify(g));
  await p.selectOption('#campoQualifica', 'Ispettore');
  await p.click('#btnChiudiAnagrafica');
  ok('cambiata la qualifica (Ispettore), in Altro il distintivo si aggiorna', await p.evaluate(() => el('gradoAltro').querySelectorAll('polygon').length === 2 && !el('gradoAltro').querySelector('rect[width="1.8"]')));
  ok('nessun errore JavaScript', !errori.length, errori.join(' | '));
  await p.context().close();
}

await browser.close();
server.close();
console.log(`\n${superati} controlli superati, ${falliti} falliti`);
process.exit(falliti ? 1 : 0);
