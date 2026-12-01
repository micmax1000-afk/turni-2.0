function inizializzaImpostazioni(){
  const host = el('impostazioniBackupContainer');
  if(!host) return;
  ['sezioneBackup','sezioneBackupDrive'].forEach(id => {
    const n = el(id);
    if(!n) return;
    n.hidden = false;
    n.removeAttribute('hidden');
    if(n.parentElement !== host) host.appendChild(n);
  });
  const panel = el('impostazioniBackupPanel');
  if(panel) panel.hidden = true;
}
function mostraImpostazioniBackup(id){
  mostraScheda('impostazioni');
  inizializzaImpostazioni();
  const panel=el('impostazioniBackupPanel');
  if(panel) panel.hidden=false;
  const target=el(id);
  if(target){
    target.hidden = false;
    target.removeAttribute('hidden');
    target.style.display='block';
    target.scrollIntoView({behavior:'smooth',block:'start'});
  } else if(panel){
    panel.scrollIntoView({behavior:'smooth',block:'start'});
  }
}
'use strict';

function on(id, event, handler){
  const n = el(id);
  if(n) n.addEventListener(event, handler);
}


/* =========================================================
   SIMULATORE CEDOLINO — FASE 1
   Anagrafica + Calendario + Motore di classificazione ore
   ========================================================= */

const {
  CHIAVE_ANAGRAFICA,
  CHIAVE_TURNI,
  CHIAVE_TABELLE,
  CHIAVE_CONGUAGLI,
  CHIAVE_STORICO,
  CHIAVE_ASSENZE,
  CHIAVE_SEQUENZA,
  CHIAVE_NOTE_GIORNI,
  CHIAVE_SEQUENZA_ANCORA,
  CHIAVE_SEQUENZA_ULTIMO_GIORNO,
  CHIAVE_ULTIMO_BACKUP,
  CHIAVE_ASPETTATIVA_MIGRATA,
  CHIAVE_DISCLAIMER_MOSTRATO,
  CHIAVE_COLORI_TURNI,
  CHIAVE_CALENDARIO_A_COLORI
} = TurniPSConfig.keys;

// Espone le chiavi in scope globale condiviso (moduli classic script)
Object.assign(window, {
  CHIAVE_ANAGRAFICA, CHIAVE_TURNI, CHIAVE_TABELLE, CHIAVE_CONGUAGLI,
  CHIAVE_STORICO, CHIAVE_ASSENZE, CHIAVE_SEQUENZA, CHIAVE_NOTE_GIORNI,
  CHIAVE_SEQUENZA_ANCORA, CHIAVE_SEQUENZA_ULTIMO_GIORNO, CHIAVE_ULTIMO_BACKUP,
  CHIAVE_ASPETTATIVA_MIGRATA, CHIAVE_DISCLAIMER_MOSTRATO, CHIAVE_COLORI_TURNI,
  CHIAVE_CALENDARIO_A_COLORI
});

AppState.coloriTurni = caricaColoriTurni();

// Migrazioni prima del caricamento dei dati: garantisce che lo schema persistente sia aggiornato.
if(typeof turniPSRunMigrations==='function') turniPSRunMigrations();


/* ---------------------------------------------------------
   TABELLE UFFICIALI PREDEFINITE (FASE 2)
   Valori indicativi da fonti pubbliche (CCNL 2022-2024,
   Legge di Bilancio 2026) — l'utente li verifica e corregge
   dal pannello "Tabelle Ufficiali".
   --------------------------------------------------------- */
const TABELLE_PREDEFINITE = TurniPSData.TABELLE_PREDEFINITE;

AppState.anagrafica = caricaAnagrafica();
AppState.turni = caricaTurni(); // oggetto { 'YYYY-MM-DD': turnoData }
AppState.tabelle = caricaTabelle();
AppState.conguagliPerMese = caricaConguagli(); // oggetto { 'YYYY-MM': importo }
AppState.congedoParentalePerMese = caricaCongedoParentale(); // oggetto { 'YYYY-MM': { p80, p30 } }
AppState.storico = caricaStorico(); // oggetto { 'YYYY-MM': { totaleLordo, netto } }

idContatore = 1; // già dichiarato in utils.js
// L'id deve restare unico anche quando si aggiunge una voce a un elenco già salvato in sessioni precedenti
// (dove idContatore riparte da 1): un id solo numerico rischiava di ripetersi e far confondere due voci diverse.


AppState.assenze = caricaAssenze(); // array [{ id, nome, valore, unita, personalizzata }]
AppState.indennitaPersonalizzate = caricaIndennitaPersonalizzate(); // array [{ id, nome, valore, unita: 'mese'|'turno' }]
AppState.reportBlocchi = caricaReportBlocchi(); // { prossimoTurno, riepilogoMese, riepilogoOre, statistiche, cedolino }
AppState.modelliTurno = caricaModelliTurno(); // array di modelli turno (5 di base + eventuali personalizzati)
AppState.pattern = caricaPattern(); // V2 — solo visualizzazione/modifica del ciclo per ora
riparaCollegamentiModelli(); // giorni e sequenze che puntano a un turno eliminato
AppState.eventiGiorno = caricaEventiGiorno(); // { iso: [{ id, titolo, tuttoIlGiorno, oraInizio, oraFine, note, luogo }] }
TurniPSStorage.setItem(CHIAVE_ASSENZE, JSON.stringify(AppState.assenze)); // persiste subito l'eventuale merge di nuove voci predefinite

AppState.noteGiorni = caricaNoteGiorni(); // { 'AAAA-MM-GG': 'testo nota' }
AppState.sequenzaTurni = caricaSequenza(); // array di chiavi MODELLI_TURNO, es. ['sera01','pomeriggio','mattina','notte01','riposo']


// Addizionale regionale IRPEF 2026 — fonte: elenco ufficiale aliquote regionali (CSV fornito dall'utente).
// Nota: Puglia e Molise avevano nel CSV due set di aliquote diverse per la stessa fascia di reddito senza
// un campo che li distinguesse chiaramente; è stato usato il primo set indicato, da verificare se non corrisponde.


const oggi = new Date();
let meseCorrente = oggi.getMonth(); // 0-11
let annoCorrente = oggi.getFullYear();
let giornoSelezionato = null;
let turnoCopiato = null; // clipboard in memoria, non persistito

/* ---------------------------------------------------------
   FESTIVITÀ — Pasqua (algoritmo di Gauss) + festività fisse
   --------------------------------------------------------- */



// Categorizza il turno in base alla fascia oraria in cui ricadono la MAGGIOR PARTE
// delle ore svolte (non solo l'orario di inizio) — es. un turno 23:00-07:00 risulta
// "notte" perché la maggioranza delle ore ricade in quella fascia, non "sera".

// Sigle mostrate sulla cella del calendario per le assenze, fornite dall'utente
// (per le voci non elencate esplicitamente, o personalizzate, si usa un fallback dalle prime lettere del nome)


// festività "fisse" (non domenica): Capodanno, Epifania, Pasqua, Pasquetta, 25 aprile, 1 maggio, 2 giugno, Ferragosto, Ognissanti, Immacolata, Natale, S.Stefano


/* ---------------------------------------------------------
   MOTORE DI CLASSIFICAZIONE ORE
   Analizza una finestra temporale minuto per minuto e la
   suddivide in 5 categorie mutuamente esclusive:
   ordinarie / notturne / festive / domenicali / notturne-festive
   --------------------------------------------------------- */



/**
 * Classifica un turno completo: ore ordinarie del turno + straordinario
 * prima/dopo, riconoscendo automaticamente fascia notturna e festività.
 */


/* ---------------------------------------------------------
   PERSISTENZA
   --------------------------------------------------------- */

/* ---------------------------------------------------------
   MOTORE COMPETENZE — genera automaticamente le voci
   economiche da AppState.anagrafica + ore classificate + AppState.tabelle
   --------------------------------------------------------- */


// Produttività collettiva: si liquida una volta sola a luglio, sui giorni di presenza effettiva
// dell'intero anno solare precedente (non del mese in corso).


/* ---------------------------------------------------------
   MOTORE FISCALE — a cascata, come NoiPA
   --------------------------------------------------------- */


// Ricostruisce cosa arriva effettivamente sul conto in un dato mese: lo stipendio base si accredita
// il mese successivo a quello lavorato, le indennità accessorie con un mese di ritardo ulteriore.
// La tredicesima invece NON è sfasata: si accredita a dicembre stesso.
// Il calcolo fiscale (contributi/IRPEF/addizionali) qui è una STIMA: nella realtà NoiPA emette due
// cedolini separati (stipendio e accessorio) con trattamento fiscale proprio; qui viene sommato
// il lordo delle due componenti e applicato un unico calcolo, come approssimazione.



/* ---------------------------------------------------------
   UI — TABELLE UFFICIALI
   --------------------------------------------------------- */


/* ---------------------------------------------------------
   UI — ASSENZE DAL SERVIZIO (elenco personalizzabile)
   --------------------------------------------------------- */
/* ---------------------------------------------------------
   UI — SEQUENZA AUTOMATICA TURNI (personalizzabile)
   --------------------------------------------------------- */


/* ---------------------------------------------------------
   COPIA / INCOLLA TURNO — singolo giorno e settimana precedente
   --------------------------------------------------------- */


// Il permesso breve si può consumare in due modi: come assenza a giornata intera (assenzaTipo, come le altre
// AppState.assenze orarie) oppure come permesso parziale dentro un turno lavorato normalmente (campoPermessoBreveAttivo).
// Questa funzione somma entrambe le fonti per il saldo annuo.
// "Ore rimanenti" di Permesso breve: si scala SOLO quando si prende il permesso, e resta scalato
// per sempre — recuperare l'ora lavorandola in seguito non restituisce il "diritto" di prenderne altro,
// serve solo a non perdere la retribuzione di quell'ora (vedi calcolaOreDaRecuperareAnno/OreRecuperateAnno).

// Ore di permesso breve prese ma non ancora recuperate lavorandole (debito residuo verso l'amministrazione).

// Ore di permesso breve già recuperate lavorandole (totale cumulativo dell'anno, non scala mai le ore rimanenti).

// Congedo ordinario: i giorni non goduti al 31/12 si sommano allo spettante del nuovo anno (riporto).
// Uso l'anno più vecchio con AppState.turni salvati come base del calcolo: non conosciamo l'anno di assunzione reale,
// quindi il riporto viene ricostruito solo a partire da lì (limite noto, spiegato in app).


// Elenco (FIFO) delle date di AppState.turni che hanno generato credito per una voce automatica (Recupero riposo/festivo)
// ancora disponibili: le prime date guadagnate sono considerate le prime consumate.


/* ---------------------------------------------------------
   UI — CEDOLINO SIMULATO
   --------------------------------------------------------- */


/* ---------------------------------------------------------
   UI — MODALE TURNO
   --------------------------------------------------------- */


/* ---------------------------------------------------------
   UI — MODALE ANAGRAFICA
   --------------------------------------------------------- */
/* ---------------------------------------------------------
   BADGE GRADO — mostrina semplificata in SVG per qualifica
   (rappresentazione indicativa per categoria, non riproduzione
   ufficiale dei gradi) — truppa: barre rosse; sovrintendenti:
   rombi oro; ispettori: pentagoni oro; funzionari: stelle oro
   --------------------------------------------------------- */
// Parametro stipendiale per qualifica — fonte: tabella incrementi CCNL 2025/2027 (PDF condiviso dall'utente, gennaio 2027)


/* ---------------------------------------------------------
   INIZIALIZZAZIONE
   --------------------------------------------------------- */
/* ---------------------------------------------------------
   BACKUP — esportazione/importazione completa dei dati
   --------------------------------------------------------- */



// Restituisce lo stesso oggetto dati usato per il backup manuale, riusato anche dal backup su Drive


// ============================================================================
// BACKUP AUTOMATICO SU GOOGLE DRIVE (gratuito dalla v3.8.7)
// ============================================================================
// ATTENZIONE: sostituisci questo segnaposto con il tuo Client ID reale ottenuto
// da Google Cloud Console (vedi setup-google-cloud.md). Senza un Client ID valido
// questa funzione non può attivarsi, ma il resto dell'app funziona normalmente.


 // ogni quanti giorni ritentare il backup automatico

let servizioPlayBilling = null;
let tokenClientGoogle = null;
let tokenAccessoDriveCorrente = null;

// --- Play Billing: verifica se l'utente ha già comprato la funzione ---


// --- Login Google e accesso a Drive (solo file creati da questa app, scope non invasivo) ---



// --- Upload effettivo su Drive: crea o aggiorna un unico file di backup ---



// --- Controllo automatico all'apertura dell'app: se sono passati troppi giorni, ritenta da solo ---


/* ---------------------------------------------------------
   AVVISO / CONFERMA — sostituiscono alert()/confirm() nativi,
   che in alcuni contesti (anteprima in-app, webview) possono
   non mostrarsi e far fallire silenziosamente l'operazione.
   --------------------------------------------------------- */


function aggiornaClasseCalendarioColori(){
  if(typeof aggiornaAnteprimeStileCalendario === 'function') aggiornaAnteprimeStileCalendario();
  document.body.classList.toggle('calendario-senza-colori', !calendarioAColoriAttivo());
  document.body.classList.toggle('calendario-moderno', calendarioModernoAttivo());
  document.querySelectorAll('[data-stile-calendario]').forEach(b => {
    const attivo = b.dataset.stileCalendario === (calendarioModernoAttivo() ? 'moderno' : 'classico');
    b.classList.toggle('attivo', attivo);
    b.setAttribute('aria-pressed', attivo ? 'true' : 'false');
  });
  const modo = typeof siglaClassicoScelta === 'function' ? siglaClassicoScelta() : 'nome';
  document.querySelectorAll('[data-sigla-classico]').forEach(b => { const on = b.dataset.siglaClassico === modo; b.classList.toggle('attivo', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
}

// Numero di versione mostrato in Impostazioni — letto da manifest.json, la stessa fonte
// aggiornata ad ogni rilascio, così sul telefono si vede sempre quella davvero installata,
// senza doverla dedurre indirettamente da GitHub o dai file scaricati.
function mostraVersioneApp(){
  const box = document.getElementById('versioneAppTesto');
  if(!box) return;
  fetch('manifest.json').then(r => r.json()).then(m => {
    if(m && m.version){
      box.textContent = `Versione ${m.version}`;
      const anche = document.getElementById('versioneInfoFonti');
      if(anche) anche.textContent = `Versione ${m.version}`;
    }
  }).catch(() => {});
}

// Tema: 'auto' (segue il telefono, predefinito: con il telefono in scuro usa Grigio), 'luce'
// (segue la luce intorno col sensore del telefono; senza sensore, scuro dal tramonto all'alba),
// 'chiaro', 'grigio' (scuro antracite) o 'nero' (quasi nero). Il vecchio 'scuro' vale come 'grigio'.
// Grigio e Nero mettono data-tema="scuro" su <html>; Nero aggiunge data-scuro="nero".
function temaScelto(){
  const t = TurniPSStorage.getItem(CHIAVE_TEMA);
  if(t === 'scuro') return 'grigio';
  return ['chiaro', 'grigio', 'nero', 'luce'].includes(t) ? t : 'auto';
}
function temaScuroPreferito(){
  return TurniPSStorage.getItem(CHIAVE_TEMA_SCURO) === 'nero' ? 'nero' : 'grigio';
}
function temaAttualeScuro(){
  const t = temaScelto();
  if(t === 'auto') return !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  if(t === 'luce') return luceScuroOra();
  return t !== 'chiaro';
}

// ----- Tema "Luce" -----
// Alba e tramonto a Roma (va bene per tutta Italia con pochi minuti di scarto), formula NOAA.
function albaTramonto(giorno = new Date()){
  const rad = Math.PI / 180, lat = 41.9, lon = 12.5;
  const inizioAnno = new Date(giorno.getFullYear(), 0, 0);
  const n = Math.floor((giorno - inizioAnno) / 86400000);
  const g = 2 * Math.PI / 365 * (n - 1);
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const ha = Math.acos(Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl)) / rad;
  const minutiUtc = segno => 720 - 4 * (lon + segno * ha) - eqt;
  const ora = minuti => { const d = new Date(Date.UTC(giorno.getFullYear(), giorno.getMonth(), giorno.getDate())); d.setUTCMinutes(Math.round(minuti)); return d; };
  return { alba: ora(minutiUtc(1)), tramonto: ora(minutiUtc(-1)) };
}
function scuroDalSole(adesso = new Date()){
  const { alba, tramonto } = albaTramonto(adesso);
  return adesso < alba || adesso >= tramonto;
}
const statoLuce = { attivo: false, fonte: null, scuro: null, candidato: null, timer: null, ascolto: null, intervallo: null };
function luceScuroOra(){
  return statoLuce.scuro === null ? scuroDalSole() : statoLuce.scuro;
}
// Buio sotto 10 lux, luce sopra 40: in mezzo non cambia niente. Il cambio avviene dopo 3 secondi
// di luce stabile, così coprire il sensore con il dito non fa scattare il tema.
function gestisciLux(lux){
  const voluto = lux < 10 ? true : lux > 40 ? false : null;
  if(statoLuce.scuro === null && voluto !== null){ statoLuce.scuro = voluto; applicaTema(); return; }
  if(voluto === null || voluto === statoLuce.scuro){ statoLuce.candidato = null; clearTimeout(statoLuce.timer); return; }
  if(statoLuce.candidato === voluto) return;
  statoLuce.candidato = voluto;
  clearTimeout(statoLuce.timer);
  statoLuce.timer = setTimeout(() => {
    if(statoLuce.candidato !== voluto) return;
    statoLuce.scuro = voluto; statoLuce.candidato = null;
    applicaTema();
  }, 3000);
}
async function avviaTemaLuce(){
  if(statoLuce.attivo) return;
  statoLuce.attivo = true;
  statoLuce.fonte = 'sole';
  const plugin = typeof pluginAvvisoEvento === 'function' ? pluginAvvisoEvento() : null;
  if(plugin && plugin.avviaLuce){
    try{
      const r = await plugin.avviaLuce();
      if(r && r.disponibile && statoLuce.attivo){
        statoLuce.fonte = 'sensore';
        statoLuce.ascolto = await plugin.addListener('luce', d => gestisciLux(Number(d && d.lux)));
      }
    }catch(e){ statoLuce.fonte = 'sole'; }
  }
  if(statoLuce.fonte === 'sole'){
    statoLuce.scuro = scuroDalSole();
    statoLuce.intervallo = setInterval(() => {
      const ora = scuroDalSole();
      if(ora !== statoLuce.scuro){ statoLuce.scuro = ora; applicaTema(); }
    }, 60000);
  }
  if(statoLuce.attivo) applicaTema();
}
function fermaTemaLuce(){
  if(!statoLuce.attivo) return;
  const plugin = typeof pluginAvvisoEvento === 'function' ? pluginAvvisoEvento() : null;
  if(plugin && plugin.fermaLuce) plugin.fermaLuce().catch(() => {});
  if(statoLuce.ascolto && statoLuce.ascolto.remove) try{ statoLuce.ascolto.remove(); }catch(e){}
  clearInterval(statoLuce.intervallo); clearTimeout(statoLuce.timer);
  Object.assign(statoLuce, { attivo: false, fonte: null, scuro: null, candidato: null, timer: null, ascolto: null, intervallo: null });
}
function applicaTema(){
  const t = temaScelto();
  const radice = document.documentElement;
  if(t === 'luce') avviaTemaLuce(); else fermaTemaLuce();
  const descrizione = document.getElementById('descrizioneTema');
  const testoLuce = statoLuce.fonte === 'sole' ? 'Scuro dal tramonto all\'alba' : 'Segue la luce intorno';
  if(descrizione) descrizione.textContent = { auto: 'Come il telefono', luce: testoLuce, chiaro: 'Sempre chiaro', grigio: 'Scuro, grigio antracite', nero: 'Scuro, quasi nero' }[t];
  // v3.8.40: con «Come il telefono» si scrive comunque chiaro/scuro sulla pagina. Prima non si scriveva niente e
  // le parti nuove (Diario, Agenda, riquadro del giorno, Classico) restavano chiare anche col telefono in scuro.
  if(t === 'auto') radice.setAttribute('data-tema', temaAttualeScuro() ? 'scuro' : 'chiaro');
  else if(t === 'luce') radice.setAttribute('data-tema', luceScuroOra() ? 'scuro' : 'chiaro');
  else radice.setAttribute('data-tema', t === 'chiaro' ? 'chiaro' : 'scuro');
  if(t === 'nero') radice.setAttribute('data-scuro', 'nero');
  else radice.removeAttribute('data-scuro');
  document.querySelectorAll('.scelta-tema [data-tema]').forEach(b => {
    b.classList.toggle('attivo', b.dataset.tema === t);
    b.setAttribute('aria-pressed', b.dataset.tema === t ? 'true' : 'false');
  });
  aggiornaColoriBarre();
  const veloce = document.getElementById('btnTemaVeloce');
  if(veloce){
    const scuro = temaAttualeScuro();
    veloce.textContent = scuro ? '☀️' : '🌙';
    veloce.setAttribute('aria-label', scuro ? 'Passa al tema chiaro' : 'Passa al tema scuro');
    veloce.title = veloce.getAttribute('aria-label');
  }
}
// Barre di Android (stato in alto, navigazione in basso) dello stesso colore dello sfondo dell'app.
function coloreSfondoHex(){
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(document.body).backgroundColor || '');
  return m ? '#' + [m[1], m[2], m[3]].map(n => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase() : null;
}
let ultimiColoriBarre = '';
function aggiornaColoriBarre(){
  const avviso = typeof pluginAvvisoEvento === 'function' ? pluginAvvisoEvento() : null;
  if(!avviso || !avviso.coloriBarre || !document.body) return;
  const colore = coloreSfondoHex();
  if(!colore) return;
  const iconeChiare = temaAttualeScuro();
  const chiave = colore + iconeChiare;
  if(chiave === ultimiColoriBarre) return;
  ultimiColoriBarre = chiave;
  avviso.coloriBarre({ colore, iconeChiare }).catch(() => { ultimiColoriBarre = ''; });
}
function scegliTema(t){
  TurniPSStorage.setItem(CHIAVE_TEMA, t);
  if(t === 'grigio' || t === 'nero') TurniPSStorage.setItem(CHIAVE_TEMA_SCURO, t);
  applicaTema();
}
// Pulsante ☀️/🌙 in alto nel calendario: passa da chiaro a scuro (Grigio o Nero, l'ultimo scelto).
function cambiaTemaVeloce(){
  scegliTema(temaAttualeScuro() ? 'chiaro' : temaScuroPreferito());
}

// Barra in basso: l'icona del Calendario mostra il giorno di oggi.
function aggiornaIconaCalendarioOggi(){
  const t = document.getElementById('iconaCalendarioGiorno');
  if(t) t.textContent = String(new Date().getDate());
}
// Su Android, con la tastiera aperta una barra fissa in basso sale sopra la tastiera e copre il
// campo in cui si scrive: mentre si scrive in un campo di testo la nascondiamo.
function inizializzaBarraETastiera(){
  const campoTesto = e => e && e.matches && e.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=file]), textarea, select, [contenteditable="true"]');
  document.addEventListener('focusin', e => { if(campoTesto(e.target)) document.body.classList.add('scrittura-in-corso'); });
  document.addEventListener('focusout', e => { if(campoTesto(e.target)) setTimeout(() => { if(!campoTesto(document.activeElement)) document.body.classList.remove('scrittura-in-corso'); }, 120); });
}

function inizializza(){
  if(window.TurniPSDataGuard && !TurniPSDataGuard.validate(AppState)) Object.assign(AppState, TurniPSDataGuard.normalize(AppState));
  if(typeof migraColoriDiSerie === 'function') migraColoriDiSerie();
  applicaColoriTurni();
  aggiornaAnteprimeStileCalendario();
  aggiornaRiassuntoAnagrafica();
  renderCalendario();
  renderAvvisiApp();
  aggiornaStatoBackup();
  renderSezioneBackupDrive();
  if(typeof inizializzaOffline==='function') inizializzaOffline();
  // v3.8.9: permesso breve a 36 ore e congedo ordinario dagli anni di servizio.
  correggiPermessoBreve(); aggiornaCongedoAutomatico();
  inizializzaPro();
  inizializzaPlayBilling().then(() => { renderSezioneBackupDrive(); aggiornaInterfacciaPro(); });
  mostraVersioneApp();
  aggiornaClasseCalendarioColori();
  aggiornaIconaCalendarioOggi();
  document.addEventListener('visibilitychange', () => { if(!document.hidden) aggiornaIconaCalendarioOggi(); });
  inizializzaBarraETastiera();
  applicaTema();
  document.querySelectorAll('.scelta-tema [data-tema]').forEach(b => b.addEventListener('click', () => scegliTema(b.dataset.tema)));
  on('btnTemaVeloce', 'click', cambiaTemaVeloce);
  if(window.matchMedia) try{ matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applicaTema); }catch(e){}
  // La finestra "Modifica turno" stava dentro la scheda Calendario: aperta dalla scheda Turni
  // restava invisibile. Spostata in fondo alla pagina, si apre da qualunque scheda.
  const overlayModello = el('overlayModificaModello');
  if(overlayModello) document.body.appendChild(overlayModello);
  renderModelliTabTurni();
  aggiornaRiassuntoAnagraficaAltro();
  aggiornaRiassuntoAssenzeAltro();
  inizializzaPromemoriaTurno();
  inizializzaWidget();
  inizializzaEsportaCalendario();
  inizializzaSegnalaEAccento();
  setTimeout(() => aggiornaTabelleDalSito(), 4000);
  inizializzaBenvenuto();
  on('btnReportMesePrec', 'click', () => el('btnMesePrec').click());
  on('btnReportMeseSucc', 'click', () => el('btnMeseSucc').click());
  on('tabReport', 'click', renderReportHero);
  const cambiaAnnoStatistiche = d => {
    const campo = el('campoAnnoStatistiche');
    campo.value = (Number(campo.value) || new Date().getFullYear()) + d;
    renderStatistiche();
  };
  on('btnAnnoStatPrec', 'click', () => cambiaAnnoStatistiche(-1));
  on('btnAnnoStatSucc', 'click', () => cambiaAnnoStatistiche(1));

  on('tabTurni', 'click', renderModelliTabTurni);
  on('tabAltro', 'click', aggiornaRiassuntoAnagraficaAltro);
  on('btnNuovoTurnoTab', 'click', () => apriModificaModelloV2(null));
  const listaModelliTab = el('listaModelliTabTurni');
  if(listaModelliTab) listaModelliTab.addEventListener('click', e => {
    const b = e.target.closest('[data-modello-tab]');
    if(b) apriModificaModelloV2(b.dataset.modelloTab || null);
  });
  // Promemoria degli eventi: si rimettono quelli che Android potrebbe aver cancellato e si
  // programmano le prossime volte degli eventi che si ripetono. Con calma, dopo l'avvio.
  setTimeout(() => { riprogrammaPromemoriaEventi(); }, 4000);
  // Piccolo ritardo perché la libreria Google (caricata con "defer") abbia il tempo di essere pronta
  // v3.8.38: prima si aspetta che Google sia pronto, poi si controlla il backup automatico (prima il controllo
  // partiva subito, trovava Google non ancora pronto e rinunciava: sul telefono il backup automatico non partiva mai).
  // Si ricontrolla anche ogni volta che l'app torna in primo piano, non solo all'avvio.
  setTimeout(avviaBackupDriveAutomatico, 800);
  document.addEventListener('visibilitychange', () => { if(!document.hidden) avviaBackupDriveAutomatico(); });
  // Nessun avviso/popup sul backup (tolto su richiesta): si esporta quando si vuole da Backup Dati.

  // "Servizio svolto" in Azioni rapide: salvataggio indipendente (come la nota del giorno),
  // così si può compilare senza dover aprire il pannello completo di modifica turno.
  // Si applica solo a un giorno che ha già un turno: creare un turno "vuoto" solo per questo
  // campo farebbe comparire l'avviso "Turno incompleto" nella card del giorno.
  let timeoutServizioSvolto;
  const _campoServizioSvolto = el('campoServizioSvolto');
  if(_campoServizioSvolto) _campoServizioSvolto.addEventListener('input', () => {
    if(!giornoSelezionato) return;
    clearTimeout(timeoutServizioSvolto);
    timeoutServizioSvolto = setTimeout(() => {
      const testo = el('campoServizioSvolto').value;
      if(!AppState.turni[giornoSelezionato]){
        if(testo) mostraAvviso('Questo giorno non ha ancora un turno: aggiungilo prima con "✏️ Modifica turno del giorno selezionato".');
        return;
      }
      AppState.turni[giornoSelezionato].servizioSvolto = testo;
      salvaTurniStorage();
    }, 400);
  });

  if(!AppState.anagrafica) mostraScheda('anagrafica');

  // Scorciatoie dell'app (icona tenuta premuta sulla home, definite in manifest.json → shortcuts):
  // se l'anagrafica manca, resta prioritario chiederla prima di qualunque altra schermata.
  const scorciatoia = new URLSearchParams(window.location.search).get('scorciatoia');
  if(scorciatoia && AppState.anagrafica){
    if(scorciatoia === 'sequenza') setTimeout(() => el('settingsSequenza')?.click(), 50);
    else if(scorciatoia === 'cedolino') mostraScheda('cedolino');
  }

  el('btnMesePrec').addEventListener('click', () => {
    if(spostaVistaCalendario(-1)) return;
    meseCorrente--; if(meseCorrente < 0){ meseCorrente = 11; annoCorrente--; }
    renderCalendario();
  });
  el('btnMeseSucc').addEventListener('click', () => {
    if(spostaVistaCalendario(1)) return;
    meseCorrente++; if(meseCorrente > 11){ meseCorrente = 0; annoCorrente++; }
    renderCalendario();
  });
  inizializzaVisteCalendario();
  if(typeof inizializzaVoce === 'function') inizializzaVoce();
  if(typeof inizializzaUtilita === 'function') inizializzaUtilita();
  if(typeof avviaIconeLinea === 'function') avviaIconeLinea();
  // v3.8.14: le sezioni "sempre aperte" (Altro per questo giorno, Altri turni, Non usate) non si chiudono.
  document.addEventListener('toggle', e => { const d = e.target; if(d && d.classList && d.classList.contains('sempre-aperto') && !d.open) d.open = true; }, true);
  inizializzaGestiCalendario();
  inizializzaNovita();

  el('etichettaMese').addEventListener('click', () => {
    el('campoVaiMese').value = meseCorrente;
    el('campoVaiAnno').value = annoCorrente;
    el('overlayVaiAMese').hidden = false;
  });
  el('btnChiudiVaiAMese').addEventListener('click', () => { el('overlayVaiAMese').hidden = true; });
  el('overlayVaiAMese').addEventListener('click', e => { if(e.target.id === 'overlayVaiAMese') el('overlayVaiAMese').hidden = true; });
  el('btnVaiAMese').addEventListener('click', () => {
    const meseScelto = Number(el('campoVaiMese').value);
    const annoScelto = Number(el('campoVaiAnno').value);
    if(!annoScelto) return;
    meseCorrente = meseScelto; annoCorrente = annoScelto;
    renderCalendario();
    el('overlayVaiAMese').hidden = true;
  });
  el('btnVaiOggi').addEventListener('click', () => {
    const adesso = new Date();
    meseCorrente = adesso.getMonth(); annoCorrente = adesso.getFullYear();
    giornoSelezionato = dataISO(adesso);
    renderCalendario();
    el('overlayVaiAMese').hidden = true;
  });

  const btnOggiCalendario = el('btnOggiCalendario');
  if(btnOggiCalendario){
    btnOggiCalendario.addEventListener('click', () => {
      const adesso = new Date();
      meseCorrente = adesso.getMonth();
      annoCorrente = adesso.getFullYear();
      giornoSelezionato = dataISO(adesso);
      renderCalendario();
    });
  }
  const btnColoriHeader = el('btnApriColoriHeader');
  if(btnColoriHeader){
    btnColoriHeader.addEventListener('click', () => {
      apriPannelloColori();
    });
  }

  on('btnImpostazioni','click', () => mostraScheda('impostazioni'));
  on('btnImpostazioniBottom','click', () => mostraScheda('impostazioni'));
  on('btnStatisticheBottom','click', () => mostraScheda('statistiche'));
  on('settingsAnagrafica','click', () => mostraScheda('anagrafica'));
  on('settingsTabelle','click', () => mostraScheda('tabelle'));
  on('settingsColori','click', () => {
    const p = el('pannelloColoriTurni');
    if(p && p.hidden) apriPannelloColori();
  });
  on('tabAssenze','click', () => mostraScheda('assenze'));
  on('settingsBackup','click', () => mostraImpostazioniBackup('sezioneBackup'));
  on('settingsDrive','click', () => mostraImpostazioniBackup('sezioneBackupDrive'));
  on('btnChiudiSettingsBackup','click', () => { const p=el('impostazioniBackupPanel'); if(p) p.hidden = true; });

  el('btnAnagrafica').addEventListener('click', () => mostraScheda('anagrafica'));
  on('btnStatistiche','click', () => mostraScheda('statistiche'));
  on('campoAnnoStatistiche','change', renderStatistiche);
  // Anagrafica: si salva da sola a ogni modifica; − e + per anni di servizio e figli.
  on('sezioneAnagrafica','change', e => { if(e.target.matches('select, input')) salvaAnagraficaDaModale(); });
  on('sezioneAnagrafica','click', e => {
    const b = e.target.closest('[data-passo]');
    if(!b) return;
    const campo = el(b.dataset.passo);
    campo.value = Math.max(0, (Number(campo.value) || 0) + Number(b.dataset.delta));
    salvaAnagraficaDaModale();
  });
  on('btnChiudiAnagrafica','click', () => mostraScheda('altro'));
  on('avvisoReportMancanti','click', e => { if(e.target.closest('[data-completa-anagrafica]')) mostraScheda('anagrafica'); });
  el('btnCancellaAnagrafica').addEventListener('click', () => {
    mostraConferma(
      'Questo cancellerà i dati anagrafici salvati (qualifica, anni di servizio, sede, regione, ecc.) e riporterà il form ai valori predefiniti. Turni, assenze, tabelle e cedolini generati non vengono toccati. Continuare?',
      cancellaAnagrafica
    );
  });
  el('campoQualifica').addEventListener('change', aggiornaVisualizzazioneParametro);

  on('btnTabelle','click', () => mostraScheda('tabelle'));
  // Tabelle: si salvano da sole a ogni modifica.
  on('corpoTabelle','change', e => {
    if(e.target.id === 'toggleTabelleAvanzate' || !e.target.matches('input, select')) return;
    leggiTabelleDaModale();
    segnaTabelleSalvate();
    aggiornaRiepilogoMensile();
    if(!el('contenitoreCedolino').hidden) renderCedolino();
  });
  el('btnSalvaTabelle').addEventListener('click', () => { leggiTabelleDaModale(); segnaTabelleSalvate(); });
  on('btnChiudiTabelle','click', () => { leggiTabelleDaModale(); mostraScheda('altro'); });
  el('btnResetTabelle').addEventListener('click', () => {
    mostraConferma('Riportare tutte le tabelle ai valori predefiniti?', () => {
      AppState.tabelle = clonaTabelleConSoglie(TABELLE_PREDEFINITE);
      salvaTabelleStorage();
      renderTabelle();
      segnaTabelleSalvate();
    });
  });

  on('btnNuovaAssenzaTesta','click', () => el('btnAggiungiAssenzaPersonalizzata').click());
  on('btnAggiungiAssenzaPersonalizzata','click', () => {
    AppState.assenze.push({ id: nuovoId(), nome:'Nuova voce', valore:0, unita:'gg', personalizzata:true });
    salvaAssenzeStorage();
    renderAssenze();
  });

  on('filtroCalendarioSelect','change', e => impostaFiltroCalendario(e.target.value));
  on('btnModificaGiornoSelezionatoV2','click', () => { if(giornoSelezionato) apriModaleTurno(giornoSelezionato); });
  on('campoAgendaSotto','change', e => impostaAgendaSotto(e.target.checked));
  on('agendaCalendario','click', clicAgenda);
  if(typeof inizializzaCercaAgenda === 'function') inizializzaCercaAgenda();

  on('settingsSequenza','click', () => mostraScheda('sequenza'));
  on('btnChiudiSequenza','click', () => mostraScheda('turni'));
  const listaPatternSempliceHost = el('listaPatternSempliceV2');
  if(listaPatternSempliceHost) listaPatternSempliceHost.addEventListener('click', (e) => {
    if(e.target.closest('#btnNuovoPatternV2')){ nuovoPatternV2(); return; }
    const continua = e.target.closest('[data-continua-pattern]');
    if(continua){ apriEditorPatternSempliceV2(continua.dataset.continuaPattern, true); return; }
    const card = e.target.closest('[data-modifica-pattern]');
    if(card) apriEditorPatternSempliceV2(card.dataset.modificaPattern);
  });
  on('campoEditorPatternNome','change', rinominaPatternSempliceV2);
  on('btnAggiungiGiornoEditorPatternV2','click', aggiungiGiornoPatternSempliceV2);
  on('btnRimuoviGiornoEditorPatternV2','click', rimuoviGiornoPatternSempliceV2);
  on('btnEliminaPatternV2','click', eliminaPatternSempliceV2);
  on('btnChiudiEditorPatternV2','click', () => { el('overlayEditorPatternV2').hidden = true; renderListaPatternSempliceV2(); });
  on('campoEditorPatternDataInizio','change', () => { editorSeq.meseAnteprima = null; calcolaFaseAutomaticaV2(); aggiornaPassiDueTreV2(); });
  on('campoEditorPatternFino','change', () => { editorSeq.meseAnteprima = null; aggiornaPassiDueTreV2(); });
  on('sceltaFaseSequenza','click', e => { const b = e.target.closest('[data-fase]'); if(!b) return; editorSeq.fase = Number(b.dataset.fase); editorSeq.faseScelta = true; aggiornaPassiDueTreV2(); });
  on('sceltaDurataSequenza','click', e => {
    const b = e.target.closest('[data-durata]'); if(!b) return;
    editorSeq.durata = b.dataset.durata; editorSeq.meseAnteprima = null;
    aggiornaPassiDueTreV2();
    if(editorSeq.durata === 'data' && !el('campoEditorPatternFino').value) el('campoEditorPatternFino').focus();
  });
  const spostaAnteprimaSeq = passo => { const [a, m] = editorSeq.meseAnteprima.split('-').map(Number); const d = new Date(a, m - 1 + passo, 1); editorSeq.meseAnteprima = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; aggiornaPassiDueTreV2(); };
  on('btnAnteprimaSeqPrec','click', () => spostaAnteprimaSeq(-1));
  on('btnAnteprimaSeqSucc','click', () => spostaAnteprimaSeq(1));
  on('campoSeqProteggiAssenze','change', aggiornaPassiDueTreV2);
  on('campoSeqSovrascrivi','change', aggiornaPassiDueTreV2);
  on('btnGeneraEditorPatternV2','click', generaDaEditorPatternV2);
  const cicloPatternHostSemplice = el('cicloPatternV2');
  if(cicloPatternHostSemplice) cicloPatternHostSemplice.addEventListener('click', (e) => {
    if(e.target.closest('[data-aggiungi-giorno]')){ aggiungiGiornoPatternSempliceV2(); return; }
    const btn = e.target.closest('[data-giorno-index]');
    if(!btn) return;
    giornoPatternSelezionatoSemplcieV2 = Number(btn.dataset.giornoIndex);
    renderCicloPatternSempliceV2();
    renderIndennitaGiornoPatternSempliceV2();
  });
  const tavolozzaPatternHostSemplice = el('tavolozzaPatternV2');
  if(tavolozzaPatternHostSemplice) tavolozzaPatternHostSemplice.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-modello-id-pattern]');
    if(btn){ assegnaModelloAGiornoPatternSempliceV2(btn.dataset.modelloIdPattern); renderIndennitaGiornoPatternSempliceV2(); }
  });
  const indennitaPatternHostSemplice = el('corpoIndennitaGiornoPatternV2');
  if(indennitaPatternHostSemplice) indennitaPatternHostSemplice.addEventListener('click', aggiornaIndennitaGiornoPatternSempliceV2);
  on('campoPatternStraordinarioAttivo','change', aggiornaStraordinarioRientroPatternSempliceV2);
  on('campoPatternStraordinarioQuando','change', aggiornaStraordinarioRientroPatternSempliceV2);
  on('campoPatternStraordinarioInizio','change', aggiornaStraordinarioRientroPatternSempliceV2);
  on('campoPatternStraordinarioFine','change', aggiornaStraordinarioRientroPatternSempliceV2);
  on('campoPatternRientroAttivo','change', aggiornaStraordinarioRientroPatternSempliceV2);
  on('campoPatternRientroInizio','change', aggiornaStraordinarioRientroPatternSempliceV2);
  on('campoPatternRientroFine','change', aggiornaStraordinarioRientroPatternSempliceV2);

  el('btnCancellaTurniMese').addEventListener('click', cancellaTurniMese);
  // v3.8.12: il pulsante sta nella scheda Turni (non più sotto il calendario): vale per il mese aperto nel calendario.
  on('btnCancellaTurniTurni', 'click', cancellaTurniMese);

  el('btnEsportaBackup').addEventListener('click', esportaBackup);
  el('btnImportaBackup').addEventListener('click', () => el('campoImportaBackup').click());
  on('btnAnnullaRipristino','click', () => {
    mostraConferma(
      'Vuoi annullare l’ultimo ripristino e recuperare i dati che erano presenti prima di importare il backup?',
      annullaUltimoRipristino,
      'Annulla ripristino'
    );
  });
  el('campoImportaBackup').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if(file){
      try{
        const dati = await leggiBackup(file);
        mostraAnteprimaBackup(file, dati);
        mostraConferma(
          "Il ripristino sostituirà i dati attuali presenti nell'app. Prima di continuare assicurati di avere un backup recente dei dati attuali. Continuare?",
          () => importaBackup(file, dati),
          'Ripristina backup'
        );
      }catch(err){
        const preview=el('backupAnteprima'); if(preview) preview.hidden=true;
        mostraAvviso('Il file selezionato non è un backup valido o è danneggiato.');
      }
    }
    e.target.value = '';
  });

  // v2.97: "Tutte le voci" apre il dettaglio; la scelta resta ricordata per le volte dopo.
  el('btnGeneraCedolino').addEventListener('click', () => {
    TurniPSStorage.setItem(CHIAVE_CEDOLINO_TUTTE_VOCI, cedolinoTutteVoci() ? '0' : '1');
    sincronizzaTutteVociCedolino();
  });
  el('btnGeneraAccreditoConto').addEventListener('click', renderAccreditoConto);
  el('btnStampaCedolino').addEventListener('click', () => {
    if(el('contenitoreCedolino').hidden) mostraTutteVociCedolino(true);
    stampaSezione('contenitoreCedolino');
  });
  on('btnChiudiCedolinoV4','click', () => apriChiudiReport('cedolino'));
  on('btnConguaglioV4','click', () => {
    const box = el('boxConguaglioV4');
    box.hidden = !box.hidden;
    el('btnConguaglioV4').setAttribute('aria-expanded', String(!box.hidden));
    el('btnConguaglioV4').classList.toggle('attivo', !box.hidden);
    if(!box.hidden) el('campoConguagliMese').focus();
  });
  el('btnCancellaAccreditoConto').addEventListener('click', () => {
    el('contenitoreAccreditoConto').hidden = true;
    el('contenitoreAccreditoConto').innerHTML = '';
    el('btnCancellaAccreditoConto').hidden = true;
  });

  el('campoAnnoRiepilogo').value = annoCorrente;
  el('btnCalcolaRiepilogoAnnuale').addEventListener('click', () => {
    const anno = Number(el('campoAnnoRiepilogo').value) || annoCorrente;
    renderRiepilogoAnnuale(anno);
  });
  el('btnCancellaRiepilogoAnnuale').addEventListener('click', () => {
    el('contenitoreRiepilogoAnnuale').hidden = true;
    el('btnCancellaRiepilogoAnnuale').hidden = true;
    el('btnStampaRiepilogoAnnuale').hidden = true;
  });
  el('btnStampaRiepilogoAnnuale').addEventListener('click', () => stampaSezione('contenitoreRiepilogoAnnuale'));
  el('campoCongedo80').addEventListener('input', salvaCongedoParentaleDaCampi);
  el('campoCongedo30').addEventListener('input', salvaCongedoParentaleDaCampi);
  el('campoConguagliMese').addEventListener('input', () => {
    AppState.conguagliPerMese[chiaveMese(annoCorrente, meseCorrente)] = Number(el('campoConguagliMese').value) || 0;
    salvaConguagliStorage();
    renderReportHero();
    if(!el('contenitoreCedolino').hidden) renderCedolino();
  });
  renderStorico();

  // v3.8.16: "Stile calendario" è una scheda dal basso, con l'anteprima dei due stili.
  function chiudiPannelloColori(){
    const p = el('pannelloColoriTurni');
    if(p) p.hidden = true;
    if(el('veloStileCalendario')) el('veloStileCalendario').hidden = true;
  }
  function spiegaCalendarioAColori(){
    const s = el('spiegaCalendarioAColori');
    if(s) s.textContent = calendarioAColoriAttivo() ? 'Acceso: ogni turno con il suo colore' : 'Spento: caselle bianche, turni in nero';
    document.querySelectorAll('.stile-anteprima').forEach(x => x.classList.toggle('senza-colori', !calendarioAColoriAttivo()));
  }
  function apriPannelloColori(){
    const p = el('pannelloColoriTurni');
    if(!p) return;
    p.hidden = false;
    if(el('veloStileCalendario')) el('veloStileCalendario').hidden = false;
    renderColoriTurni();
    el('toggleCalendarioAColori').checked = calendarioAColoriAttivo();
    aggiornaAspettoBlocCoCloriPersonalizzati();
    spiegaCalendarioAColori();
  }
  on('veloStileCalendario', 'click', chiudiPannelloColori);
  // Il blocco di personalizzazione resta visibile e utilizzabile anche a calendario spento
  // (puoi comunque prepararlo in anticipo), solo visivamente attenuato per far capire che non
  // sta avendo effetto finché non riaccendi l'interruttore sopra.
  function aggiornaAspettoBlocCoCloriPersonalizzati(){
    const wrap = el('corpoColoriTurniWrap');
    if(wrap) wrap.style.opacity = calendarioAColoriAttivo() ? '1' : '.45';
  }
  el('toggleCalendarioAColori')?.addEventListener('change', () => {
    const acceso = el('toggleCalendarioAColori').checked;
    TurniPSStorage.setItem(CHIAVE_CALENDARIO_A_COLORI, acceso ? '1' : '0'); aggiornaStatoStrumentiTurni();
    aggiornaClasseCalendarioColori();
    aggiornaAspettoBlocCoCloriPersonalizzati();
    spiegaCalendarioAColori();
    renderCalendario();
  });
  document.querySelectorAll('[data-sigla-classico]').forEach(b => b.addEventListener('click', () => {
    TurniPSStorage.setItem(CHIAVE_SIGLA_CLASSICO, b.dataset.siglaClassico);
    aggiornaClasseCalendarioColori();
    renderCalendario();
  }));
  document.querySelectorAll('[data-stile-calendario]').forEach(b => b.addEventListener('click', () => {
    TurniPSStorage.setItem(CHIAVE_STILE_CALENDARIO, b.dataset.stileCalendario); aggiornaStatoStrumentiTurni();
    aggiornaClasseCalendarioColori();
    renderCalendario();
  }));
  el('btnApriColoriTurni')?.addEventListener('click', () => {
    const p = el('pannelloColoriTurni');
    if(!p) return;
    if(p.hidden) apriPannelloColori();
    else chiudiPannelloColori();
  });
  on('btnChiudiColoriTurni','click', chiudiPannelloColori);
  on('btnChiudiColoriTurni2','click', chiudiPannelloColori);
  el('btnRipristinaColoriTurni').addEventListener('click', () => {
    mostraConferma('Tutti i turni tornano ai colori di partenza (Sera rosa, Pomeriggio arancio, Mattino giallo…). Continuare?', () => {
      AppState.coloriTurni = {};
      CATEGORIE_COLORABILI.forEach(c => { AppState.coloriTurni[c.chiave] = c.predefinito; });
      salvaColoriTurniStorage();
      // Anche il colore scelto a mano sui singoli turni (scheda Turni → modifica) ha la precedenza su quello
      // della categoria: va tolto, altrimenti "Predefiniti" non cambiava nulla nel calendario.
      (AppState.modelliTurno || []).forEach(m => { delete m.colore; });
      salvaModelliTurnoStorage();
      applicaColoriTurni();
      renderColoriTurni();
      if(typeof renderCalendario === 'function') renderCalendario();
      if(typeof renderListaModelliTurniV2 === 'function') renderListaModelliTurniV2();
      if(typeof renderModelliTabTurni === 'function') renderModelliTabTurni();
    });
  });

  el('btnChiudiTurno').addEventListener('click', () => { el('pannelloTurno').hidden = true; });
  on('overlayStraordinarioRapido','click', e => {
    const passo = e.target.closest('[data-passo-ore]');
    if(passo){ const c = el(passo.dataset.passoOre); c.value = Math.max(0, (Number(c.value) || 0) + Number(passo.dataset.delta)) || ''; aggiornaStrRapidoV2(); return; }
    const pd = e.target.closest('.scelta-prima-dopo [data-valore]');
    if(pd){ el('campoStrRapidoPosizione').value = pd.dataset.valore; aggiornaStrRapidoV2(); }
  });
  on('overlayStraordinarioRapido','input', () => aggiornaStrRapidoV2());
  // Finestra "Modifica il giorno": pulsanti che comandano i campi di sempre.
  on('btnSalvaTurnoTesta','click', () => el('btnSalvaTurno').click());
  on('btnApriStraordinario','click', () => { mostraStraordinarioGiorno(true); el('campoStrOre1')?.focus(); });
  on('pannelloTurno','click', e => {
    const tipo = e.target.closest('[data-tipo-giorno]');
    if(tipo){
      modoGiornoEditor = tipo.dataset.tipoGiorno;
      el('campoRiposo').checked = modoGiornoEditor === 'riposo';
      if(modoGiornoEditor !== 'assenza') el('campoAssenzaTipo').value = '';
      aggiornaVisibilitaCampiOrario(); aggiornaAnteprima(); aggiornaEditorGiornoV3();
      return;
    }
    const ass = e.target.closest('[data-assenza-giorno]');
    if(ass){
      el('campoAssenzaTipo').value = ass.dataset.assenzaGiorno;
      el('campoAssenzaTipo').dispatchEvent(new Event('change'));
      aggiornaEditorGiornoV3();
      return;
    }
    const mod = e.target.closest('[data-modello-giorno]');
    if(mod){
      const m = (AppState.modelliTurno || []).find(x => x.id === mod.dataset.modelloGiorno);
      // v3.8.45: «Riposo» sta tra i pulsanti dei turni.
      if(m && m.riposo){
        modoGiornoEditor = 'riposo'; el('campoRiposo').checked = true; el('campoAssenzaTipo').value = '';
        aggiornaVisibilitaCampiOrario(); aggiornaAnteprima(); aggiornaEditorGiornoV3();
        return;
      }
      if(m && el('campoRiposo').checked){
        // Da Riposo a un turno: si riparte pulito, con l'orario del turno scelto.
        modoGiornoEditor = 'turno'; el('campoRiposo').checked = false;
        el('campoOraInizio').value = m.oraInizio; el('campoOraFine').value = m.oraFine; modelloGiornoScelto = m.id;
        azzeraIndennitaGiorno();
        aggiornaVisibilitaCampiOrario(); aggiornaAnteprima(); aggiornaEditorGiornoV3();
        return;
      }
      if(m){
        // v3.8.44: un turno diverso da quello di prima parte senza indennità né straordinario.
        const avevaTurno = !!(el('campoOraInizio').value && el('campoOraFine').value);
        const prima = avevaTurno ? modelloDaOrariGiorno() : null;
        el('campoOraInizio').value = m.oraInizio; el('campoOraFine').value = m.oraFine; modelloGiornoScelto = m.id;
        if(avevaTurno && prima !== m.id) azzeraIndennitaGiorno();
        aggiornaAnteprima(); aggiornaEditorGiornoV3();
      }
      return;
    }
    const bp = e.target.closest('[data-buoni-pasto]');
    if(bp){ el('campoBuoniPastoGiorno').value = bp.dataset.buoniPasto; aggiornaEditorGiornoV3(); return; }
    const ind = e.target.closest('[data-indennita-giorno]');
    if(ind){
      const casella = el(ind.dataset.indennitaGiorno);
      casella.checked = !casella.checked;
      casella.dispatchEvent(new Event('change'));
      aggiornaAnteprima(); aggiornaEditorGiornoV3();
      return;
    }
    const passo = e.target.closest('[data-passo-ore]');
    if(passo){
      const campo = el(passo.dataset.passoOre);
      campo.value = Math.max(0, (Number(campo.value) || 0) + Number(passo.dataset.delta)) || '';
      campo.dispatchEvent(new Event('input'));
      return;
    }
    const pd = e.target.closest('.scelta-prima-dopo [data-valore]');
    if(pd){
      const sel = el(pd.closest('.scelta-prima-dopo').dataset.per);
      sel.value = pd.dataset.valore;
      sel.dispatchEvent(new Event('input'));
      aggiornaEditorGiornoV3();
    }
  });
  on('pannelloTurno','input', () => aggiornaEditorGiornoV3());
  on('pannelloTurno','change', () => aggiornaEditorGiornoV3());

  el('btnAggiungiSecondoStraordinario').addEventListener('click', () => {
    const primo = el('bloccoStrPrimo');
    if(primo && primo.hidden){ primo.hidden = false; el('campoStrOre1')?.focus(); }
    else { el('blocchStrSecondo').hidden = false; el('campoStrOre2')?.focus(); }
    el('btnAggiungiSecondoStraordinario').hidden = !el('blocchStrSecondo').hidden && !(primo && primo.hidden);
    aggiornaAnteprima();
  });
  el('btnRimuoviSecondoStraordinario').addEventListener('click', () => {
    el('campoStrOre2').value = '';
    el('campoStrPosizione2').value = 'prima';
    el('campoStrDopoInizio').value = '';
    el('campoStrDopoFine').value = '';
    el('blocchStrSecondo').hidden = true;
    el('btnAggiungiSecondoStraordinario').hidden = false;
    aggiornaAnteprima();
  });

  el('campoRiposo').addEventListener('change', () => {
    if(el('campoRiposo').checked) el('campoAssenzaTipo').value = '';
    aggiornaVisibilitaCampiOrario(); aggiornaAnteprima();
  });
  el('campoAssenzaTipo').addEventListener('change', () => {
    if(el('campoAssenzaTipo').value) el('campoRiposo').checked = false;
    aggiornaVisibilitaCampiOrario(); aggiornaAnteprima();
  });
  // "Lavorato sul riposo" e "Riposo" sono per definizione incompatibili: se il giorno era di
  // riposo ma ci hai lavorato, la casella "Riposo" va tolta, altrimenti il turno viene comunque
  // trattato come un giorno di riposo puro e la maturazione del recupero non viene mai contata.
  el('campoCompensazioneRiposo').addEventListener('change', () => {
    if(el('campoCompensazioneRiposo').checked) el('campoRiposo').checked = false;
    aggiornaVisibilitaCampiOrario(); aggiornaAnteprima();
  });
  el('campoRCOraInizio').addEventListener('input', aggiornaAnteprima);
  el('campoRCOraFine').addEventListener('input', aggiornaAnteprima);

  el('campoMissione').addEventListener('change', () => {
    const attiva = el('campoMissione').checked;
    el('campoDurataMissioneBox').style.display = attiva ? '' : 'none';
    if(attiva && Number(el('campoDurataMissione').value) === 0){
      // precompilo con le ore totali del turno come punto di partenza, modificabile
      const t = leggiTurnoDalModale();
      const c = classificaTurno(t);
      if(c.oreTotali > 0) el('campoDurataMissione').value = c.oreTotali;
    }
  });

  el('campoOrdinePubblico').addEventListener('change', () => {
    const attivo = el('campoOrdinePubblico').checked;
    el('campoOrdinePubblicoBox').style.display = attivo ? '' : 'none';
    el('campoOPPernottamentoBox').style.display = (attivo && el('campoOPSede').value === 'fuori') ? '' : 'none';
  });
  el('campoOPSede').addEventListener('change', () => {
    el('campoOPPernottamentoBox').style.display = el('campoOPSede').value === 'fuori' ? '' : 'none';
  });

  ['campoOraInizio','campoOraFine','campoStrPrimaInizio','campoStrPrimaFine','campoStrDopoInizio','campoStrDopoFine','campoSecondoOraInizio','campoSecondoOraFine'].forEach(id => {
    el(id).addEventListener('input', aggiornaAnteprima);
  });
  ['campoStrOre1','campoStrPosizione1','campoStrOre2','campoStrPosizione2'].forEach(id => {
    const campo = el(id);
    if(campo) campo.addEventListener('input', aggiornaAnteprima);
  });
  el('campoCompensaStraordinario').addEventListener('change', aggiornaAnteprima);
  el('campoPermessoBreveAttivo').addEventListener('change', () => {
    el('campiPermessoBreve').style.display = el('campoPermessoBreveAttivo').checked ? '' : 'none';
    aggiornaAnteprima();
  });
  el('campoPermessoBreveInizio').addEventListener('input', aggiornaAnteprima);
  el('campoPermessoBreveFine').addEventListener('input', aggiornaAnteprima);
  el('campoRecuperoPermessoBreveAttivo').addEventListener('change', () => {
    el('campiRecuperoPermessoBreve').style.display = el('campoRecuperoPermessoBreveAttivo').checked ? '' : 'none';
    aggiornaAnteprima();
  });
  el('campoRecuperoPermessoBreveInizio').addEventListener('input', aggiornaAnteprima);
  el('campoRecuperoPermessoBreveFine').addEventListener('input', aggiornaAnteprima);
  el('campoSecondoAttivo').addEventListener('change', () => {
    el('campiSecondoSegmento').style.display = el('campoSecondoAttivo').checked ? '' : 'none';
    aggiornaAnteprima();
  });

  el('btnSalvaTurno').addEventListener('click', () => {
    const nuovoTurno = segnaQuandoNuovo(leggiTurnoDalModale(), AppState.turni[giornoSelezionato]);
    const salva = () => {
      AppState.turni[giornoSelezionato] = nuovoTurno;
      salvaTurniStorage();
      el('pannelloTurno').hidden = true;
      renderCalendario();
      mostraToastAnnulla('Giorno salvato');
      if(typeof renderStatistiche==='function' && !el('vistaStatistiche')?.hidden) renderStatistiche();
    };
    if(typeof rilevaSovrapposizioneStraordinario === 'function' && rilevaSovrapposizioneStraordinario(nuovoTurno)){
      mostraConferma('Le ore di straordinario che hai inserito si sovrappongono all\'orario del turno svolto: rischi di contare due volte le stesse ore. Vuoi salvare comunque?', salva, 'Attenzione: orari sovrapposti');
    } else {
      salva();
    }
  });
  on('tabCalendario','click', () => mostraScheda('calendario'));
  on('tabReport','click', () => mostraScheda('report'));
  on('tabTurni','click', () => mostraScheda('turni'));
  on('tabAltro','click', () => mostraScheda('altro'));

  on('btnPersonalizzaReport','click', apriPersonalizzaReport);
  on('reportFondoV4','click', e => { const r = e.target.closest('[data-apri-report]'); if(!r) return; if(!proAttivo() && !reportAperto[r.dataset.apriReport]) apriPaginaPro(); else apriChiudiReport(r.dataset.apriReport); });
  on('btnChiudiPersonalizzaReport','click', () => { el('overlayPersonalizzaReport').hidden = true; });
  on('btnFattoPersonalizzaReport','click', () => {
    AppState.reportBlocchi = {
      prossimoTurno: el('toggleReportProssimoTurno')?.checked !== false,
      riepilogoMese: el('toggleReportRiepilogoMese')?.checked !== false,
      riepilogoOre: el('toggleReportRiepilogoOre')?.checked !== false,
      statistiche: el('toggleReportStatistiche')?.checked !== false,
      cedolino: el('toggleReportCedolino')?.checked !== false
    };
    salvaReportBlocchiStorage();
    applicaVisibilitaReportBlocchi();
    el('overlayPersonalizzaReport').hidden = true;
  });

  // ===================== V60 — Popup rapido + selettore Modelli/Assenze =====================
  on('btnFabAggiungiV2','click', () => {
    // Chiusura di sicurezza: se un overlay precedente (selettore Modelli, straordinario rapido,
    // modifica modello) fosse rimasto aperto per qualche motivo, coprirebbe la matita in modo
    // invisibile — sembrerebbe che il tocco non faccia nulla. Li chiudiamo sempre prima di aprire
    // il popup, anche se erano già chiusi (innocuo in quel caso).
    ['overlaySelettoreModelli','overlayStraordinarioRapido','overlayRientroRapido','overlayModificaModello','overlayEvento','overlayEditorPatternV2'].forEach(id => { const o = el(id); if(o) o.hidden = true; });
    if(!giornoSelezionato) giornoSelezionato = dataISO(new Date());
    giornoPerPopupV2 = giornoSelezionato;
    apriPopupRapidoGiornoV2();
  });
  on('btnPopupAggiungiTurno','click', () => {
    chiudiPopupRapidoGiornoV2();
    // Se il giorno ha già un turno di lavoro, molto probabilmente stai tornando per aggiungere
    // indennità/straordinario, non per riassegnare da capo il turno — apriamo direttamente lì.
    const t = AppState.turni[giornoPerPopupV2];
    const haGiaTurno = !!(t && t.oraInizio && t.oraFine);
    apriSelettoreModelliV2(haGiaTurno ? 'indennita' : 'turni');
  });
  on('btnPopupChiudi','click', () => chiudiPopupRapidoGiornoV2());
  on('btnPopupModifica','click', () => { chiudiPopupRapidoGiornoV2(); if(giornoPerPopupV2) apriModaleTurno(giornoPerPopupV2); });
  on('btnPopupAggiungiEvento','click', () => {
    chiudiPopupRapidoGiornoV2();
    if(!giornoPerPopupV2) return;
    selezionaGiorno(giornoPerPopupV2);
    apriModificaEventoV2(null);
  });
  on('btnChiudiSelettoreModelli','click', () => { el('overlaySelettoreModelli').hidden = true; });
  on('tabSelettoreModelliTurni','click', () => apriSelettoreModelliV2('turni'));
  on('tabSelettoreModelliAssenze','click', () => apriSelettoreModelliV2('assenze'));
  on('tabSelettoreModelliIndennita','click', () => apriSelettoreModelliV2('indennita'));
  const listaModelliTurniHost = el('listaModelliTurni');
  if(listaModelliTurniHost) listaModelliTurniHost.addEventListener('click', (e) => {
    const btnNuovo = e.target.closest('#btnNuovoModelloV2');
    if(btnNuovo){ apriModificaModelloV2(null); return; }
    if(e.target.closest('#btnRientroTurniV2')){ apriRientroRapidoV2(); return; }
    if(e.target.closest('#btnGestisciTurniV2')){ el('overlaySelettoreModelli').hidden = true; mostraScheda('turni'); scrollTo(0, 0); return; }
    const btnMatita = e.target.closest('[data-modifica-modello]');
    if(btnMatita){ apriModificaModelloV2(btnMatita.dataset.modificaModello); return; }
    const btn = e.target.closest('[data-modello]');
    if(btn) applicaModelloV2(btn.dataset.modello);
  });
  const listaModelliAssenzeHost = el('listaModelliAssenze');
  if(listaModelliAssenzeHost) listaModelliAssenzeHost.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-assenza]');
    if(btn) applicaAssenzaV2(btn.dataset.assenza);
  });
  const listaModelliIndennitaHost = el('listaModelliIndennita');
  if(listaModelliIndennitaHost) listaModelliIndennitaHost.addEventListener('click', (e) => {
    if(e.target.closest('#btnIndennitaStraordinarioV2')){ apriStraordinarioRapidoV2(); return; }
    const btn = e.target.closest('[data-indennita]');
    if(btn) applicaIndennitaRapidaV2(btn.dataset.indennita);
  });
  on('btnImpostazioni','click', () => mostraScheda('impostazioni'));
  on('btnChiudiModificaModello','click', () => { el('overlayModificaModello').hidden = true; });
  on('btnSalvaModello','click', salvaModificaModelloV2);
  on('overlayModificaModello','input', () => aggiornaAnteprimaModelloV2());
  on('overlayModificaModello','click', e => { if(e.target.closest('#btnModModelloColoreAutomatico')) setTimeout(aggiornaAnteprimaModelloV2, 0); });
  el('campoModModelloColore').addEventListener('input', () => {
    modelloColoreForzatoV2 = el('campoModModelloColore').value;
    dipingiSwatchModelloV2();
    aggiornaStatoColoreModelloV2();
  });
  on('tavolozzaModello', 'click', e => {
    const b = e.target.closest('[data-colore-tavolozza]'); if(!b) return;
    modelloColoreForzatoV2 = b.dataset.coloreTavolozza;
    el('campoModModelloColore').value = modelloColoreForzatoV2;
    dipingiSwatchModelloV2(); aggiornaStatoColoreModelloV2(); aggiornaAnteprimaModelloV2();
  });
  on('btnModModelloColoreAutomatico','click', () => {
    modelloColoreForzatoV2 = null;
    const m = modelloInModificaV2 ? (AppState.modelliTurno || []).find(x => x.id === modelloInModificaV2) : null;
    el('campoModModelloColore').value = coloreAutomaticoPerModello(m);
    dipingiSwatchModelloV2();
    aggiornaStatoColoreModelloV2();
  });
  on('btnEliminaModello','click', eliminaModelloV2);
  on('btnOrarioBaseModello','click', orarioBaseModelloV2);
  on('btnNuovoEventoGiornoV2','click', () => { chiudiFabGiorno(); apriModificaEventoV2(null); });
  // v3.8.10: pulsante ＋ (Evento, Cambia turno, Assenza, Straordinario).
  on('btnFabGiorno','click', () => { const aperto = !el('menuFabGiorno').hidden; if(aperto) chiudiFabGiorno(); else { if(!giornoSelezionato) selezionaGiorno(dataISO(new Date())); el('menuFabGiorno').hidden = false; el('veloFabGiorno').hidden = false; el('btnFabGiorno').classList.add('aperto'); el('btnFabGiorno').setAttribute('aria-expanded', 'true'); } });
  on('veloFabGiorno','click', chiudiFabGiorno);
  // Straordinario: la scheda piccola (ore prima o dopo il turno), non tutto "Modifica il giorno".
  on('btnModificaGiornoFab','click', () => { chiudiFabGiorno(); if(giornoSelezionato) apriModaleTurno(giornoSelezionato); });
  on('btnStraordinarioGiornoFab','click', () => { chiudiFabGiorno(); if(!giornoSelezionato) return; giornoPerPopupV2 = giornoSelezionato; apriStraordinarioRapidoV2(); });
  on('btnTurnoGiornoV3','click', () => { chiudiFabGiorno(); if(!giornoSelezionato) return; giornoPerPopupV2 = giornoSelezionato; apriSelettoreModelliV2('turni'); });
  on('btnChiudiEvento','click', () => { el('overlayEvento').hidden = true; });
  // Toccando i simboli nel riquadro del giorno si apre la legenda (prima c'era la "i" in alto).
  on('btnChiudiScegliBackupDrive','click', () => { el('overlayScegliBackupDrive').hidden = true; });
  on('btnSalvaEvento','click', salvaEventoV2);
  on('btnEliminaEvento','click', eliminaEventoV2);
  on('btnEliminaEventoGiorno','click', eliminaEventoSoloGiornoV2);
  on('campoEventoRipeti','change', aggiornaVistaRipetiEvento);
  inizializzaFoglioEvento();
  on('btnAttivaNotificheEvento','click', attivaNotifichePromemoria);
  // Tornando dalle impostazioni di Android: si ricontrolla se le notifiche sono state attivate.
  document.addEventListener('visibilitychange', () => {
    if(!document.hidden && el('overlayEvento') && !el('overlayEvento').hidden) controllaPermessiPromemoria();
  });
  const prossimiHost = el('listaProssimiEventiV2');
  if(prossimiHost) prossimiHost.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-evento-giorno]');
    if(btn) apriEventoDaProssimi(btn);
  });
  on('campoEventoTuttoIlGiorno','change', () => {
    aggiornaVistaOrariEvento();
    ridisegnaPromemoriaEvento(null); // ripartono dal valore predefinito del nuovo tipo di evento
  });
  on('btnAggiungiPromemoria','click', () => {
    const tutt = el('campoEventoTuttoIlGiorno').checked;
    if(el('listaPromemoriaEvento').children.length >= MAX_PROMEMORIA_EVENTO){
      mostraToast('Puoi aggiungere al massimo ' + MAX_PROMEMORIA_EVENTO + ' promemoria.', 'avviso'); return;
    }
    // Propone il primo orario non ancora usato (un doppione verrebbe scartato al salvataggio).
    const usati = new Set(leggiPromemoriaDalForm().map(p => p.min));
    const preferiti = tutt ? [0, -1, 1440, 2880, 10080] : [10, 30, 60, 1440, 0, 5, 15, 120];
    const min = preferiti.find(m => !usati.has(m));
    aggiungiRigaPromemoria({ min: min === undefined ? (tutt ? 0 : 10) : min });
    aggiornaTestoPromemoriaEvento();
  });
  on('campoEventoAvvisoDurata','change', aggiornaCampiAvvisoEvento);
  const listaEventiGiornoHost = el('listaEventiGiornoV2');
  if(listaEventiGiornoHost) listaEventiGiornoHost.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-evento-id]');
    if(btn) apriModificaEventoV2(btn.dataset.eventoId, btn.dataset.eventoIso);
  });
  on('btnChiudiStraordinarioRapido','click', () => { el('overlayStraordinarioRapido').hidden = true; });
  on('btnSalvaStraordinarioRapido','click', salvaStraordinarioRapidoV2);
  on('btnChiudiRientroRapido','click', () => { el('overlayRientroRapido').hidden = true; });
  on('btnSalvaRientroRapido','click', salvaRientroRapidoV2);
  on('btnRimuoviRientroRapido','click', rimuoviRientroRapidoV2);
  on('btnStatistiche','click', () => mostraScheda('statistiche'));


  el('btnRimuoviTurno').addEventListener('click', () => {
    delete AppState.turni[giornoSelezionato];
    salvaTurniStorage();
    el('pannelloTurno').hidden = true;
    renderCalendario();
  });
}

// ===================== V60/V78 — Calendario stile "Supershift": funzioni di supporto =====================
// I modelli turno vivono in AppState.modelliTurno (persistente, modificabile e ampliabile) — vedi
// caricaModelliTurno() in storage.js per i 5 di base usati come seme al primo avvio.

let giornoPerPopupV2 = null;
let modelloInModificaV2 = null; // id del modello aperto nel mini-form di modifica/creazione (null = nuovo)

// Tocco su una cella del calendario: se il giorno ha già qualcosa (turno, riposo o assenza),
// apre direttamente il dettaglio/modifica; se è vuoto, propone il popup rapido "+ Turno / + Evento"
// invece di aprire subito il modulo completo.
// Da v2.71 niente popup: il primo tocco seleziona il giorno e lo mostra nel riquadro sotto il
// calendario; un secondo tocco sullo stesso giorno apre "Cosa vuoi aggiungere?".
let ultimoGiornoToccatoV2 = null;
function gestisciTocchGiornoV2(iso){
  if(modoPennello){ dipingiGiorno(iso); return; }
  ['overlaySelettoreModelli','overlayStraordinarioRapido','overlayRientroRapido','overlayModificaModello','overlayEvento','overlayEditorPatternV2'].forEach(id => { const o = el(id); if(o) o.hidden = true; });
  // v3.8: un tocco mostra il giorno nel riquadro sotto il calendario; per cambiarlo ci sono i pulsanti Turno e Modifica.
  ultimoGiornoToccatoV2 = iso;
  selezionaGiorno(iso);
  giornoPerPopupV2 = iso;
  const box = document.querySelector('.riepilogo-giorno-selezionato-box-v2');
  if(box){
    const r = box.getBoundingClientRect();
    if(r.top > innerHeight - 140) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function apriPopupRapidoGiornoV2(){
  const p = el('popupRapidoGiorno');
  if(!p) return;
  const t = AppState.turni[giornoPerPopupV2];
  const haGiaQualcosa = !!(t && (t.oraInizio || t.riposo || t.assenzaTipo));
  el('btnPopupModifica').hidden = !haGiaQualcosa;
  el('dividerPopupModifica').hidden = !haGiaQualcosa;
  p.hidden = false;
  // Il tocco che ha aperto il popup (FAB o cella del calendario) sta ancora "in corso": rimandiamo
  // di un istante l'ascolto dei tocchi fuori dal popup, altrimenti si chiuderebbe da solo appena
  // aperto, scambiando lo stesso tocco per un "tocco fuori".
  setTimeout(() => document.addEventListener('click', chiudiPopupSeTocchiFuori), 0);
}
function chiudiPopupRapidoGiornoV2(){
  const p = el('popupRapidoGiorno');
  if(p) p.hidden = true;
  document.removeEventListener('click', chiudiPopupSeTocchiFuori);
}
function chiudiPopupSeTocchiFuori(e){
  const p = el('popupRapidoGiorno');
  if(!p || p.hidden) return;
  if(p.contains(e.target)) return; // tocco dentro il popup stesso
  // La matita e le celle del calendario gestiscono da sole l'apertura/riapertura del popup per
  // il NUOVO giorno o contesto: se li escludessimo qui, questo stesso "tocco fuori" (che risale
  // fino a qui dopo aver già riaperto correttamente il popup un istante prima) lo richiuderebbe
  // subito di nuovo — esattamente il bug per cui il secondo giorno toccato sembrava non aprire nulla.
  if(e.target.closest('#btnFabAggiungiV2')) return;
  if(e.target.closest('.giorno-cella')) return;
  chiudiPopupRapidoGiornoV2();
}

function apriSelettoreModelliV2(scheda){
  const overlay = el('overlaySelettoreModelli');
  if(!overlay) return;
  overlay.hidden = false;
  const tabs = { turni: el('tabSelettoreModelliTurni'), assenze: el('tabSelettoreModelliAssenze'), indennita: el('tabSelettoreModelliIndennita') };
  const liste = { turni: el('listaModelliTurni'), assenze: el('listaModelliAssenze'), indennita: el('listaModelliIndennita') };
  const attiva = scheda === 'assenze' ? 'assenze' : scheda === 'indennita' ? 'indennita' : 'turni';
  Object.keys(tabs).forEach(k => {
    if(tabs[k]) { tabs[k].classList.toggle('attivo', k === attiva); tabs[k].setAttribute('aria-selected', String(k === attiva)); }
    if(liste[k]) liste[k].hidden = (k !== attiva);
  });
  renderListaModelliTurniV2();
  renderListaModelliAssenzeV2();
  renderListaModelliIndennitaV2();
}

function coloreModelloV2(m){
  if(typeof coloreCategoria !== 'function') return '#E8ECF0';
  // Colore scelto a mano per il modello, altrimenti quello della sua categoria (Sera, Notte...).
  // Prima categoriaTurno veniva chiamata senza data e il risultato ricadeva sempre su "Mattina".
  if(m.colore) return m.colore;
  return coloreAutomaticoPerModello(m);
}

// Lista delle sequenze: striscia con i colori del ciclo; quella in uso dice fin dove arriva e
// si può continuare. Le 4 di base restano sempre in elenco (toccandole si ricreano se eliminate).
function patternInUsoV2(){
  const id = TurniPSStorage.getItem(CHIAVE_SEQUENZA_PATTERN);
  return id ? (AppState.pattern || []).find(p => p.id === id) || null : null;
}
function renderListaPatternSempliceV2(){
  const host = el('listaPatternSempliceV2');
  if(!host) return;
  const modelli = AppState.modelliTurno || [];
  const presenti = AppState.pattern || [];
  const elenco = presenti.concat(PATTERN_BASE_V2.filter(b => !presenti.some(p => p.id === b.id)));
  const inUso = patternInUsoV2();
  const fino = TurniPSStorage.getItem(CHIAVE_SEQUENZA_ULTIMO_GIORNO);
  host.innerHTML = elenco.map(p => {
    const striscia = p.giorni.map(g => { const m = modelli.find(x => x.id === g.modelloId); return `<i style="background:${m ? coloreModelloV2(m) : '#E8ECF0'};${contornoSeChiaro(m ? coloreModelloV2(m) : '#E8ECF0')}"></i>`; }).join('');
    const usato = inUso && inUso.id === p.id;
    const stato = usato
      ? `<small class="stato-attivo">${fino ? 'Generato fino al ' + dataBreve(fino) : 'In uso'}</small><span class="continua-seq" data-continua-pattern="${escapeHtml(p.id)}">▶ Continua</span>`
      : `<small>${p.giorni.length} ${p.giorni.length === 1 ? 'giorno' : 'giorni'} a rotazione</small>`;
    return `<div class="card-sequenza${usato ? ' in-uso' : ''}" data-modifica-pattern="${escapeHtml(p.id)}" role="button" tabindex="0">
      ${usato ? '<span class="badge-in-uso">IN USO</span>' : ''}<strong>${escapeHtml(p.nome)}</strong>
      <span class="striscia-sequenza">${striscia}</span>
      <span class="stato-sequenza">${stato}</span>
    </div>`;
  }).join('') + `<button type="button" class="card-sequenza card-sequenza-nuova" id="btnNuovoPatternV2">＋ Nuova sequenza</button>`;
}

// ===================== Editor del ciclo (solo visualizzazione/modifica, non genera nulla) =====================
let patternInModificaSemplcieV2 = null;
let giornoPatternSelezionatoSemplcieV2 = 0;
// Scelte dei passi 2 e 3 dell'editor
const editorSeq = { fase: 0, faseScelta: false, durata: 'mese3', meseAnteprima: null };

function patternInModificaV2(){ return (AppState.pattern || []).find(x => x.id === patternInModificaSemplcieV2) || null; }

function apriEditorPatternSempliceV2(patternId, continua){
  let p = (AppState.pattern || []).find(x => x.id === patternId);
  if(!p){
    // Una delle 4 sequenze di base eliminata: si ricrea da zero toccandola.
    const seme = PATTERN_BASE_V2.find(x => x.id === patternId);
    if(!seme) return;
    p = { id:seme.id, nome:seme.nome, giorni: seme.giorni.map(g => ({ modelloId:g.modelloId, indennita: g.indennita || [], secondoTurno: g.secondoTurno || null })) };
    AppState.pattern.push(p);
    salvaPatternStorage();
  }
  mostraScheda('sequenza');
  patternInModificaSemplcieV2 = patternId;
  giornoPatternSelezionatoSemplcieV2 = 0;
  el('titoloEditorPatternV2').textContent = p.nome;
  el('campoEditorPatternNome').value = p.nome;
  // Da quando: per la sequenza in uso, "Continua" riparte dal giorno dopo l'ultimo generato.
  const inUso = patternInUsoV2();
  const fino = TurniPSStorage.getItem(CHIAVE_SEQUENZA_ULTIMO_GIORNO);
  let inizio = dataISO(new Date());
  if(continua && inUso && inUso.id === p.id && fino){
    const d = new Date(fino + 'T12:00:00'); d.setDate(d.getDate() + 1); inizio = dataISO(d);
  }
  el('campoEditorPatternDataInizio').value = inizio;
  el('campoEditorPatternFino').value = '';
  editorSeq.faseScelta = false;
  editorSeq.durata = 'mese3';
  editorSeq.meseAnteprima = null;
  calcolaFaseAutomaticaV2();
  renderCicloPatternSempliceV2();
  renderTavolozzaPatternSempliceV2();
  renderIndennitaGiornoPatternSempliceV2();
  aggiornaPassiDueTreV2();
  el('overlayEditorPatternV2').hidden = false;
  el('overlayEditorPatternV2').querySelector('.modale-corpo').scrollTop = 0;
}

// Se questa sequenza è quella in uso, la fase del giorno scelto si conosce già.
function calcolaFaseAutomaticaV2(){
  const p = patternInModificaV2();
  if(!p || editorSeq.faseScelta) return;
  const inUso = patternInUsoV2();
  const ancora = TurniPSStorage.getItem(CHIAVE_SEQUENZA_ANCORA);
  const inizio = el('campoEditorPatternDataInizio').value;
  editorSeq.fase = inUso && inUso.id === p.id && ancora && inizio ? faseCicloIl(ancora, inizio, p.giorni.length) : 0;
}

// Intervallo da generare secondo "Fino a quando" (fine compresa).
function intervalloEditorSeqV2(){
  const inizioIso = el('campoEditorPatternDataInizio').value;
  if(!inizioIso) return null;
  const inizio = new Date(inizioIso + 'T12:00:00');
  let fine = new Date(inizio);
  switch(editorSeq.durata){
    case 'mese': fine.setMonth(fine.getMonth() + 1); fine.setDate(fine.getDate() - 1); break;
    case 'mese3': fine.setMonth(fine.getMonth() + 3); fine.setDate(fine.getDate() - 1); break;
    case 'mese6': fine.setMonth(fine.getMonth() + 6); fine.setDate(fine.getDate() - 1); break;
    case 'fineanno': fine = new Date(inizio.getFullYear(), 11, 31, 12); break;
    case 'data': {
      const v = el('campoEditorPatternFino').value;
      if(!v) return null;
      fine = new Date(v + 'T12:00:00');
      break;
    }
  }
  const giorni = Math.round((fine - inizio) / 86400000) + 1;
  if(giorni < 1) return null;
  return { inizioIso, fineIso: dataISO(fine), giorni: Math.min(giorni, 731) };
}

function nomeBreveModelloSeq(m){ return m ? (NOME_BREVE_CATEGORIA[m.id] || m.nome) : '?'; }

// Passo 2 (scelte) e passo 3 (anteprima del mese, interruttori, pulsante).
function aggiornaPassiDueTreV2(){
  const p = patternInModificaV2();
  if(!p) return;
  const modelli = AppState.modelliTurno || [];
  if(editorSeq.fase >= p.giorni.length) editorSeq.fase = 0;
  el('sceltaFaseSequenza').innerHTML = p.giorni.map((g, i) => {
    const m = modelli.find(x => x.id === g.modelloId);
    const scelta = i === editorSeq.fase;
    const colore = m ? coloreModelloV2(m) : '#888';
    return `<button type="button" data-fase="${i}" class="${scelta ? 'attivo' : ''}" ${scelta ? `style="background:${colore};${contornoSeChiaro(colore)};border-color:${colore};color:${testoSuColore(colore)}"` : ''}>${p.giorni.length > 5 ? (i + 1) + '° ' : ''}${escapeHtml(nomeBreveModelloSeq(m))}</button>`;
  }).join('');
  el('sceltaDurataSequenza').querySelectorAll('[data-durata]').forEach(b => b.classList.toggle('attivo', b.dataset.durata === editorSeq.durata));
  el('campoEditorPatternFino').hidden = editorSeq.durata !== 'data';

  const intervallo = intervalloEditorSeqV2();
  const proteggi = el('campoSeqProteggiAssenze').checked;
  const sovrascrivi = el('campoSeqSovrascrivi').checked;
  // Conteggi sull'intervallo intero
  let conTurno = 0, conAssenza = 0;
  if(intervallo){
    const d = new Date(intervallo.inizioIso + 'T12:00:00');
    for(let i = 0; i < intervallo.giorni; i++){
      const t = AppState.turni[dataISO(d)];
      if(t && t.assenzaTipo) conAssenza++; else if(t) conTurno++;
      d.setDate(d.getDate() + 1);
    }
  }
  el('testoSeqSovrascrivi').innerHTML = `Sovrascrivi i turni già presenti${conTurno ? ` <small>(${conTurno} ${conTurno === 1 ? 'giorno' : 'giorni'})</small>` : ''}`;

  // Anteprima di un mese
  const base = editorSeq.meseAnteprima || (intervallo ? intervallo.inizioIso.slice(0, 7) : dataISO(new Date()).slice(0, 7));
  editorSeq.meseAnteprima = base;
  const [anno, mese] = base.split('-').map(Number);
  el('anteprimaSeqMese').textContent = `${NOMI_MESI[mese - 1]} ${anno}`;
  const primo = new Date(anno, mese - 1, 1, 12);
  const vuoti = (primo.getDay() + 6) % 7;
  const giorniMese = new Date(anno, mese, 0).getDate();
  let html = ['L','M','M','G','V','S','D'].map(x => `<i>${x}</i>`).join('') + '<span></span>'.repeat(vuoti);
  for(let g = 1; g <= giorniMese; g++){
    const iso = `${base}-${String(g).padStart(2, '0')}`;
    const t = AppState.turni[iso];
    const dentro = intervallo && iso >= intervallo.inizioIso && iso <= intervallo.fineIso;
    if(!dentro){ html += `<span class="g-fuori">${g}</span>`; continue; }
    if(t && t.assenzaTipo && proteggi){
      const voce = (AppState.assenze || []).find(a => a.id === t.assenzaTipo);
      html += `<span class="g-resta"><em>${g}</em>${escapeHtml(siglaAssenza(voce ? voce.nome : 'Assenza'))}</span>`; continue;
    }
    if(t && !t.assenzaTipo && !sovrascrivi){ html += `<span class="g-resta"><em>${g}</em>resta</span>`; continue; }
    const scarto = Math.round((new Date(iso + 'T12:00:00') - new Date(intervallo.inizioIso + 'T12:00:00')) / 86400000);
    const giorno = p.giorni[(editorSeq.fase + scarto) % p.giorni.length];
    const m = modelli.find(x => x.id === giorno.modelloId);
    const colore = m ? coloreModelloV2(m) : '#E8ECF0';
    html += `<span style="background:${colore};${contornoSeChiaro(colore)};color:${testoSuColore(colore)}"><em>${g}</em>${escapeHtml(m ? (m.sigla || nomeBreveModelloSeq(m).slice(0, 3)) : '?')}</span>`;
  }
  el('anteprimaSeqGriglia').innerHTML = html;
  const note = [];
  if(conAssenza) note.push(proteggi ? `${conAssenza} ${conAssenza === 1 ? 'giorno di assenza resta' : 'giorni di assenza restano'} com'${conAssenza === 1 ? 'è' : 'erano'} (tratteggiati).` : `Attenzione: ${conAssenza === 1 ? 'verrà cancellata 1 assenza' : `verranno cancellate ${conAssenza} assenze`}.`);
  if(conTurno && !sovrascrivi) note.push(`${conTurno} ${conTurno === 1 ? 'giorno con un turno resta' : 'giorni con un turno restano'} com'${conTurno === 1 ? 'è' : 'erano'}.`);
  el('anteprimaSeqNota').textContent = note.join(' ');
  const btn = el('btnGeneraEditorPatternV2');
  btn.disabled = !intervallo;
  btn.textContent = intervallo ? `Genera ${intervallo.giorni} ${intervallo.giorni === 1 ? 'giorno' : 'giorni'} · fino al ${dataBreve(intervallo.fineIso)}` : 'Scegli fino a quando';
}

function generaDaEditorPatternV2(){
  const p = patternInModificaV2();
  const sequenza = sequenzaDaPatternV2(patternInModificaSemplcieV2);
  const intervallo = intervalloEditorSeqV2();
  if(!p || !sequenza || !sequenza.length){ mostraAvviso('Questa sequenza non ha giorni da generare.'); return; }
  if(!intervallo){ mostraAvviso('Scegli fino a quando generare.'); return; }
  const scritti = generaTurniDaCiclo({
    sequenza, dataInizioIso: intervallo.inizioIso, numeroGiorni: intervallo.giorni, fase: editorSeq.fase,
    proteggiAssenze: el('campoSeqProteggiAssenze').checked, sovrascrivi: el('campoSeqSovrascrivi').checked, patternId: p.id
  });
  el('overlayEditorPatternV2').hidden = true;
  const d = new Date(intervallo.inizioIso + 'T12:00:00');
  annoCorrente = d.getFullYear();
  meseCorrente = d.getMonth();
  giornoSelezionato = intervallo.inizioIso;
  mostraScheda('calendario');
  renderCalendario();
  renderListaPatternSempliceV2();
  mostraToast(`${p.nome}: ${scritti} ${scritti === 1 ? 'giorno generato' : 'giorni generati'} fino al ${dataBreve(intervallo.fineIso)}`, 'successo', 4000);
}

function renderCicloPatternSempliceV2(){
  const host = el('cicloPatternV2');
  const p = patternInModificaV2();
  if(!host || !p) return;
  const modelli = AppState.modelliTurno || [];
  host.innerHTML = p.giorni.map((g, i) => {
    const m = modelli.find(x => x.id === g.modelloId);
    const colore = m ? coloreModelloV2(m) : '#E8ECF0';
    const forte = colore; // v2.92.1: colore esatto, come nel calendario
    const icone = (g.indennita || []).slice(0, 2).map(k => iconaIndennita(k)).join('') + (g.straordinario ? iconaIndennita('straordinario') : '');
    return `<button type="button" class="giorno-ciclo-v3${i === giornoPatternSelezionatoSemplcieV2 ? ' selezionato' : ''}" data-giorno-index="${i}">
      <small>${i + 1}°</small><b style="background:${forte};${contornoCicloSenza(forte, 'basso')};color:${testoSuColore(forte)}">${escapeHtml(nomeBreveModelloSeq(m))}</b><span style="background:${colore};${contornoCicloSenza(colore, 'alto')};color:${testoSuColore(colore)}">${icone || '&nbsp;'}</span>
    </button>`;
  }).join('') + '<button type="button" class="giorno-ciclo-v3 giorno-ciclo-aggiungi" data-aggiungi-giorno aria-label="Aggiungi un giorno al ciclo">＋</button>';
  el('btnRimuoviGiornoEditorPatternV2').hidden = p.giorni.length <= 1;
  aggiornaPassiDueTreV2();
}

// Mostra la lista delle indennità fisse per il giorno del ciclo ATTUALMENTE selezionato — nascosta
// del tutto se quel giorno è un Riposo (non ha senso spuntare indennità su un giorno libero).
function renderIndennitaGiornoPatternSempliceV2(){
  const box = el('indennitaGiornoPatternV2');
  const corpo = el('corpoIndennitaGiornoPatternV2');
  const p = (AppState.pattern || []).find(x => x.id === patternInModificaSemplcieV2);
  if(!box || !corpo || !p) return;
  const giorno = p.giorni[giornoPatternSelezionatoSemplcieV2];
  if(!giorno){ box.hidden = true; return; }
  const modello = (AppState.modelliTurno || []).find(m => m.id === giorno.modelloId);
  if(!modello || modello.riposo){ box.hidden = true; return; }
  box.hidden = false;
  const attive = giorno.indennita || [];
  el('titoloIndennitaGiornoPatternV2').textContent = `${giornoPatternSelezionatoSemplcieV2 + 1}° giorno (${modello.nome}): cosa c'è sempre`;
  corpo.innerHTML = INDENNITA_RAPIDE_V2.map(x => `<button type="button" data-indennita-pattern="${x.chiave}" class="${attive.includes(x.chiave) ? 'attivo' : ''}" aria-pressed="${attive.includes(x.chiave) ? 'true' : 'false'}">${iconaIndennita(x.chiave)}${escapeHtml(x.nome)}</button>`).join('');

  const str = giorno.straordinario || null;
  el('campoPatternStraordinarioAttivo').checked = !!str;
  el('campiPatternStraordinario').hidden = !str;
  el('campoPatternStraordinarioQuando').value = str ? (str.quando || 'dopo') : 'dopo';
  el('campoPatternStraordinarioInizio').value = str ? (str.oraInizio || '') : '';
  el('campoPatternStraordinarioFine').value = str ? (str.oraFine || '') : '';

  const rientro = giorno.secondoTurno || null;
  el('campoPatternRientroAttivo').checked = !!rientro;
  el('campiPatternRientro').hidden = !rientro;
  el('campoPatternRientroInizio').value = rientro ? (rientro.oraInizio || '') : '';
  el('campoPatternRientroFine').value = rientro ? (rientro.oraFine || '') : '';
}

// Legge i campi di straordinario/rientro dal form e li salva sul giorno selezionato del pattern.
function aggiornaStraordinarioRientroPatternSempliceV2(){
  const p = (AppState.pattern || []).find(x => x.id === patternInModificaSemplcieV2);
  if(!p) return;
  const giorno = p.giorni[giornoPatternSelezionatoSemplcieV2];
  if(!giorno) return;

  const strAttivo = el('campoPatternStraordinarioAttivo').checked;
  el('campiPatternStraordinario').hidden = !strAttivo;
  giorno.straordinario = strAttivo ? {
    quando: el('campoPatternStraordinarioQuando').value,
    oraInizio: el('campoPatternStraordinarioInizio').value,
    oraFine: el('campoPatternStraordinarioFine').value
  } : null;

  const rientroAttivo = el('campoPatternRientroAttivo').checked;
  el('campiPatternRientro').hidden = !rientroAttivo;
  giorno.secondoTurno = rientroAttivo ? {
    oraInizio: el('campoPatternRientroInizio').value,
    oraFine: el('campoPatternRientroFine').value
  } : null;

  salvaPatternStorage();
}

function aggiornaIndennitaGiornoPatternSempliceV2(e){
  const b = e && e.target.closest('[data-indennita-pattern]');
  if(!b) return;
  b.classList.toggle('attivo');
  b.setAttribute('aria-pressed', b.classList.contains('attivo') ? 'true' : 'false');
  const p = (AppState.pattern || []).find(x => x.id === patternInModificaSemplcieV2);
  if(!p) return;
  const giorno = p.giorni[giornoPatternSelezionatoSemplcieV2];
  if(!giorno) return;
  const spuntate = Array.from(el('corpoIndennitaGiornoPatternV2').querySelectorAll('[data-indennita-pattern].attivo')).map(c => c.dataset.indennitaPattern);
  giorno.indennita = spuntate;
  salvaPatternStorage();
  renderCicloPatternSempliceV2(); // aggiorna il 🛡️ sul giorno nel ciclo
}

function renderTavolozzaPatternSempliceV2(){
  const host = el('tavolozzaPatternV2');
  if(!host) return;
  host.innerHTML = (AppState.modelliTurno || []).map(m => {
    const colore = coloreModelloV2(m);
    const forte = colore; // v2.92.1: colore esatto, come nel calendario
    return `<button type="button" class="tavolozza-pattern-v3" data-modello-id-pattern="${escapeHtml(m.id)}" style="background:${forte};${contornoSeChiaro(forte)};color:${testoSuColore(forte)}" title="${escapeHtml(m.nome)}">${escapeHtml(nomeBreveModelloSeq(m))}</button>`;
  }).join('');
}

function assegnaModelloAGiornoPatternSempliceV2(modelloId){
  const p = (AppState.pattern || []).find(x => x.id === patternInModificaSemplcieV2);
  if(!p) return;
  const giorno = p.giorni[giornoPatternSelezionatoSemplcieV2];
  if(!giorno) return;
  giorno.modelloId = modelloId;
  salvaPatternStorage();
  renderCicloPatternSempliceV2();
}

function rinominaPatternSempliceV2(){
  const p = (AppState.pattern || []).find(x => x.id === patternInModificaSemplcieV2);
  if(!p) return;
  const nome = el('campoEditorPatternNome').value.trim();
  if(!nome) return;
  p.nome = nome;
  salvaPatternStorage();
  el('titoloEditorPatternV2').textContent = 'Ciclo — ' + nome;
  renderListaPatternSempliceV2();
}

function aggiungiGiornoPatternSempliceV2(){
  const p = (AppState.pattern || []).find(x => x.id === patternInModificaSemplcieV2);
  if(!p) return;
  const primoModello = (AppState.modelliTurno || [])[0];
  p.giorni.push({ modelloId: primoModello ? primoModello.id : '', indennita: [] });
  giornoPatternSelezionatoSemplcieV2 = p.giorni.length - 1;
  salvaPatternStorage();
  renderCicloPatternSempliceV2();
  renderIndennitaGiornoPatternSempliceV2();
  renderListaPatternSempliceV2();
}

function rimuoviGiornoPatternSempliceV2(){
  const p = (AppState.pattern || []).find(x => x.id === patternInModificaSemplcieV2);
  if(!p) return;
  if(p.giorni.length <= 1){ mostraAvviso('Il ciclo deve avere almeno un giorno: non puoi togliere l\'ultimo rimasto.'); return; }
  p.giorni.splice(giornoPatternSelezionatoSemplcieV2, 1);
  giornoPatternSelezionatoSemplcieV2 = Math.max(0, Math.min(giornoPatternSelezionatoSemplcieV2, p.giorni.length - 1));
  salvaPatternStorage();
  renderCicloPatternSempliceV2();
  renderIndennitaGiornoPatternSempliceV2();
  renderListaPatternSempliceV2();
}

function nuovoPatternV2(){
  const primoModello = (AppState.modelliTurno || [])[0];
  const p = { id:'pattern_' + Date.now(), nome:'Nuova sequenza', giorni:[{ modelloId: primoModello ? primoModello.id : '', indennita:[] }] };
  AppState.pattern.push(p);
  salvaPatternStorage();
  apriEditorPatternSempliceV2(p.id);
}

function eliminaPatternSempliceV2(){
  if(!patternInModificaSemplcieV2) return;
  mostraConferma('Eliminare definitivamente questa sequenza? I turni già generati sul calendario non verranno toccati.', () => {
    if(TurniPSStorage.getItem(CHIAVE_SEQUENZA_PATTERN) === patternInModificaSemplcieV2) TurniPSStorage.removeItem(CHIAVE_SEQUENZA_PATTERN);
    AppState.pattern = AppState.pattern.filter(p => p.id !== patternInModificaSemplcieV2);
    salvaPatternStorage();
    el('overlayEditorPatternV2').hidden = true;
    renderListaPatternSempliceV2();
  });
}


// Report: in cima quanto arriva sul conto il mese dopo quello visualizzato, più ore e netto
// dello straordinario. Stessi calcoli di "Cosa arriva sul conto" e del riepilogo ore.
// v3.8.56: sezione «Congedo parentale» del Report: i due importi (80% e 30%) del mese, scritti dall'utente.
function aggiornaSezioneCongedoParentale(){
  const c = importoCongedoParentale(annoCorrente, meseCorrente);
  const c80 = el('campoCongedo80'), c30 = el('campoCongedo30'), stato = el('statoCongedoParentale');
  if(!c80 || !c30) return;
  if(document.activeElement !== c80) c80.value = c.p80 ? String(c.p80) : '';
  if(document.activeElement !== c30) c30.value = c.p30 ? String(c.p30) : '';
  if(stato){ stato.textContent = c.totale > 0 ? `−${euro(c.totale)}` : 'Aggiungi'; stato.classList.toggle('attivo', c.totale > 0); }
}
function salvaCongedoParentaleDaCampi(){
  const k = chiaveMese(annoCorrente, meseCorrente);
  const p80 = Math.max(0, Number(el('campoCongedo80').value) || 0), p30 = Math.max(0, Number(el('campoCongedo30').value) || 0);
  if(p80 > 0 || p30 > 0) AppState.congedoParentalePerMese[k] = { p80, p30 }; else delete AppState.congedoParentalePerMese[k];
  salvaCongedoParentaleStorage();
  renderReportHero(true);
}
function renderReportHero(soloRiquadro){
  if(typeof aggiornaAvvisiDatiMancanti === 'function') aggiornaAvvisiDatiMancanti();
  const box = el('reportHero');
  if(!box) return;
  el('reportMeseEtichetta').textContent = `${NOMI_MESI[meseCorrente]} ${annoCorrente}`;
  try{
    const f = v => typeof euro === 'function' ? euro(v) : `${Number(v || 0).toFixed(2)} €`;
    // Quanto arriva sul conto NEL mese visualizzato: stipendio del mese prima + accessorie di due mesi prima.
    const acc = generaAccreditoConto(annoCorrente, meseCorrente);
    const precedente = NOMI_MESI[(meseCorrente + 11) % 12].toLowerCase();
    const dueMesiPrima = NOMI_MESI[(meseCorrente + 10) % 12].toLowerCase();
    const lordo = round2((acc.fisseBase || 0) + (acc.tredicesimaAccredito || 0) + (acc.accessorieLorde || 0));
    const congedo = acc.congedoParentale || { p80: 0, p30: 0, totale: 0 };
    const trattenute = round2(lordo - acc.netto - congedo.totale); // tasse e contributi, senza il congedo parentale
    box.innerHTML = `
      <div class="report-hero-et">💰 Arriva sul conto a ${NOMI_MESI[meseCorrente].toLowerCase()} <span class="tag-importo tag-netto">netto</span> <span class="report-hero-stima">stima</span></div>
      <div class="report-hero-cifra">${f(acc.netto)}</div>
      <div class="report-hero-righe">
        <div title="Stipendio di ${precedente}"><span>Stipendio</span><b>${f(acc.fisseBase)}</b></div>
        ${acc.tredicesimaAccredito > 0 ? `<div><span>Tredicesima</span><b>${f(acc.tredicesimaAccredito)}</b></div>` : ''}
        <div title="Indennità e straordinari di ${dueMesiPrima}"><span>Indennità</span><b>${f(acc.accessorieLorde)}</b></div>
        <div class="meno"><span>Tasse</span><b>−${f(trattenute)}</b></div>
        ${congedo.totale > 0 ? `<div class="meno" title="Quanto in meno prendi questo mese per il congedo parentale (lo scrivi tu)"><span>Congedo parentale</span><b>−${f(congedo.totale)}</b></div>` : ''}
      </div>
      <div class="report-hero-spiega">Stipendio di ${precedente} + indennità di ${dueMesiPrima}${congedo.totale > 0 ? ' · meno il congedo parentale' : ''}</div>`;
    box.hidden = false;
    aggiornaSezioneCongedoParentale();
  }catch(e){
    console.warn('Riquadro Report non calcolato:', e);
    box.hidden = true;
  }
  if(soloRiquadro === true) return; // mentre scrivi l'importo non rifaccio il resto: i campi restano aperti e col cursore
  try{ renderMeseV3(); }catch(e){ console.warn('Il mese non calcolato:', e); }
  try{ renderCedolinoRiassuntoV3(); }catch(e){ console.warn('Cedolino non calcolato:', e); }
}

// "Il mese": riquadri, straordinario (lordo → netto), ore divise per fascia con barretta,
// indennità con giorni ed euro (lorde), buoni pasto a parte. Le voci a zero non compaiono.
let meseMostraZeriV3 = false;
let congedoParentaleAperto = false;
function renderMeseV3(){
  const host = el('meseDettaglioV3');
  if(!host) return;
  const f = v => euro(v), h = oreEMinuti;
  const r = calcolaRiepilogoOreMese(annoCorrente, meseCorrente), t = r.tot;
  const c = calcolaCompetenze(annoCorrente, meseCorrente), a = c.accessorie;
  const ns = calcolaEffettoNettoStraordinario(annoCorrente, meseCorrente);
  const mese = NOMI_MESI[meseCorrente].toLowerCase(), pag = NOMI_MESI[(meseCorrente + 2) % 12].toLowerCase();
  const str = t.strDiurno + t.strNotturno + t.strFestivo + t.strNotturnoFestivo;
  const ore = t.ordinarie + t.notturne + t.festive + t.domenicali + t.notturneFestive + str;
  el('meseTileTurni').textContent = r.giorniPresenzaEffettiva;
  el('meseTileRiposi').textContent = r.riposi;
  // Nelle caselle in alto le ore in formato orologio (148:25), perché stiano su una riga.
  el('meseTileOre').textContent = formatOreMinuti(ore);
  el('meseTileStraordinario').textContent = formatOreMinuti(str);
  const righeOre = [
    ['Diurne feriali', t.ordinarie, 'diurne', ''],
    ['Serali e notturne', t.notturne, 'notturne', ''],
    ['Festive e domeniche', t.festive + t.domenicali + t.notturneFestive, 'festive', t.notturneFestive ? `di cui ${h(t.notturneFestive)} notturne festive` : ''],
    ['Straordinario', str, 'straordinario', [t.strDiurno && `${h(t.strDiurno)} diurno`, t.strNotturno && `${h(t.strNotturno)} notturno`, t.strFestivo && `${h(t.strFestivo)} festivo`, t.strNotturnoFestivo && `${h(t.strNotturnoFestivo)} notturno festivo`].filter(Boolean).join(' · ')]
  ].filter(x => meseMostraZeriV3 || x[1] > 0);
  const strLordo = round2(a.strDiurno + a.strNotturno + a.strFestivo + a.strNotturnoFestivo);
  const ind = [
    [iconaIndennita('servizioEsterno'), 'Servizio esterno', `${r.servizioEsterno} gg`, a.indServizioEsterno],
    [iconaIndennita('controlloTerritorio'), 'Controllo territorio', `${r.giorniControlloTerritorioSerali} serali · ${r.giorniControlloTerritorioNotturni} notturni`, a.indControlloTerritorio],
    ['🌙', 'Turni notturni', '', a.indTurnoNotturno],
    ['📅', 'Festivi lavorati', `${r.turniFestiviLavorati} turni`, (a.indFestiva || 0) + (a.indFestivitaParticolare || 0)],
    [iconaIndennita('ordinePubblico'), 'Ordine pubblico', `${r.ordinePubblico}`, a.indOP],
    [iconaIndennita('reperibilita'), 'Reperibilità', `${r.reperibilita}`, a.indReperibilita],
    [iconaIndennita('missione'), 'Missioni', `${r.missioni}`, a.indMissioni],
    [iconaIndennita('cambioTurno'), 'Cambio turno', `tutto il ${annoCorrente - 1}`, a.indCambioTurno],
    [iconaIndennita('compensazioneRiposo'), 'Lavorato sul riposo', `${r.turniCompensazioneRiposo}`, a.indCompensazioneRiposo],
    [iconaIndennita('straordinario'), 'Straordinario', h(str), strLordo]
  ].filter(x => meseMostraZeriV3 || x[3] > 0);
  const totInd = round2(ind.reduce((s, x) => s + (x[3] || 0), 0));
  // v3.3: il cambio turno si paga a luglio dell'anno dopo: qui quanti nel mese e nell'anno, e quanto varranno.
  let cambiAnno = 0;
  for(let m = 0; m < 12; m++) cambiAnno += calcolaRiepilogoOreMese(annoCorrente, m).turniCambioTurno || 0;
  // Netto: totale dal cedolino rifatto senza accessorie; per voce, in proporzione al lordo.
  const na = calcolaNettoAccessorie(annoCorrente, meseCorrente);
  const quotaNetta = na.lordo > 0 ? na.netto / na.lordo : 0;
  const nettoVoce = v => Math.round((v || 0) * quotaNetta);
  const ciSonoZeri = !meseMostraZeriV3 && ([t.ordinarie, t.notturne, t.festive + t.domenicali + t.notturneFestive, str].some(v => !v) || [a.indOP, a.indReperibilita, a.indMissioni, a.indCambioTurno].some(v => !v));
  // v2.94: tutto compatto. Ore in una barra unica con la legenda; indennità una riga ciascuna;
  // la spiegazione del netto si apre con la "i"; buoni pasto, cedolino e statistiche in fondo.
  const fasce = [['Diurne', t.ordinarie, 'diurne'], ['Serali/notturne', t.notturne, 'notturne'],
    ['Festive', t.festive + t.domenicali + t.notturneFestive, 'festive', t.notturneFestive ? ` (${h(t.notturneFestive)} nott.)` : ''], ['Straord.', str, 'straordinario']]
    .filter(x => meseMostraZeriV3 || x[1] > 0);
  // Il blocco con i campi del congedo parentale torna nel ricovero prima di rifare tutto, così non si perde.
  const congedoBlocco = el('sezioneCongedoParentale'), congedoRicovero = el('ricoveroCongedoParentale');
  if(congedoBlocco && congedoRicovero) congedoRicovero.appendChild(congedoBlocco);
  host.innerHTML = `
    <div class="mese-ore-v4">
      <div class="mese-ore-testa-v4"><span>Ore lavorate</span><b>${h(ore)}</b></div>
      ${ore > 0 ? `<div class="mese-barra-v4">${fasce.filter(x => x[1] > 0).map(([, v, cls]) => `<i class="${cls}" style="width:${(v / ore * 100).toFixed(1)}%"></i>`).join('')}</div>
      <div class="mese-legenda-v4">${fasce.map(([n, v, cls, extra]) => `<span><i class="${cls}"></i>${n} <b>${h(v)}</b>${extra || ''}</span>`).join('')}</div>` : '<p class="sotto-titolo" style="margin:0">Nessuna ora in questo mese.</p>'}
    </div>
    <div class="mese-gruppo-v3 mese-ind-box-v4"><h3>Indennità del mese</h3>
      ${ind.length ? `<div class="mese-ind-testa-v3"><span></span><span></span><span>lordo</span><span>netto</span></div>` : ''}
      ${ind.length ? ind.map(([ic, n, q, e]) => `<div class="mese-riga-v3 mese-ind-v3"><span class="mese-ind-icona">${ic}</span><span>${n}${q ? `<small>${q}</small>` : ''}</span><b>${f(e || 0)}</b><b class="netto-v3">~${nettoVoce(e)} €</b></div>`).join('') : '<p class="sotto-titolo" style="margin:0">Nessuna indennità in questo mese.</p>'}
      ${ind.length ? `<div class="mese-tot-v3"><span>Totale</span><b>${f(totInd)}</b><b class="netto-v3">~${f(round2(totInd * quotaNetta))}</b></div>` : ''}
      <button type="button" class="mese-congedo-riga" id="rigaCongedoParentale" aria-expanded="${congedoParentaleAperto}"><span class="mese-ind-icona">🧸</span><span>Congedo parentale<small>All'80% e al 30% · tocca e scrivi quanto ti tolgono</small></span><b></b><b class="scp-importo" id="statoCongedoParentale">—</b></button>
      <div id="slotCongedoParentale"></div>
      ${cambiAnno ? `<p class="mese-cambio-v5">${iconaIndennita('cambioTurno')}<span>Cambio turno: ${r.turniCambioTurno ? `${r.turniCambioTurno} a ${mese}, ` : ''}${cambiAnno} nel ${annoCorrente} · <b>${f(round2(cambiAnno * AppState.tabelle.indennitaCambioTurno))}</b> a luglio ${annoCorrente + 1}</span></p>` : ''}
      <div class="mese-piede-v4">
        ${ind.length ? `<details class="mese-info-v4"><summary>In busta a ${pag} · netto stimato <span aria-hidden="true">ⓘ</span></summary><p>${str > 0 ? `Straordinario di ${mese}: ${h(str)} · ${f(strLordo)} lordi → +${f(ns.netto)} netti. ` : ''}Il netto è una stima: il totale viene dal cedolino rifatto con e senza le indennità (contributi e IRPEF compresi), la singola voce è in proporzione.</p></details>` : '<span></span>'}
        ${ciSonoZeri || meseMostraZeriV3 ? `<button type="button" class="mese-mostra-v3" id="btnMeseZeriV3">${meseMostraZeriV3 ? 'Nascondi zeri ▴' : 'Voci a zero ▾'}</button>` : ''}
      </div>
    </div>`;
  const slotCongedo = el('slotCongedoParentale'), rigaCongedo = el('rigaCongedoParentale');
  if(slotCongedo && congedoBlocco){ slotCongedo.appendChild(congedoBlocco); congedoBlocco.hidden = !congedoParentaleAperto; aggiornaSezioneCongedoParentale(); }
  if(rigaCongedo) rigaCongedo.onclick = () => {
    congedoParentaleAperto = !congedoParentaleAperto;
    rigaCongedo.setAttribute('aria-expanded', String(congedoParentaleAperto));
    if(congedoBlocco) congedoBlocco.hidden = !congedoParentaleAperto;
    if(congedoParentaleAperto && el('campoCongedo80')) el('campoCongedo80').focus();
  };
  const bp = el('reportBuoniPasto');
  if(bp){ bp.hidden = !r.buoniPasto; el('reportBuoniPastoNumero').textContent = r.buoniPasto; }
  const btn = el('btnMeseZeriV3');
  if(btn) btn.onclick = () => { meseMostraZeriV3 = !meseMostraZeriV3; renderMeseV3(); };
}

// v2.97: Cedolino nello stile del Report: netto in alto, poi Lordo e Tasse e contributi voce per voce.
// "Tutte le voci" mostra il dettaglio al posto dei due elenchi (scelta ricordata).
function rigaCedolinoV4(nome, valore, classe, sotto){
  return `<div class="ced-riga-v4${classe ? ' ' + classe : ''}"><span>${nome}${sotto ? `<small>${sotto}</small>` : ''}</span><b>${valore}</b></div>`;
}
function renderCedolinoRiassuntoV3(){
  const host = el('cedolinoRiassuntoV3');
  if(!host) return;
  const f = v => euro(v);
  const g = generaCedolino(annoCorrente, meseCorrente);
  const c = calcolaCompetenze(annoCorrente, meseCorrente), a = c.accessorie;
  const mese = NOMI_MESI[meseCorrente].toLowerCase(), pag = NOMI_MESI[(meseCorrente + 2) % 12].toLowerCase();
  el('titoloCedolinoV3').textContent = `Cedolino di ${mese}`;
  el('sottotitoloCedolinoV3').textContent = `Stima · le indennità di ${mese} arrivano a ${pag}${meseCorrente === 11 ? ' · c\'è anche la tredicesima' : ''}`;
  const lordo = round2(g.comp.totaleLordo), fisse = round2(g.comp.totaleFisse), accT = round2(lordo - fisse);
  const strL = round2(a.strDiurno + a.strNotturno + a.strFestivo + a.strNotturnoFestivo), indL = round2(accT - strL);
  const irpef = round2(Math.max(0, (g.irpefTotale || 0) - (g.detrazioni || 0) - (g.trattamentoIntegrativo || 0)));
  const voci = [['Contributi previdenziali', g.contributi], ['IRPEF', irpef, 'Già tolte le detrazioni'], ['Addizionali', g.addizionali, 'Regionale e comunale'], ['Sindacato', g.sindacato]].filter(x => x[1] > 0);
  const tratt = round2(lordo - g.netto);
  const altro = round2(tratt - voci.reduce((s, x) => s + x[1], 0));
  if(Math.abs(altro) >= 0.01) voci.push([altro > 0 ? 'Altre trattenute e conguagli' : 'Conguagli e rimborsi', altro]);
  host.innerHTML = `
    <div class="report-hero ced-hero-v4">
      <div class="report-hero-et">🧾 Netto del mese lavorato (${mese}) <span class="report-hero-stima">stima</span></div>
      <div class="report-hero-cifra">${f(g.netto)}</div>
      <div class="report-hero-righe"><div><span>Lordo</span><b>${f(lordo)}</b></div><div class="meno"><span>Tasse e contributi</span><b>−${f(tratt)}</b></div></div>
      <div class="report-hero-spiega">Non è quello che arriva a ${mese}: lo stipendio arriva a ${NOMI_MESI[(meseCorrente + 1) % 12].toLowerCase()}, le indennità a ${pag}</div>
    </div>
    <div class="ced-sintesi-v4">
      <div class="ced-lista-v4"><h3>Lordo <b>${f(lordo)}</b></h3>
        ${rigaCedolinoV4(fisse === lordo || !g.comp.fisse.tredicesima ? 'Stipendio' : 'Stipendio e tredicesima', f(fisse), '', 'Voci fisse')}
        ${rigaCedolinoV4('Indennità', f(indL), '', `Del mese di ${mese}`)}
        ${strL > 0 ? rigaCedolinoV4('Straordinario', f(strL)) : ''}
      </div>
      <div class="ced-lista-v4"><h3>Tasse e contributi <b class="meno">−${f(tratt)}</b></h3>
        ${voci.map(([n, v, sotto]) => rigaCedolinoV4(n, `${v < 0 ? '+' : '−'}${f(Math.abs(v))}`, v < 0 ? 'piu' : 'meno', sotto)).join('')}
      </div>
    </div>`;
  sincronizzaTutteVociCedolino();
}
function cedolinoTutteVoci(){ return TurniPSStorage.getItem(CHIAVE_CEDOLINO_TUTTE_VOCI) === '1'; }
function mostraTutteVociCedolino(aperto){
  const box = el('contenitoreCedolino');
  if(aperto) renderCedolino();
  else { box.hidden = true; box.innerHTML = ''; }
  el('sezioneCedolino').classList.toggle('ced-tutte-v4', aperto);
  const btn = el('btnGeneraCedolino');
  btn.textContent = aperto ? 'Meno voci ▴' : 'Tutte le voci ▾';
  btn.classList.toggle('attivo', aperto);
  btn.setAttribute('aria-expanded', String(aperto));
}
function sincronizzaTutteVociCedolino(){
  try{ mostraTutteVociCedolino(cedolinoTutteVoci()); }catch(e){ console.warn('Dettaglio cedolino non calcolato:', e); }
}

// Scheda Turni: i modelli di turno con il loro colore e orario, toccandone uno si modifica.
// Scheda Turni: in alto, a tessere, i modelli usati negli ultimi/prossimi 3 mesi; gli altri in
// "Altri modelli", chiuso. Ogni tessera dice orario, durata e quante volte c'è nel mese visualizzato.
const MODELLI_DI_SOLITO_RARI = ['aggiornamentoProfessionale', 'addestramentoTiro', 'ufficio', 'opStadio'];
function turnoUsaModello(t, m){
  if(!t || t.assenzaTipo) return false;
  if(m.riposo) return !!t.riposo;
  if(t.riposo) return false;
  if(t.modelloId) return t.modelloId === m.id;
  return !!(t.oraInizio && t.oraInizio === m.oraInizio && t.oraFine === m.oraFine);
}
function durataModelloTesto(m){
  if(m.riposo || !m.oraInizio || !m.oraFine) return '';
  const min = o => { const [h, mm] = o.split(':').map(Number); return h * 60 + mm; };
  let d = min(m.oraFine) - min(m.oraInizio);
  if(d <= 0) d += 24 * 60;
  const h = Math.floor(d / 60), r = d % 60;
  return r ? `${h} h ${r}` : `${h} h`;
}
// Segmenti della barra delle 24 ore di un turno, in percentuale (un turno che passa la mezzanotte dà due pezzi).
function segmentiGiornataTurno(oraInizio, oraFine){
  const min = o => { const [h, mm] = String(o || '').split(':').map(Number); return (h || 0) * 60 + (mm || 0); };
  if(!oraInizio || !oraFine) return [];
  const i = min(oraInizio), f = min(oraFine);
  const pezzo = (a, b) => b > a ? [{ da: Math.round(a / 14.4 * 10) / 10, larg: Math.round((b - a) / 14.4 * 10) / 10 }] : [];
  return f > i ? pezzo(i, f) : f === i ? pezzo(0, 1440) : pezzo(i, 1440).concat(pezzo(0, f));
}
function renderModelliTabTurni(){
  const host = el('listaModelliTabTurni');
  if(!host) return;
  const modelli = AppState.modelliTurno || [];
  const chev = '<svg class="chev-v4" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  // Riga di un turno: sigla colorata, nome con l'orario sotto, freccia. Quelli usati stanno in alto con la sigla più grande,
  // gli altri in fondo in forma compatta. Nome e orario in colonna: i nomi lunghi non spezzano più l'orario.
  const riga = (m, grande) => {
    const colore = coloreModelloV2(m);
    const sigla = m.sigla || (m.nome || '??').slice(0, 2).toUpperCase();
    const orario = m.riposo ? 'Giornata libera' : `${m.oraInizio} – ${m.oraFine}`;
    return `<button type="button" class="turno-v4${grande ? '' : ' turno-compatto-v4'}" data-modello-tab="${escapeHtml(m.id)}">
      <span class="sigla-v4" style="background:${escapeHtml(colore)};${contornoSeChiaro(escapeHtml(colore))};color:${testoSuColore(colore)}">${escapeHtml(sigla)}</span>
      <span class="testo-v4"><strong>${escapeHtml(m.nome)}</strong><small>${escapeHtml(orario)}</small></span>${chev}
    </button>`;
  };
  // v3.8.45: divisione fissa. In alto i turni della turnazione, sotto «Servizi» tutti gli altri.
  const sopra = modelli.filter(eTurnoDellaTurnazione), sotto = modelli.filter(m => !eTurnoDellaTurnazione(m));
  const meseTitolo = el('meseTurniV4');
  if(meseTitolo) meseTitolo.textContent = `${NOMI_MESI[meseCorrente]} ${annoCorrente}`;
  host.innerHTML = `<div class="elenco-turni-v4">${sopra.map(m => riga(m, true)).join('')}</div>`
    + (sotto.length ? `<p class="strumenti-turni-titolo">Servizi</p><p class="aiuto-turni-v4">Fai servizi diversi (Volante, Posto fisso, OP…)? Crea un servizio per ognuno: nel calendario resta col suo nome e colore.</p><div class="altri-v4">${sotto.map(m => riga(m, false)).join('')}</div>` : '');
  aggiornaStatoStrumentiTurni();
}
// Sotto le voci degli strumenti: com'è adesso, invece di una descrizione fissa.
function aggiornaStatoStrumentiTurni(){
  const seq = el('statoSequenzaTurni');
  if(seq){
    const usato = typeof patternInUsoV2 === 'function' ? patternInUsoV2() : null;
    const fino = TurniPSStorage.getItem(CHIAVE_SEQUENZA_ULTIMO_GIORNO);
    seq.textContent = usato ? `In uso: ${usato.nome}${fino ? ' · fino al ' + dataBreve(fino) : ''}` : 'Ripete la tua sequenza';
    seq.classList.toggle('stato-attivo', !!usato);
  }
  const col = el('statoColoriTurni');
  if(col){
    col.textContent = `${calendarioModernoAttivo() ? 'Moderno' : 'Classico'} · ${calendarioAColoriAttivo() ? 'a colori' : 'senza colori'}`;
    col.classList.add('stato-attivo');
  }
}
function dataBreve(iso){ const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; }
// Scheda Altro: sotto "Anagrafica" un riassunto (qualifica · regione).
function aggiornaRiassuntoAssenzeAltro(){
  const box = el('riassuntoAssenzeAltro');
  if(!box || typeof calcolaSaldoCongedoOrdinario !== 'function') return;
  const s = calcolaSaldoCongedoOrdinario(new Date().getFullYear());
  const rimasti = Math.round((s.valoreEffettivo - s.usate) * 10) / 10;
  box.textContent = s.valoreEffettivo ? `Congedo ordinario: ${String(rimasti).replace('.', ',')} ${rimasti === 1 ? 'giorno rimasto' : 'giorni rimasti'}` : 'Congedi, permessi e saldi';
  box.classList.toggle('stato-attivo', !!s.valoreEffettivo);
}
function aggiornaRiassuntoAnagraficaAltro(){
  const box = el('riassuntoAnagraficaAltro');
  if(!box) return;
  const a = AppState.anagrafica || {};
  const parti = [a.qualifica, a.regione].filter(Boolean);
  box.textContent = parti.length ? parti.join(' · ') : 'Da compilare: serve per il cedolino';
  // Al posto dell'icona, il distintivo del grado (lo stesso della testata di Anagrafica).
  const grado = el('gradoAltro');
  if(grado) grado.innerHTML = a.qualifica && typeof svgBadgeGrado === 'function' ? svgBadgeGrado(a.qualifica) : '🪪';
}

function renderListaModelliTurniV2(){
  renderModelliTabTurni();
  const host = el('listaModelliTurni');
  if(!host) return;
  const tGiornoCorrente = giornoPerPopupV2 ? (AppState.turni[giornoPerPopupV2] || {}) : {};
  const rientroSotto = (tGiornoCorrente.secondoAttivo && tGiornoCorrente.secondoOraInizio && tGiornoCorrente.secondoOraFine)
    ? `${tGiornoCorrente.secondoOraInizio} - ${tGiornoCorrente.secondoOraFine} ✓`
    : 'aggiungi un secondo turno a oggi';
  // Stesso stile dell'elenco Assenze: barra del colore, nome, orario e durata, ✓ sul turno del
  // giorno. Qui si sceglie soltanto: gli orari dei turni si cambiano dalla scheda Turni ("Gestisci
  // i turni →" in fondo). I modelli di solito rari stanno in "Altri turni", chiuso.
  const riga = m => {
    const attiva = turnoUsaModello(tGiornoCorrente, m);
    const durata = durataModelloTesto(m);
    const sotto = m.riposo ? 'giornata libera' : `${m.oraInizio} – ${m.oraFine}${durata ? ' · ' + durata : ''}`;
    return `<div class="riga-turno-menu${attiva ? ' attiva' : ''}">
      <button type="button" class="riga-turno-menu-corpo" data-modello="${escapeHtml(m.id)}"><i style="background:${coloreModelloV2(m)};${contornoSeChiaro(coloreModelloV2(m))}"></i><span><b>${escapeHtml(m.nome)}</b><small>${escapeHtml(sotto)}</small></span>${attiva ? '<em aria-hidden="true">✓</em>' : ''}</button>
    </div>`;
  };
  const modelli = AppState.modelliTurno || [];
  const raro = m => MODELLI_DI_SOLITO_RARI.includes(m.id) && !turnoUsaModello(tGiornoCorrente, m);
  const principali = modelli.filter(m => !raro(m)), altri = modelli.filter(raro);
  const conRientro = !!(tGiornoCorrente.secondoAttivo && tGiornoCorrente.secondoOraInizio && tGiornoCorrente.secondoOraFine);
  host.innerHTML = `<p class="titolo-menu-v2">I tuoi turni</p><div class="elenco-turni-menu">${principali.map(riga).join('')}</div>`
    + (altri.length ? `<p class="titolo-menu-v2">Altri turni</p><div class="elenco-turni-menu">${altri.map(riga).join('')}</div>` : '')
    + `<div class="elenco-turni-menu elenco-turni-menu-extra"><button type="button" class="riga-assenza-giorno${conRientro ? ' attiva' : ''}" id="btnRientroTurniV2"><span>🔁</span><b>Rientro<small>${escapeHtml(rientroSotto.replace(' ✓', ''))}</small></b>${conRientro ? '<i aria-hidden="true">✓</i>' : ''}</button></div>`
    + `<button type="button" class="link-gestisci-turni" id="btnGestisciTurniV2">Gestisci i turni →</button>`;
}

function renderListaModelliAssenzeV2(){
  const host = el('listaModelliAssenze');
  if(!host) return;
  const assenze = (AppState.assenze || []).filter(a => a.nome !== 'Permesso breve');
  if(!assenze.length){
    host.innerHTML = '<p class="sotto-titolo" style="padding:8px 2px;">Nessuna assenza configurata. Aggiungine una dalla scheda Turni.</p>';
    return;
  }
  // Stesso elenco di "Modifica il giorno": icona, nome e quanto resta; le voci a zero e mai
  // usate stanno in "Non usate", chiuso.
  const t = giornoPerPopupV2 ? AppState.turni[giornoPerPopupV2] : null;
  const scelta = t && t.assenzaTipo;
  const info = a => (typeof saldoAssenza === 'function' ? saldoAssenza(a) : null);
  const riga = a => {
    const x = info(a);
    const saldo = x && x.spettanti ? `${numeroIt(x.rimangono)} <small>/ ${numeroIt(x.spettanti)} ${x.unita}</small>` : '';
    const attiva = a.id === scelta;
    return `<button type="button" class="riga-assenza-giorno${attiva ? ' attiva' : ''}" data-assenza="${escapeHtml(a.id)}"><span>${ICONE_ASSENZE[a.nome] || (a.unita === 'h' ? '⏱️' : '📅')}</span><b>${escapeHtml(a.nome)}</b><em>${saldo}</em>${attiva ? '<i aria-hidden="true">✓</i>' : ''}</button>`;
  };
  const nonUsata = a => { const x = info(a); return x && !x.spettanti && !x.usate && a.id !== scelta; };
  const usate = assenze.filter(a => !nonUsata(a)), ferme = assenze.filter(nonUsata);
  host.innerHTML = `${ferme.length ? '<p class="titolo-menu-v2">Le tue assenze</p>' : ''}<div class="elenco-assenze-giorno elenco-assenze-menu">${usate.map(riga).join('')}</div>`
    + (ferme.length ? `<p class="titolo-menu-v2">Altre assenze</p><div class="elenco-assenze-giorno elenco-assenze-menu">${ferme.map(riga).join('')}</div>` : '');
}

// Le indennità restano fisse (non modificabili, come deciso): qui solo etichetta+chiave del
// campo booleano già esistente nel turno, per poterle spuntare rapidamente dal popup.
const INDENNITA_RAPIDE_V2 = [
  { chiave:'missione', sigla:'MI', nome:'Missione' },
  { chiave:'ordinePubblico', sigla:'OP', nome:'Ordine pubblico' },
  { chiave:'servizioEsterno', sigla:'SE', nome:'Servizio esterno' },
  { chiave:'buonoPasto', sigla:'BP', nome:'Buono pasto' },
  { chiave:'reperibilita', sigla:'RE', nome:'Reperibilità' },
  { chiave:'controlloTerritorio', sigla:'CT', nome:'Controllo territorio' },
  { chiave:'cambioTurno', sigla:'CA', nome:'Cambio turno' },
  { chiave:'compensazioneRiposo', sigla:'LR', nome:'Lavorato sul riposo' },
  { chiave:'recuperoFestivoLavorato', sigla:'LF', nome:'Lavorato in festivo' }
];
function renderListaModelliIndennitaV2(){
  const host = el('listaModelliIndennita');
  if(!host) return;
  const t = giornoPerPopupV2 ? (AppState.turni[giornoPerPopupV2] || {}) : {};
  // Stesso stile dell'elenco Assenze: icona, nome, ✓ se è già segnata in questo giorno.
  const righeIndennita = INDENNITA_RAPIDE_V2.map(x => `<button type="button" class="riga-assenza-giorno riga-indennita-menu${t[x.chiave] ? ' attiva' : ''}" data-indennita="${x.chiave}"><span>${iconaIndennita(x.chiave)}</span><b>${x.nome}</b>${t[x.chiave] ? '<i aria-hidden="true">✓</i>' : ''}</button>`).join('');
  let oreStr = 0;
  if(t.oraInizio && t.oraFine && typeof classificaTurno === 'function' && typeof totaleStraordinario === 'function') oreStr = totaleStraordinario(classificaTurno(t));
  const rigaStraordinario = `<button type="button" class="riga-assenza-giorno riga-indennita-menu${oreStr > 0 ? ' attiva' : ''}" id="btnIndennitaStraordinarioV2"><span>${iconaIndennita('straordinario')}</span><b>Straordinario<small>ore, prima o dopo il turno</small></b>${oreStr > 0 ? `<em>${formatOreMinuti(oreStr)}</em>` : ''}</button>`;
  host.innerHTML = `<div class="elenco-turni-menu">${rigaStraordinario}${righeIndennita}</div>`;
}

function applicaModelloV2(idModello){
  if(!giornoPerPopupV2) return;
  const m = (AppState.modelliTurno || []).find(x => x.id === idModello);
  if(!m) return;
  const iso = giornoPerPopupV2;
  AppState.turni[iso] = m.riposo ? { data: iso, riposo: true } : { data: iso, oraInizio: m.oraInizio, oraFine: m.oraFine, modelloId: m.id };
  salvaTurniStorage();
  salvaUltimoModelloUsato('modello', m.id);
  renderCalendario();
  selezionaGiorno(iso);
  mostraToastAnnulla(`${m.nome} aggiunto`);
  // Invece di chiudere qui, passiamo subito alla scheda Indennità (resta lo stesso popup aperto):
  // così indennità/straordinario si aggiungono nello stesso momento, senza dover ritoccare il
  // giorno una seconda volta. Non ha senso per "Riposo" (nessun orario a cui agganciarsi).
  if(!m.riposo) apriSelettoreModelliV2('indennita');
  else el('overlaySelettoreModelli').hidden = true;
}

function applicaAssenzaV2(idAssenza){
  if(!giornoPerPopupV2) return;
  const iso = giornoPerPopupV2;
  AppState.turni[iso] = segnaQuandoNuovo({ data: iso, assenzaTipo: idAssenza }, AppState.turni[iso]);
  salvaTurniStorage();
  salvaUltimoModelloUsato('assenza', idAssenza);
  el('overlaySelettoreModelli').hidden = true;
  renderCalendario();
  selezionaGiorno(iso);
  const nomeAssenza = (AppState.assenze || []).find(a => a.id === idAssenza);
  mostraToastAnnulla(`${nomeAssenza ? nomeAssenza.nome : 'Assenza'} aggiunta`);
}

// Spunta/rimuove un'indennità rapida per il giorno del popup, senza aprire il pannello grande.
// Richiede che il giorno abbia già un turno di lavoro (le indennità si aggiungono a un turno,
// non stanno da sole) — se manca, avvisiamo invece di salvare qualcosa senza senso.
function applicaIndennitaRapidaV2(chiave){
  if(!giornoPerPopupV2) return;
  const iso = giornoPerPopupV2;
  const t = AppState.turni[iso];
  if(!t || !t.oraInizio || !t.oraFine){
    mostraToast('Assegna prima un turno di lavoro a questo giorno: le indennità si aggiungono a un turno.', 'avviso');
    return;
  }
  const prima = { ...t };
  t[chiave] = !t[chiave];
  if(chiave === 'buonoPasto' && !t[chiave]) delete t.buoniPastoGiorno;
  segnaQuandoNuovo(t, prima);
  salvaTurniStorage();
  renderCalendario();
  const nome = (INDENNITA_RAPIDE_V2.find(x => x.chiave === chiave) || {}).nome || chiave;
  mostraToast(t[chiave] ? `${nome} aggiunta` : `${nome} rimossa`, 'successo');
  renderListaModelliIndennitaV2();
}

// ===================== Nuovo/modifica turno personalizzato =====================
let modelloColoreForzatoV2 = null;
function coloreAutomaticoPerModello(m){
  if(!m) return coloreCategoria('mattina');
  if(m.riposo) return coloreCategoria('riposo');
  const categorieProprie = CATEGORIE_PROPRIE;
  if(categorieProprie.includes(m.id)) return coloreCategoria(m.id);
  if(m.oraInizio && m.oraFine){
    const cat = categoriaTurno(m.oraInizio, m.oraFine, '2026-01-01');
    return coloreCategoria(cat);
  }
  return coloreCategoria('mattina');
}
// Il quadratino viene dipinto direttamente col colore scelto, invece di affidarsi solo a come la
// WebView disegna il campo colore nativo: così mostra sempre il colore vero, in ogni caso.
// v3.8.36: tavolozza di colori tenui; a un turno nuovo l'app propone un colore che nessun altro turno usa.
const TAVOLOZZA_TURNI = ['#8EC5E8', '#A8D5A2', '#C9B6F0', '#F7C59F', '#E8D49A', '#F4A6B8', '#9FD8D0', '#D5C4A1', '#B5C7F5', '#F2B8E0', '#C2D98A', '#FFB3A7'];
// v3.8.36: seconda fila, colori più accesi per caselle ben visibili.
const TAVOLOZZA_ACCESI = ['#1E88E5', '#43A047', '#E53935', '#8E24AA', '#FB8C00', '#FDD835', '#00ACC1', '#6D4C41', '#3949AB', '#D81B60', '#7CB342', '#546E7A'];
function coloreLiberoProposto(){
  const usati = new Set((AppState.modelliTurno || []).map(m => String(coloreModelloV2(m) || '').toLowerCase()));
  return TAVOLOZZA_TURNI.find(c => !usati.has(c.toLowerCase())) || TAVOLOZZA_TURNI[(AppState.modelliTurno || []).length % TAVOLOZZA_TURNI.length];
}
function disegnaTavolozzaModelloV2(){
  const box = el('tavolozzaModello'); if(!box) return;
  const attuale = String(el('campoModModelloColore').value || '').toLowerCase();
  // Sui colori già usati da altri turni compare la loro sigla piccola, così si evitano due turni uguali.
  const usati = {};
  (AppState.modelliTurno || []).forEach(m => { if(m.id === modelloInModificaV2) return; const c = String(coloreModelloV2(m) || '').toLowerCase(); usati[c] = usati[c] || String(m.sigla || m.nome.slice(0, 2)).toUpperCase(); });
  const pallino = c => { const u = usati[c.toLowerCase()]; return `<button type="button" data-colore-tavolozza="${c}" class="${modelloColoreForzatoV2 && c.toLowerCase() === attuale ? 'attivo' : ''}" style="background:${c};color:${testoSuColore(c)}" aria-label="Colore ${c}${u ? ', già usato da ' + u : ''}">${u ? `<small>${escapeHtml(u)}</small>` : ''}</button>`; };
  box.innerHTML = `<p class="tavolozza-tit">Tenui</p><div class="tavolozza-fila">${TAVOLOZZA_TURNI.map(pallino).join('')}</div>`
    + `<p class="tavolozza-tit">Accesi</p><div class="tavolozza-fila">${TAVOLOZZA_ACCESI.map(pallino).join('')}</div>`;
  const tutti = TAVOLOZZA_TURNI.concat(TAVOLOZZA_ACCESI).map(x => x.toLowerCase());
  const auto = el('btnModModelloColoreAutomatico'); if(auto){ auto.classList.toggle('attivo', !modelloColoreForzatoV2); const i = auto.querySelector('i'); if(i){ const ca = coloreAutomaticoPerModello(modelloInModificaV2 ? (AppState.modelliTurno || []).find(x => x.id === modelloInModificaV2) : null); i.style.background = ca; i.style.color = testoSuColore(ca); } }
  const altro = document.querySelector('.tavolozza-altro'); if(altro){ const fuori = !!modelloColoreForzatoV2 && !tutti.includes(attuale); altro.classList.toggle('attivo', fuori); const i = altro.querySelector('i'); if(i){ i.style.background = fuori ? attuale : ''; i.style.color = fuori ? testoSuColore(attuale) : ''; } }
}
function dipingiSwatchModelloV2(){
  disegnaTavolozzaModelloV2();
  // v3.8.36: il colore scelto si vede nella tavolozza (pallino cerchiato) e nell'anteprima in cima.
}
function aggiornaStatoColoreModelloV2(){
  const stato = el('modModelloColoreStato');
  if(!stato) return;
  stato.textContent = modelloColoreForzatoV2 && !modelloInModificaV2 && modelloColoreForzatoV2 === coloreLiberoProposto()
    ? 'Colore proposto: nessun altro turno lo usa. Toccane un altro per cambiarlo.'
    : modelloColoreForzatoV2
    ? 'Colore scelto a mano — resta questo, qualsiasi orario tu imposti.'
    : 'Colore automatico, in base alla fascia oraria del servizio.';
}
function apriModificaModelloV2(id){
  modelloInModificaV2 = id;
  const m = id ? (AppState.modelliTurno || []).find(x => x.id === id) : null;
  el('titoloModificaModello').textContent = m ? `Modifica "${m.nome}"` : 'Nuovo servizio';
  el('campoModModelloNome').value = m ? m.nome : '';
  // Mattino, Pomeriggio, Sera, Notte e Riposo hanno una lettera fissa sul calendario (M/P/S/N/R),
  // qualunque nome tu dia loro: il campo resta visibile ma bloccato, così non sembra modificabile.
  const lettereFisse = (typeof SIGLA_SINGOLA_CATEGORIA !== 'undefined') ? SIGLA_SINGOLA_CATEGORIA : {};
  const lettera = m ? lettereFisse[m.id] : null;
  const campoSigla = el('campoModModelloSigla');
  campoSigla.disabled = !!lettera;
  campoSigla.value = lettera ? lettera : (m ? String(m.sigla || '').slice(0, 2) : '');
  el('testoEtichettaSigla').textContent = lettera ? 'Sigla (fissa)' : 'Sigla';
  const isRiposo = !!(m && m.riposo);
  el('campiModModelloOrario').hidden = isRiposo;
  el('campoModModelloInizio').value = m ? (m.oraInizio || '') : '';
  el('campoModModelloFine').value = m ? (m.oraFine || '') : '';
  // v3.8.36: turno nuovo → colore proposto, diverso da quelli già usati (si cambia con un tocco).
  modelloColoreForzatoV2 = (m && m.colore) || (!m ? coloreLiberoProposto() : null);
  el('campoModModelloColore').value = modelloColoreForzatoV2 || coloreAutomaticoPerModello(m);
  dipingiSwatchModelloV2();
  aggiornaStatoColoreModelloV2();
  // "Elimina" solo per i turni creati da te: quelli di base (Sera, Mattino… Ufficio) si modificano
  // ma non si eliminano, perché sequenze, primo avvio e colori automatici si basano su di loro.
  // Al loro posto "↺ Orario di base", se l'orario è stato cambiato.
  const base = m ? modelloBaseV2(m.id) : null;
  el('btnEliminaModello').hidden = !m || !!base;
  el('btnOrarioBaseModello').hidden = !base || base.riposo || (base.oraInizio === m.oraInizio && base.oraFine === m.oraFine);
  aggiornaAnteprimaModelloV2();
  el('overlayModificaModello').hidden = false;
}
// In cima alla finestra: la tessera del turno come apparirà nella scheda Turni.
function aggiornaAnteprimaModelloV2(){
  const box = el('anteprimaModello');
  if(!box) return;
  const m = modelloInModificaV2 ? (AppState.modelliTurno || []).find(x => x.id === modelloInModificaV2) : null;
  const finto = { id: m ? m.id : 'nuovo', riposo: !!(m && m.riposo), nome: el('campoModModelloNome').value.trim() || 'Nuovo servizio',
    oraInizio: el('campoModModelloInizio').value, oraFine: el('campoModModelloFine').value };
  const colore = el('campoModModelloColore').value || '#E4E7EC';
  const forte = colore; // v2.92.1: colore esatto, come nel calendario
  const sigla = (el('campoModModelloSigla').value || finto.nome.slice(0, 2)).toUpperCase();
  const durata = durataModelloTesto(finto);
  const orario = finto.riposo ? 'Giornata libera' : finto.oraInizio && finto.oraFine ? `${finto.oraInizio} – ${finto.oraFine}${durata ? ' · ' + durata : ''}` : 'Orario da scegliere';
  box.innerHTML = `<span class="tessera-modello"><b style="background:${forte};${contornoSeChiaro(forte)};color:${testoSuColore(forte)}">${escapeHtml(sigla)}</b><span style="background:${colore};${contornoSeChiaro(colore)};color:${testoSuColore(colore)}"><strong>${escapeHtml(finto.nome)}</strong><small>${escapeHtml(orario)}</small></span></span>`;
}
function salvaModificaModelloV2(){
  const nome = el('campoModModelloNome').value.trim();
  if(!nome){ mostraToast('Dai un nome al turno prima di salvare.', 'avviso'); return; }
  // Sigla: quella scritta a mano ha sempre la precedenza; solo se lasci il campo vuoto la
  // ricaviamo noi dalle prime due lettere del nome, come prima.
  const siglaScritta = el('campoModModelloSigla').value.trim().toUpperCase().slice(0, 2);
  let sigla = siglaScritta || nome.slice(0,2).toUpperCase();
  const esistente = modelloInModificaV2 ? (AppState.modelliTurno || []).find(x => x.id === modelloInModificaV2) : null;
  // Campo bloccato (turni di base): la sigla memorizzata resta com'è, non la sostituiamo con la lettera.
  if(el('campoModModelloSigla').disabled && esistente && esistente.sigla) sigla = esistente.sigla;
  const isRiposo = !!(esistente && esistente.riposo); // il tipo "riposo" non si crea da qui, solo si rinomina se già esistente
  const orarioPrima = esistente && !isRiposo ? { inizio: esistente.oraInizio, fine: esistente.oraFine } : null;
  let modelloSalvato;
  if(!isRiposo){
    const oraInizio = el('campoModModelloInizio').value, oraFine = el('campoModModelloFine').value;
    if(!oraInizio || !oraFine){ mostraToast('Inserisci ora di inizio e fine.', 'avviso'); return; }
    if(esistente){ esistente.nome = nome; esistente.oraInizio = oraInizio; esistente.oraFine = oraFine; esistente.sigla = sigla; modelloSalvato = esistente; }
    else {
      modelloSalvato = { id: 'personalizzato_' + Date.now(), nome, oraInizio, oraFine, sigla };
      AppState.modelliTurno.push(modelloSalvato);
    }
  } else {
    esistente.nome = nome;
    esistente.sigla = sigla;
    modelloSalvato = esistente;
  }
  if(modelloColoreForzatoV2) modelloSalvato.colore = modelloColoreForzatoV2;
  else delete modelloSalvato.colore;
  // v3.8.54: «Inizia la sera prima» è automatico: la vecchia scelta salvata (3.8.53) si toglie.
  delete modelloSalvato.seraPrima;
  salvaModelliTurnoStorage();
  riparaCollegamentiModelli();
  el('overlayModificaModello').hidden = true;
  renderListaModelliTurniV2();
  renderCalendario();
  mostraToast(`"${nome}" salvato`, 'successo');
  if(orarioPrima && (orarioPrima.inizio !== modelloSalvato.oraInizio || orarioPrima.fine !== modelloSalvato.oraFine)){
    proponiAggiornamentoTurniDelModello(modelloSalvato, orarioPrima);
  }
}

// Ogni giorno del calendario conserva il proprio orario (copiato dal modello quando il turno è
// stato inserito): cambiare il modello non tocca i giorni già inseriti. Qui si chiede se farlo.
// Giorni coinvolti: quelli inseriti con questo modello e quelli senza modello con l'orario di prima.
function proponiAggiornamentoTurniDelModello(modello, orarioPrima){
  const oggi = dataISO(new Date());
  const giorni = Object.keys(AppState.turni || {}).filter(iso => {
    const t = AppState.turni[iso];
    if(!t || t.riposo || t.assenzaTipo || !t.oraInizio) return false;
    if(t.modelloId) return t.modelloId === modello.id;
    return t.oraInizio === orarioPrima.inizio && t.oraFine === orarioPrima.fine;
  });
  if(!giorni.length) return;
  const futuri = giorni.filter(iso => iso >= oggi);
  el('testoAggiornaTurni').textContent =
    `Hai cambiato l'orario di "${modello.nome}" (${orarioPrima.inizio}–${orarioPrima.fine} → ${modello.oraInizio}–${modello.oraFine}). ` +
    `Nel calendario ci sono ${giorni.length} giorni con questo turno, di cui ${futuri.length} da oggi in poi.`;
  el('btnAggTurniFuturi').hidden = !futuri.length;
  const chiudi = () => { el('overlayAggiornaTurni').hidden = true; };
  const applica = elenco => {
    elenco.forEach(iso => { AppState.turni[iso].oraInizio = modello.oraInizio; AppState.turni[iso].oraFine = modello.oraFine; });
    salvaTurniStorage();
    chiudi();
    renderCalendario();
    mostraToast(`Aggiornati ${elenco.length} giorni del calendario`, 'successo');
  };
  el('btnAggTurniFuturi').onclick = () => applica(futuri);
  el('btnAggTurniTutti').onclick = () => applica(giorni);
  el('btnAggTurniNessuno').onclick = chiudi;
  el('overlayAggiornaTurni').hidden = false;
}
function modelloBaseV2(id){
  return (typeof MODELLI_TURNO_BASE_V2 !== 'undefined' ? MODELLI_TURNO_BASE_V2 : []).find(x => x.id === id) || null;
}
// Rimette nei campi l'orario originale del turno di base; si salva con "Salva" (che poi chiede
// se aggiornare anche i giorni già nel calendario).
function orarioBaseModelloV2(){
  const base = modelloBaseV2(modelloInModificaV2);
  if(!base || base.riposo) return;
  el('campoModModelloInizio').value = base.oraInizio;
  el('campoModModelloFine').value = base.oraFine;
  ['campoModModelloInizio', 'campoModModelloFine'].forEach(id => el(id).dispatchEvent(new Event('change', { bubbles: true })));
  aggiornaAnteprimaModelloV2();
  el('btnOrarioBaseModello').hidden = true;
  mostraToast(`Orario di base: ${base.oraInizio}–${base.oraFine}. Tocca Salva per confermare.`, 'info');
}
function eliminaModelloV2(){
  if(!modelloInModificaV2 || modelloBaseV2(modelloInModificaV2)) return;
  const m = (AppState.modelliTurno || []).find(x => x.id === modelloInModificaV2);
  if(!m) return;
  // Un turno usato in una sequenza non si elimina: quei giorni della sequenza diventerebbero riposo.
  const sequenze = (AppState.pattern || []).filter(p => (p.giorni || []).some(g => g.modelloId === m.id));
  if(sequenze.length){
    mostraAvviso(`"${m.nome}" è usato nella sequenza ${sequenze.map(p => '"' + p.nome + '"').join(', ')}: se lo elimini, quei giorni diventerebbero riposo. Per cambiarlo modifica nome, orario o colore, oppure toglilo prima dalla sequenza.`, 'Non si può eliminare');
    return;
  }
  const giorni = Object.keys(AppState.turni || {}).filter(iso => AppState.turni[iso] && AppState.turni[iso].modelloId === m.id);
  const testo = giorni.length
    ? `Eliminare "${m.nome}"? I ${giorni.length} giorni già nel calendario con questo turno restano, con il loro orario.`
    : `Eliminare "${m.nome}"?`;
  mostraConferma(testo, () => {
    AppState.modelliTurno = (AppState.modelliTurno || []).filter(x => x.id !== m.id);
    giorni.forEach(iso => { delete AppState.turni[iso].modelloId; });
    salvaModelliTurnoStorage();
    if(giorni.length) salvaTurniStorage();
    el('overlayModificaModello').hidden = true;
    renderListaModelliTurniV2();
    renderCalendario();
    mostraToast('Turno eliminato', 'successo');
  }, 'Elimina turno');
}

// Giorni del calendario e sequenze che puntano a un turno che non c'è più (eliminato prima della
// v2.71.1): si ricollegano al turno con lo stesso nome se esiste (es. "Sera" ricreato da capo);
// altrimenti i giorni perdono solo il collegamento (tengono l'orario) e alle sequenze si
// rimette il turno di base, così non generano riposi al posto dei turni.
function riparaCollegamentiModelli(){
  const modelli = AppState.modelliTurno || [];
  const ids = new Set(modelli.map(m => m.id));
  const nomeBase = id => { const b = (typeof MODELLI_TURNO_BASE_V2 !== 'undefined' ? MODELLI_TURNO_BASE_V2 : []).find(x => x.id === id); return b ? b.nome : null; };
  const sostituto = id => {
    const nome = (nomeBase(id) || '').trim().toLowerCase();
    const m = nome ? modelli.find(x => (x.nome || '').trim().toLowerCase() === nome) : null;
    return m ? m.id : null;
  };
  let modelliCambiati = false, patternCambiati = false, turniCambiati = false;
  // Un turno di base eliminato e ricreato con lo stesso nome torna a essere quello di base
  // (stesso id, stesso posto nell'elenco, non eliminabile).
  (typeof MODELLI_TURNO_BASE_V2 !== 'undefined' ? MODELLI_TURNO_BASE_V2 : []).forEach(base => {
    if(ids.has(base.id)) return;
    const nuovo = sostituto(base.id);
    if(!nuovo) return;
    const m = modelli.find(x => x.id === nuovo);
    if(modelloBaseV2(m.id)) return;
    const vecchioId = m.id;
    m.id = base.id;
    if(base.riposo) m.riposo = true;
    ids.delete(vecchioId); ids.add(base.id);
    (AppState.pattern || []).forEach(p => (p.giorni || []).forEach(g => { if(g.modelloId === vecchioId){ g.modelloId = base.id; patternCambiati = true; } }));
    Object.values(AppState.turni || {}).forEach(t => { if(t && t.modelloId === vecchioId){ t.modelloId = base.id; turniCambiati = true; } });
    const ordine = id => { const i = MODELLI_TURNO_BASE_V2.findIndex(b => b.id === id); return i < 0 ? 999 : i; };
    modelli.sort((a, b) => ordine(a.id) - ordine(b.id));
    modelliCambiati = true;
  });
  (AppState.pattern || []).forEach(p => (p.giorni || []).forEach(g => {
    if(!g.modelloId || ids.has(g.modelloId)) return;
    const nuovo = sostituto(g.modelloId);
    if(nuovo){ g.modelloId = nuovo; patternCambiati = true; return; }
    const base = (typeof MODELLI_TURNO_BASE_V2 !== 'undefined' ? MODELLI_TURNO_BASE_V2 : []).find(x => x.id === g.modelloId);
    if(base){ modelli.push({ ...base }); ids.add(base.id); modelliCambiati = true; }
  }));
  Object.values(AppState.turni || {}).forEach(t => {
    if(!t || !t.modelloId || ids.has(t.modelloId)) return;
    const nuovo = sostituto(t.modelloId);
    if(nuovo) t.modelloId = nuovo; else delete t.modelloId;
    turniCambiati = true;
  });
  if(modelliCambiati) salvaModelliTurnoStorage();
  if(patternCambiati) salvaPatternStorage();
  if(turniCambiati) TurniPSStorage.setItem(CHIAVE_TURNI, JSON.stringify(AppState.turni));
}

// ===================== Eventi del giorno (separati dal turno, più di uno per giorno) =====================
let eventoInModificaV2 = null; // { iso, id } dell'evento aperto nel mini-form, null = nuovo

function renderListaEventiGiornoV2(){
  const host = el('listaEventiGiornoV2');
  if(!host || !giornoSelezionato) return;
  const eventi = eventiDelGiorno(giornoSelezionato);
  if(!eventi.length){ host.innerHTML = ''; return; }
  host.innerHTML = eventi.map(({ ev, isoOrigine }) => rigaEventoHtml(ev, isoOrigine)).join('');
}

// Una riga dell'elenco eventi: titolo, orario, luogo, 🔔 se ha promemoria, 🔁 se si ripete.
function rigaEventoHtml(ev, isoOrigine, etichettaGiorno){
  const quando = ev.tuttoIlGiorno ? 'Tutto il giorno'
    : ev.oraInizio && !ev.oraFine ? `Alle ${ev.oraInizio}` : `${ev.oraInizio || '—'}–${ev.oraFine || '—'}`;
  const dettaglio = [etichettaGiorno, quando, ev.luogo].filter(Boolean).join(' · ');
  // v3.8.16: icone a linea (campanella, frecce) come in Agenda
  const lin = n => typeof svgLinea === 'function' ? svgLinea(n) : '';
  const icone = (promemoriaDiEvento(ev).length ? lin('campana') : '') + (ev.ripeti ? lin('giro') : '');
  return `<button type="button" class="riga-evento-giorno-v2" data-evento-id="${escapeHtml(ev.id)}" data-evento-iso="${escapeHtml(isoOrigine)}">
      <span class="riga-evento-giorno-pallino" aria-hidden="true" style="color:${coloreEvento(ev)}">●</span>
      <span class="riga-evento-giorno-testo"><strong>${escapeHtml(ev.titolo || 'Senza titolo')}</strong><small>${escapeHtml(dettaglio)}</small></span>
      ${icone ? `<span class="riga-evento-giorno-icone" aria-hidden="true">${icone}</span>` : ''}
      <span class="riga-modello-freccia" aria-hidden="true">›</span>
    </button>`;
}

// ── Eventi che si ripetono ──
// L'evento resta salvato solo nel giorno in cui è nato (isoOrigine); le ripetizioni si calcolano.
// ev.ripeti: '' | 'settimana' | '2settimane' | 'mese' | 'anno'; ev.ripetiFino: ultimo giorno (facoltativo);
// ev.eccezioni: giorni cancellati uno per uno ("Elimina solo questo giorno").
function dataDaIso(iso){ return new Date(`${iso}T12:00:00`); } // mezzogiorno: niente sorprese con l'ora legale
function eventoCadeIl(isoOrigine, ev, iso){
  if(!ev || (ev.eccezioni || []).includes(iso)) return false;
  if(iso === isoOrigine) return true;
  if(!ev.ripeti || iso < isoOrigine) return false;
  if(ev.ripetiFino && iso > ev.ripetiFino) return false;
  const a = dataDaIso(isoOrigine), b = dataDaIso(iso);
  switch(ev.ripeti){
    case 'settimana': return Math.round((b - a) / 86400000) % 7 === 0;
    case '2settimane': return Math.round((b - a) / 86400000) % 14 === 0;
    case 'mese': return a.getDate() === b.getDate(); // il 31 salta i mesi più corti, come Google Calendar
    case 'anno': return a.getDate() === b.getDate() && a.getMonth() === b.getMonth();
    default: return false;
  }
}
// Tutti gli eventi di un giorno, comprese le ripetizioni di eventi nati in giorni precedenti.
function eventiDelGiorno(iso){
  const out = [];
  Object.keys(AppState.eventiGiorno || {}).forEach(o => {
    if(o > iso) return;
    (AppState.eventiGiorno[o] || []).forEach(ev => {
      if(ev && (o === iso || ev.ripeti) && eventoCadeIl(o, ev, iso)) out.push({ ev, isoOrigine: o });
    });
  });
  const chiave = x => x.ev.tuttoIlGiorno ? '' : (x.ev.oraInizio || '99');
  return out.sort((x, y) => chiave(x).localeCompare(chiave(y)));
}
// I prossimi giorni (al massimo "quanti") in cui cade l'evento, a partire da "daIso" compreso.
function prossimeOccorrenzeEvento(isoOrigine, ev, daIso, quanti){
  const out = [];
  const d = dataDaIso(isoOrigine > daIso ? isoOrigine : daIso);
  for(let i = 0; i < 800 && out.length < quanti; i++){
    const iso = dataISO(d);
    if(!ev.ripeti && iso > isoOrigine) break;
    if(ev.ripetiFino && iso > ev.ripetiFino) break;
    if(eventoCadeIl(isoOrigine, ev, iso)) out.push(iso);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

// ── Prossimi eventi (7 giorni) sotto il calendario ──
function renderProssimiEventiV2(){
  const box = el('prossimiEventiV2'), host = el('listaProssimiEventiV2');
  if(!box || !host) return;
  const adesso = new Date();
  const oraAdesso = `${due(adesso.getHours())}:${due(adesso.getMinutes())}`;
  const righe = [];
  for(let i = 0; i < 7; i++){
    const d = new Date(adesso.getFullYear(), adesso.getMonth(), adesso.getDate() + i, 12);
    const iso = dataISO(d);
    const etichetta = i === 0 ? 'Oggi' : i === 1 ? 'Domani'
      : d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' }).replace('.', '');
    eventiDelGiorno(iso).forEach(({ ev, isoOrigine }) => {
      // Oggi: si tolgono gli eventi già finiti.
      if(i === 0 && !ev.tuttoIlGiorno && (ev.oraFine || ev.oraInizio) && (ev.oraFine || ev.oraInizio) <= oraAdesso) return;
      righe.push(rigaEventoHtml(ev, isoOrigine, etichetta).replace('<button ', `<button data-evento-giorno="${iso}" `));
    });
  }
  box.hidden = !righe.length;
  host.innerHTML = righe.join('');
}
function apriEventoDaProssimi(btn){
  const iso = btn.dataset.eventoGiorno;
  const d = dataDaIso(iso);
  meseCorrente = d.getMonth();
  annoCorrente = d.getFullYear();
  giornoSelezionato = iso;
  renderCalendario();
  apriModificaEventoV2(btn.dataset.eventoId, btn.dataset.eventoIso);
}

function apriModificaEventoV2(id, isoOrigine){
  if(!giornoSelezionato) return;
  const isoEvento = isoOrigine || giornoSelezionato;
  const ev = id ? (AppState.eventiGiorno[isoEvento] || []).find(e => e.id === id) : null;
  // iso = giorno in cui l'evento è salvato; giorno = quello aperto (diverso per una ripetizione)
  eventoInModificaV2 = ev ? { iso: isoEvento, id, giorno: giornoSelezionato } : null;
  el('titoloModaleEvento').textContent = ev ? 'Modifica evento' : 'Nuovo evento';
  el('campoEventoTitolo').value = ev ? (ev.titolo || '') : '';
  el('campoEventoTuttoIlGiorno').checked = !!(ev && ev.tuttoIlGiorno);
  const pre = ev ? null : orariPredefinitiEvento(giornoSelezionato);
  el('campoEventoOraInizio').value = ev ? (ev.oraInizio || '') : pre.inizio;
  el('campoEventoOraFine').value = ev ? (ev.oraFine || '') : pre.fine;
  el('campoEventoLuogo').value = ev ? (ev.luogo || '') : '';
  impostaColoreEventoForm(ev ? coloreEvento(ev) : COLORI_EVENTO[0]);
  el('campoEventoNote').value = ev ? (ev.note || '') : '';
  el('campoEventoOraPromemoria').value = ev && ev.oraPromemoria ? ev.oraPromemoria : '08:00';
  el('campoEventoRipeti').value = ev && ev.ripeti ? ev.ripeti : '';
  el('campoEventoRipetiFino').value = ev && ev.ripetiFino ? ev.ripetiFino : '';
  aggiornaVistaRipetiEvento();
  aggiornaVistaOrariEvento();
  // Nuovo evento: un promemoria "10 minuti prima" già pronto, come Google Calendar.
  ridisegnaPromemoriaEvento(ev ? promemoriaDiEvento(ev) : null);
  el('campoEventoAvvisoDurata').value = ev && ev.avvisoSecondi ? String(ev.avvisoSecondi) : '0';
  el('campoEventoAvvisoModo').value = ev && ev.avvisoModo ? ev.avvisoModo : 'suono_vibra';
  aggiornaCampiAvvisoEvento();
  el('btnEliminaEvento').hidden = !ev;
  el('btnEliminaEvento').textContent = ev && ev.ripeti ? '🗑️ Tutta la serie' : '🗑️ Elimina';
  el('btnEliminaEventoGiorno').hidden = !(ev && ev.ripeti);
  intestaGiornataEvento(giornoSelezionato);
  impostaFoglioEvento(!!ev);
  inizioEventoPrecedente = el('campoEventoOraInizio').value;
  el('overlayEvento').hidden = false;
  aggiornaGiornataEvento();
  portaInVistaEvento();
  if(!ev) setTimeout(() => { try{ el('campoEventoTitolo').focus(); }catch(e){} }, 60);
  controllaPermessiPromemoria();
}

// ===================== Evento: la giornata a ore e la scheda dal basso =====================
// Dietro la scheda si vede il giorno ora per ora: il turno (anche quello della notte prima che
// finisce stamattina), gli altri eventi e, evidenziato, quello che si sta scrivendo.
const ALTEZZA_ORA_GIORNATA = 48;
let inizioEventoPrecedente = '';
function minutiDaOrario(hhmm){
  if(!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}
function orarioDaMinuti(min){
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${due(Math.floor(m / 60))}:${due(m % 60)}`;
}
// Inizio e fine in minuti dall'inizio del giorno; una fine "prima" dell'inizio vuol dire dopo mezzanotte.
function intervalloOrari(inizio, fine, durataSenzaFine){
  const a = minutiDaOrario(inizio);
  if(a === null) return null;
  let b = minutiDaOrario(fine);
  if(b === null) b = a + (durataSenzaFine || 60);
  else if(b <= a) b += 1440;
  return { da: a, a: b };
}
function infoTurnoGiornata(t, iso){
  const categoria = categoriaTurno(t.oraInizio, t.oraFine, iso);
  const modello = t.modelloId ? (AppState.modelliTurno || []).find(m => m.id === t.modelloId) : null;
  const categoriaColore = CATEGORIE_PROPRIE.includes(t.modelloId) ? t.modelloId : categoria;
  return {
    nome: modello ? modello.nome : (nomeGiornoVista(t) !== 'Turno' ? nomeGiornoVista(t) : (INIZIALE_CATEGORIA[categoria] || 'Turno')),
    colore: (modello && modello.colore) || ((modelloColoreGiorno(t, categoriaColore) || {}).colore) || coloreCategoria(categoriaColore),
    icona: ICONA_CATEGORIA[categoria] || '🕒'
  };
}
// I turni che occupano il giorno, in minuti (0 = mezzanotte, 1440 = mezzanotte dopo).
function turniNellaGiornata(iso){
  const out = [];
  const valido = t => t && !t.riposo && !t.assenzaTipo && t.oraInizio && t.oraFine;
  const t = AppState.turni[iso];
  const seraPrima = x => typeof iniziaSeraPrima === 'function' && iniziaSeraPrima(x);
  if(valido(t)){
    const info = infoTurnoGiornata(t, iso);
    const r = intervalloOrari(t.oraInizio, t.oraFine);
    // v3.8.53: Notte che inizia la sera prima: in questo giorno c'è solo la parte dopo mezzanotte.
    if(seraPrima(t) && r) out.push({ da: 0, a: Math.max(0, r.a - 1440), ...info, orario: `${t.oraInizio} – ${t.oraFine}`, iniziatoIeri: true, isoTurno: iso });
    else out.push({ ...r, ...info, orario: `${t.oraInizio} – ${t.oraFine}` });
    if(t.secondoAttivo && t.secondoOraInizio && t.secondoOraFine){
      const r2 = intervalloOrari(t.secondoOraInizio, t.secondoOraFine);
      if(r2) out.push({ ...r2, ...info, nome: 'Rientro', orario: `${t.secondoOraInizio} – ${t.secondoOraFine}` });
    }
  }
  const d = dataDaIso(iso);
  const ieri = dataISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1));
  const ty = AppState.turni[ieri];
  if(valido(ty) && !seraPrima(ty)){
    const r = intervalloOrari(ty.oraInizio, ty.oraFine);
    if(r && r.a > 1440) out.push({ da: 0, a: r.a - 1440, ...infoTurnoGiornata(ty, ieri), orario: `${ty.oraInizio} – ${ty.oraFine}`, daIeri: true });
  }
  // La Notte di domani che inizia stasera: la sua prima parte sta in questo giorno.
  const domani = dataISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1));
  const td = AppState.turni[domani];
  if(valido(td) && seraPrima({ ...td, data: td.data || domani })){
    const r = intervalloOrari(td.oraInizio, td.oraFine);
    if(r) out.push({ da: r.da, a: 1440, ...infoTurnoGiornata(td, domani), orario: `${td.oraInizio} – ${td.oraFine}`, perDomani: true, isoTurno: domani });
  }
  return out.sort((x, y) => x.da - y.da);
}
function intestaGiornataEvento(iso){
  const d = dataDaIso(iso);
  const lungo = d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  const breve = d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
  el('giornataEventoTitolo').textContent = lungo.charAt(0).toUpperCase() + lungo.slice(1);
  el('giornataEventoNumero').textContent = String(d.getDate());
  // Nella scheda basta "13 ott": il giorno della settimana è già scritto in alto, e gli orari restano interi.
  el('dataEventoFoglio').textContent = d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }).replace(/\./g, '');
  el('dataEventoFoglioFine').textContent = el('dataEventoFoglio').textContent;
  const t = AppState.turni[iso];
  let sotto;
  if(t && t.riposo) sotto = 'Riposo';
  else if(t && t.assenzaTipo){ const v = AppState.assenze.find(a => a.id === t.assenzaTipo); sotto = v ? v.nome : 'Assenza'; }
  else {
    const turno = turniNellaGiornata(iso).find(x => !x.daIeri && !x.perDomani);
    sotto = turno ? `Turno ${turno.nome} ${turno.orario}` : 'Nessun turno';
  }
  const n = eventiDelGiorno(iso).length;
  el('giornataEventoSotto').textContent = sotto + (n ? ` · ${n} ${n === 1 ? 'evento' : 'eventi'}` : '');
}
// Compatta: titolo, orario e Salva. Aperta: tutte le opzioni.
function impostaFoglioEvento(espanso){
  const o = el('overlayEvento');
  o.classList.toggle('espanso', espanso);
  o.classList.toggle('compatto', !espanso);
  el('manigliaFoglioEvento').setAttribute('aria-label', espanso ? 'Riduci la scheda' : 'Altre opzioni');
  aggiornaScorciatoieEvento();
  if(!o.hidden) portaInVistaEvento();
}
function aggiornaScorciatoieEvento(){
  const sel = el('campoEventoRipeti');
  el('scorciatoiaRipetiEvento').textContent = sel.value ? sel.options[sel.selectedIndex].text : 'Non si ripete';
  // Un solo promemoria: si legge com'è ("10 minuti prima"); di più, solo quanti sono.
  const righe = el('listaPromemoriaEvento').querySelectorAll('.riga-promemoria');
  const primo = righe.length === 1 ? righe[0].querySelector('.pr-sel') : null;
  el('scorciatoiaPromemoriaEvento').textContent = !righe.length ? 'Nessun promemoria'
    : primo && primo.value !== 'x' ? primo.options[primo.selectedIndex].text : `${righe.length} promemoria`;
  el('pallinoColoreEvento').style.background = coloreEventoScelto;
  el('scorciatoiaColoreEvento').textContent = nomeColoreEvento(coloreEventoScelto);
}
function intervalloEventoNelForm(){
  if(el('campoEventoTuttoIlGiorno').checked) return null;
  return intervalloOrari(el('campoEventoOraInizio').value, el('campoEventoOraFine').value);
}
// Mette uno accanto all'altro i blocchi che si sovrappongono (come Google Calendar).
function colonneBlocchiGiornata(blocchi){
  const ordinati = blocchi.slice().sort((x, y) => x.da - y.da || y.a - x.a);
  let gruppo = [], fineGruppo = -1;
  const chiudi = () => { const n = Math.max(1, ...gruppo.map(b => b.col + 1)); gruppo.forEach(b => { b.n = n; }); gruppo = []; };
  ordinati.forEach(b => {
    if(gruppo.length && b.da >= fineGruppo){ chiudi(); fineGruppo = -1; }
    const occupate = new Set(gruppo.filter(x => x.a > b.da).map(x => x.col));
    let c = 0; while(occupate.has(c)) c++;
    b.col = c; gruppo.push(b); fineGruppo = Math.max(fineGruppo, b.a);
  });
  if(gruppo.length) chiudi();
  return ordinati;
}
function aggiornaGiornataEvento(){
  const iso = giornoSelezionato;
  const host = el('giornataEventoOre');
  if(!iso || !host) return;
  const H = ALTEZZA_ORA_GIORNATA;
  const inModifica = eventoInModificaV2 ? eventoInModificaV2.id : null;
  const blocchi = [];
  const tutto = [];
  turniNellaGiornata(iso).forEach(x => blocchi.push({ tipo: 'turno', da: x.da, a: Math.min(x.a, 1440), titolo: `${x.icona} ${x.daIeri ? x.nome + ' (da ieri)' : x.perDomani ? x.nome + ' (inizia stasera)' : x.iniziatoIeri ? x.nome + ' (da ieri sera)' : 'Turno ' + x.nome}`, sotto: x.orario, colore: x.colore }));
  eventiDelGiorno(iso).forEach(({ ev }) => {
    if(ev.id === inModifica) return;
    if(ev.tuttoIlGiorno){ tutto.push({ titolo: ev.titolo, colore: coloreEvento(ev) }); return; }
    const r = intervalloOrari(ev.oraInizio, ev.oraFine);
    if(r) blocchi.push({ tipo: 'evento', da: r.da, a: Math.min(r.a, 1440), titolo: ev.titolo, sotto: ev.oraFine ? `${ev.oraInizio} – ${ev.oraFine}` : ev.oraInizio, colore: coloreEvento(ev) });
  });
  const titolo = el('campoEventoTitolo').value.trim() || (inModifica ? 'Evento' : '(Nuovo evento)');
  const r = intervalloEventoNelForm();
  if(el('campoEventoTuttoIlGiorno').checked) tutto.push({ titolo, colore: coloreEventoScelto, nuovo: true });
  else if(r) blocchi.push({ tipo: 'nuovo', da: r.da, a: Math.min(r.a, 1440), titolo, sotto: `${el('campoEventoOraInizio').value} – ${el('campoEventoOraFine').value || '…'}`, colore: coloreEventoScelto });
  const righe = [...Array(24)].map((_, h) => `<div class="giornata-ora" style="top:${h * H}px"><span>${due(h)}:00</span></div>`).join('');
  const html = colonneBlocchiGiornata(blocchi).map(b => {
    const alto = Math.max(22, (b.a - b.da) / 60 * H - 3);
    const stile = `top:${b.da / 60 * H + 1}px;height:${alto}px;left:${b.col / b.n * 100}%;width:calc(${100 / b.n}% - 4px);--colore-blocco:${escapeHtml(b.colore || '#3A55B4')}`;
    return `<div class="giornata-blocco giornata-${b.tipo}${alto < 40 ? ' basso' : ''}" style="${stile}"><b>${escapeHtml(b.titolo)}</b><small>${escapeHtml(b.sotto || '')}</small></div>`;
  }).join('');
  host.style.height = `${24 * H}px`;
  host.innerHTML = `${righe}<div class="giornata-colonne">${html}</div>`;
  const striscia = el('giornataEventoTutto');
  striscia.hidden = !tutto.length;
  striscia.innerHTML = tutto.map(x => `<span class="${x.nuovo ? 'nuovo' : ''}" style="--colore-blocco:${escapeHtml(x.colore)}">${escapeHtml(x.titolo)}</span>`).join('');
  aggiornaAvvisoSovrapposizione();
}
function aggiornaAvvisoSovrapposizione(){
  const box = el('avvisoSovrapposizioneEvento');
  const r = intervalloEventoNelForm();
  const turno = r ? turniNellaGiornata(giornoSelezionato).find(x => r.da < x.a && x.da < r.a) : null;
  box.hidden = !turno;
  if(turno) box.innerHTML = `Durante il <b>${turno.daIeri ? 'turno di ieri' : turno.perDomani ? 'turno ' + escapeHtml(turno.nome) + ' di domani' : 'turno ' + escapeHtml(turno.nome)}</b> (${escapeHtml(turno.orario)})`;
}
function portaInVistaEvento(){
  const scorri = el('giornataEventoScorri');
  const r = intervalloEventoNelForm();
  const ora = r ? r.da / 60 : 8;
  // Lo spazio libero è quello sopra la scheda (poco, con la scheda aperta): l'evento va lì.
  const foglio = el('overlayEvento').querySelector('.foglio-evento');
  const libero = foglio.getBoundingClientRect().top - scorri.getBoundingClientRect().top;
  const margine = Math.min(1.5 * ALTEZZA_ORA_GIORNATA, Math.max(0, libero * 0.3));
  scorri.scrollTop = Math.max(0, el('giornataEventoOre').offsetTop + ora * ALTEZZA_ORA_GIORNATA - margine);
}
// Tocco su un'ora della giornata: l'evento parte da lì (alla mezz'ora), con la stessa durata.
function scegliOraDallaGiornata(e){
  const host = el('giornataEventoOre');
  const y = e.clientY - host.getBoundingClientRect().top;
  if(!(y >= 0)) return;
  const inizio = Math.min(23 * 60 + 30, Math.floor(y / ALTEZZA_ORA_GIORNATA * 2) * 30);
  const r = intervalloOrari(el('campoEventoOraInizio').value, el('campoEventoOraFine').value);
  const durata = r ? r.a - r.da : 60;
  el('campoEventoTuttoIlGiorno').checked = false;
  aggiornaVistaOrariEvento();
  el('campoEventoOraInizio').value = orarioDaMinuti(inizio);
  el('campoEventoOraFine').value = inizio + durata >= 1440 ? '23:59' : orarioDaMinuti(inizio + durata);
  inizioEventoPrecedente = el('campoEventoOraInizio').value;
  aggiornaGiornataEvento();
}
// Cambiando l'inizio, la fine si sposta con lui (la durata resta uguale).
function cambiaInizioEvento(){
  const vecchio = intervalloOrari(inizioEventoPrecedente, el('campoEventoOraFine').value);
  const nuovo = minutiDaOrario(el('campoEventoOraInizio').value);
  if(vecchio && nuovo !== null){
    const fine = nuovo + (vecchio.a - vecchio.da);
    el('campoEventoOraFine').value = fine >= 1440 ? '23:59' : orarioDaMinuti(fine);
  }
  inizioEventoPrecedente = el('campoEventoOraInizio').value;
  aggiornaGiornataEvento();
  portaInVistaEvento();
}
function apriOpzioneEvento(quale){
  impostaFoglioEvento(true);
  const dove = { colore: 'sceltaColoreEvento', ripeti: 'campoEventoRipeti', promemoria: 'campoEventoPromemoriaWrap' }[quale];
  const nodo = dove && el(dove);
  if(nodo) setTimeout(() => { nodo.scrollIntoView({ block: 'center', behavior: 'smooth' }); if(quale === 'ripeti') try{ nodo.focus(); }catch(e){} }, 60);
}
function inizializzaFoglioEvento(){
  const o = el('overlayEvento');
  if(!o) return;
  on('btnAltreOpzioniEvento', 'click', () => impostaFoglioEvento(true));
  on('btnChiudiEventoFoglio', 'click', () => el('btnChiudiEvento').click());
  on('campoEventoAvvisoForte', 'change', e => {
    el('campoEventoAvvisoDurata').value = e.target.checked ? '10' : '0';
    if(e.target.checked) el('campoEventoAvvisoModo').value = 'suono_vibra';
    aggiornaCampiAvvisoEvento();
  });
  on('manigliaFoglioEvento', 'click', () => impostaFoglioEvento(!o.classList.contains('espanso')));
  o.querySelectorAll('[data-opzione-evento]').forEach(b => b.addEventListener('click', () => apriOpzioneEvento(b.dataset.opzioneEvento)));
  on('giornataEventoOre', 'click', scegliOraDallaGiornata);
  on('campoEventoOraInizio', 'change', cambiaInizioEvento);
  on('campoEventoOraFine', 'change', aggiornaGiornataEvento);
  on('campoEventoTitolo', 'input', aggiornaGiornataEvento);
  on('campoEventoTitolo', 'keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); salvaEventoV2(); } });
  on('sceltaColoreEvento', 'click', () => setTimeout(aggiornaGiornataEvento, 0));
  o.addEventListener('change', aggiornaScorciatoieEvento);
  o.addEventListener('click', () => setTimeout(aggiornaScorciatoieEvento, 0));
  // Trascinando la maniglia (o il bordo della scheda) in su si apre, in giù si riduce.
  const foglio = o.querySelector('.foglio-evento');
  let y0 = null;
  foglio.addEventListener('touchstart', e => {
    const presa = e.target.closest('.foglio-evento-maniglia') || (o.classList.contains('compatto') && !e.target.closest('input,select,textarea,button'));
    y0 = presa ? e.touches[0].clientY : null;
  }, { passive: true });
  foglio.addEventListener('touchend', e => {
    if(y0 === null) return;
    const dy = e.changedTouches[0].clientY - y0;
    y0 = null;
    if(dy < -30) impostaFoglioEvento(true);
    else if(dy > 30 && o.classList.contains('espanso')) impostaFoglioEvento(false);
  }, { passive: true });
}

function aggiornaVistaRipetiEvento(){
  const ripeti = el('campoEventoRipeti').value;
  el('campoEventoRipetiFinoWrap').hidden = !ripeti;
  el('hintRipetiEvento').hidden = !(ripeti && eventoInModificaV2);
}

// Notifiche dell'app spente: lo diciamo subito nel modulo, con un tasto per riattivarle.
// Lo stato si legge dal modulo nativo (lo stesso interruttore delle impostazioni di Android);
// il permesso di Capacitor è solo il ripiego.
// Categorie di notifica spente (es. su Xiaomi restano spente anche con le notifiche dell'app accese):
// l'ultimo controllo, per dire quali sono e aprire direttamente quella giusta.
let canaliNotificaSpenti = [];
// L'ultima risposta del modulo Android (notifiche, categorie, batteria, allarmi, marca).
let ultimoStatoNativo = null;
async function notificheAttive(){
  const avviso = pluginAvvisoEvento();
  if(avviso){
    try{
      const r = await avviso.statoNotifiche();
      ultimoStatoNativo = r || null;
      if(r && typeof r.attive === 'boolean'){
        canaliNotificaSpenti = r.attive && Array.isArray(r.canaliSpenti) ? r.canaliSpenti : [];
        return r.attive && !canaliNotificaSpenti.length;
      }
    }catch(e){}
  }
  canaliNotificaSpenti = [];
  const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
  if(!plugin) return true;
  try{ const p = await plugin.checkPermissions(); return p.display === 'granted'; }catch(e){ return true; }
}
// Il testo dell'avviso: notifiche dell'app spente, oppure solo alcune categorie (es. Xiaomi).
function testoNotificheSpente(cosa){
  const n = canaliNotificaSpenti.map(c => `«${c.nome}»`);
  if(!n.length) return `⚠️ Le notifiche dell'app sono disattivate: ${cosa} non arriveranno.`;
  return `⚠️ Su questo telefono ${n.length === 1 ? 'la categoria di notifica ' + n[0] + ' è spenta' : 'alcune categorie di notifica sono spente (' + n.join(', ') + ')'}: ${cosa} non arriveranno.`;
}
let timerPermessiEvento = null;
async function controllaPermessiPromemoria(){
  const box = el('avvisoPermessiEvento'); if(!box) return;
  const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
  const aperto = el('overlayEvento') && !el('overlayEvento').hidden;
  const batteria = el('avvisoBatteriaEvento');
  if(!plugin || !aperto || !el('listaPromemoriaEvento').children.length){ box.hidden = true; if(batteria) batteria.hidden = true; }
  else {
    box.hidden = await notificheAttive();
    if(batteria) batteria.hidden = !(ultimoStatoNativo && ultimoStatoNativo.batteriaLimitata);
  }
  if(!box.hidden) box.querySelector('span').textContent = testoNotificheSpente('i promemoria');
  // Finché un avviso è visibile si ricontrolla ogni 2 secondi: tornando dalle impostazioni di
  // Android sparisce da solo, anche sui telefoni che non segnalano il ritorno nell'app.
  clearTimeout(timerPermessiEvento);
  if(!box.hidden || (batteria && !batteria.hidden)) timerPermessiEvento = setTimeout(controllaPermessiPromemoria, 2000);
}
// In Altro: promemoria del turno acceso ma notifiche (o la sua categoria) spente, o app limitata
// dal risparmio batteria; e la riga "Controllo promemoria" con quante cose ci sono da sistemare.
async function controllaNotifichePromemoriaTurno(){
  const box = el('avvisoNotificheTurno'); if(!box) return;
  const nativo = !!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications);
  const analisi = nativo ? await analizzaPromemoria() : null;
  const riga = el('settingsControlloPromemoria');
  riga.hidden = !analisi;
  if(analisi){
    const n = analisi.problemi;
    el('riassuntoControlloPromemoria').textContent = n ? `${n} ${n === 1 ? 'cosa' : 'cose'} da sistemare` : 'Tutto a posto';
    el('riassuntoControlloPromemoria').classList.toggle('da-sistemare', !!n);
  }
  const acceso = nativo && el('campoPromemoriaTurno').checked;
  const ok = !analisi || analisi.notificheOk;
  box.hidden = !acceso || ok;
  if(!box.hidden) box.querySelector('span').textContent = testoNotificheSpente('i promemoria del turno');
  el('avvisoBatteriaTurno').hidden = !(acceso && analisi && analisi.stato.batteriaLimitata);
}

// ===================== Controllo promemoria =====================
// Tutto quello che può fermare un promemoria, in una pagina: notifiche, categorie, allarmi,
// risparmio batteria e (solo Xiaomi) l'avvio automatico, che Android non lascia controllare.
async function analizzaPromemoria(){
  const avviso = pluginAvvisoEvento();
  if(!avviso) return null;
  let r;
  try{ r = await avviso.statoNotifiche(); }catch(e){ return null; }
  if(!r) return null;
  ultimoStatoNativo = r;
  const app = r.attive !== false;
  const canali = app && Array.isArray(r.canaliSpenti) ? r.canaliSpenti : [];
  canaliNotificaSpenti = canali;
  const righe = [{ id: 'notifiche', ok: app, titolo: 'Notifiche dell\'app', testo: app ? 'Accese' : 'Spente: nessun promemoria può arrivare.', bottone: 'Attiva' }];
  if(app) righe.push({ id: 'categorie', ok: !canali.length, titolo: 'Categorie di notifica',
    testo: canali.length ? `Spente: ${canali.map(c => '«' + c.nome + '»').join(', ')}.` : 'Promemoria eventi, del turno e avvisi: accese', bottone: 'Attiva' });
  righe.push({ id: 'allarmi', ok: true, titolo: 'Allarmi puntuali', testo: r.allarmiEsatti === false ? 'Si usa la sveglia di sistema: puntuale lo stesso' : 'Permesso concesso' });
  righe.push({ id: 'batteria', ok: !r.batteriaLimitata, titolo: 'Risparmio batteria',
    testo: r.batteriaLimitata ? 'L\'app è limitata quando è chiusa. Tocca Sistema e scegli «Senza restrizioni».' : 'Senza restrizioni', bottone: 'Sistema' });
  if(r.xiaomi) righe.push({ id: 'avvio', info: true, titolo: 'Avvio automatico (Xiaomi)', testo: 'Android non permette di controllarlo: aprilo e accendilo per Turni & Accessorio PS.', bottone: 'Apri' });
  return { stato: r, righe, problemi: righe.filter(x => !x.info && !x.ok).length, notificheOk: app && !canali.length };
}
async function renderControlloPromemoria(){
  const esito = el('esitoControlloPromemoria');
  const analisi = await analizzaPromemoria();
  if(!analisi){
    esito.className = 'controllo-esito attesa';
    esito.innerHTML = '<b>Disponibile nell\'app per Android</b><small>Qui le notifiche le gestisce il browser.</small>';
    el('listaControlloPromemoria').innerHTML = '';
    return;
  }
  const n = analisi.problemi;
  esito.className = 'controllo-esito' + (n ? '' : ' tutto-ok');
  esito.innerHTML = n
    ? `<b>${n} ${n === 1 ? 'cosa' : 'cose'} da sistemare</b><small>Senza, i promemoria possono arrivare in ritardo o non arrivare.</small>`
    : '<b>✓ Tutto a posto</b><small>Le impostazioni per i promemoria sono giuste.</small>';
  el('listaControlloPromemoria').innerHTML = analisi.righe.map(x => {
    const stato = x.info ? 'info' : x.ok ? 'ok' : 'no';
    const icona = x.info ? 'i' : x.ok ? '✓' : '!';
    const bottone = x.bottone && (x.info || !x.ok) ? `<button type="button" data-controllo="${x.id}">${x.bottone}</button>` : '';
    return `<div class="controllo-riga ${stato}" data-riga-controllo="${x.id}"><span aria-hidden="true">${icona}</span><i>${escapeHtml(x.titolo)}<small>${escapeHtml(x.testo)}</small></i>${bottone}</div>`;
  }).join('');
}
async function apriControlloPromemoria(){
  const esito = el('esitoControlloPromemoria');
  esito.className = 'controllo-esito attesa';
  esito.innerHTML = '<b>Controllo in corso…</b>';
  el('overlayControlloPromemoria').hidden = false;
  await renderControlloPromemoria();
}
async function apriImpostazioniBatteria(){
  const avviso = pluginAvvisoEvento();
  if(!avviso || !avviso.apriImpostazioniBatteria){ mostraAvviso('Impostazioni di Android → App → Turni & Accessorio PS → Batteria → «Senza restrizioni».', 'Risparmio batteria'); return; }
  mostraToast('Tocca «Batteria» (o «Risparmio batteria») e scegli «Senza restrizioni», poi torna nell\'app.', 'info', 7000);
  try{ await avviso.apriImpostazioniBatteria(); }catch(e){ mostraAvviso('Impostazioni di Android → App → Turni & Accessorio PS → Batteria → «Senza restrizioni».', 'Risparmio batteria'); }
}
async function apriAvvioAutomatico(){
  const avviso = pluginAvvisoEvento();
  try{
    const r = avviso && avviso.apriAvvioAutomatico ? await avviso.apriAvvioAutomatico() : null;
    if(r && r.pagina === 'avvio') mostraToast('Accendi Turni & Accessorio PS nell\'elenco, poi torna nell\'app.', 'info', 6000);
    else if(r) mostraToast('Cerca «Avvio automatico» e accendilo, poi torna nell\'app.', 'info', 6000);
    else throw new Error('non aperto');
  }catch(e){ mostraAvviso('Impostazioni → App → Gestisci app → Turni & Accessorio PS → Avvio automatico.', 'Avvio automatico'); }
}
const ID_NOTIFICA_PROVA = 1999999999; // fuori dai numeri dei promemoria degli eventi
async function mandaNotificaProva(){
  const quando = Date.now() + 10000;
  const avviso = pluginAvvisoEvento();
  // v3.8.54: la prova mostra com'è un promemoria vero, con il prossimo turno di lavoro.
  const prossimo = typeof prossimoTurnoDiLavoro === 'function' ? prossimoTurnoDiLavoro(new Date(quando)) : null;
  const titolo = prossimo ? `Prova · Prossimo turno: ${prossimo.nome}` : 'Notifica di prova';
  const testo = prossimo ? `${prossimo.testo}. Se la vedi, i promemoria arrivano ✓` : 'Se la vedi, i promemoria arrivano. ✓';
  try{
    if(avviso){
      await avviso.programma({ id: ID_NOTIFICA_PROVA, titolo, testo, quandoMs: quando, durataSec: 0, modo: 'suono_vibra' });
    } else {
      const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
      if(!plugin){ mostraToast('La notifica di prova funziona nell\'app per Android.', 'info'); return; }
      await plugin.schedule({ notifications: [{ id: ID_NOTIFICA_PROVA, title: titolo, body: testo, channelId: 'promemoria_eventi_v2', schedule: { at: new Date(quando), allowWhileIdle: true } }] });
    }
    mostraToast('Notifica di prova tra 10 secondi: puoi anche chiudere l\'app.', 'successo', 5000);
  }catch(e){ mostraToast('Notifica di prova non programmata.', 'avviso'); }
}
// ===================== Altro (v2.95): Tema e colore a comparsa, pagina Backup =====================
function apriPaginaBackupV4(apri){
  const sez = el('sezioneAltro');
  if(!sez) return;
  // v3.8.55: aprendo Backup si prepara Google (così il tocco su «Google Drive» apre subito l'accesso).
  if(apri && !tokenClientGoogle && typeof inizializzaGoogleIdentity === 'function' && navigator.onLine) inizializzaGoogleIdentity();
  sez.classList.toggle('mostra-backup', apri);
  el('paginaBackupV4').hidden = !apri;
  window.scrollTo(0, 0);
}
// Pagina “Info e fonti”: cosa c’è da sapere sull’app (non ufficiale) e da dove arrivano i valori.
function apriPaginaInfoFonti(apri){
  const sez = el('sezioneAltro');
  if(!sez) return;
  sez.classList.toggle('mostra-info', apri);
  el('paginaInfoFonti').hidden = !apri;
  window.scrollTo(0, 0);
}
function aggiornaRiassuntiAltroV4(){
  const t = el('descrizioneTema'), a = el('descrizioneAccento'), r = el('riassuntoTemaColore');
  if(r && t && a) r.textContent = `${t.textContent} · ${a.textContent}`;
  const st = el('statoBackup'), rb = el('riassuntoBackupV4');
  if(st && rb){
    const m = /Ultimo backup:\s*([^.]*)/.exec(st.textContent || '');
    rb.textContent = m ? `Ultimo: ${m[1].trim()}` : 'Sul telefono e su Google Drive';
  }
}
function inizializzaAltroV4(){
  on('rigaTemaColore', 'click', () => {
    const o = el('opzioniTemaColore'), apri = o.hidden;
    o.hidden = !apri;
    el('rigaTemaColore').setAttribute('aria-expanded', String(apri));
    el('rigaTemaColore').classList.toggle('aperta', apri);
  });
  on('settingsBackupV4', 'click', () => apriPaginaBackupV4(true));
  on('btnChiudiBackupV4', 'click', () => apriPaginaBackupV4(false));
  on('settingsInfoFonti', 'click', () => apriPaginaInfoFonti(true));
  on('btnChiudiInfoFonti', 'click', () => apriPaginaInfoFonti(false));
  // I riassunti seguono da soli i testi che l'app già aggiorna (tema, colore, ultimo backup).
  const osserva = id => { const n = el(id); if(n && window.MutationObserver) new MutationObserver(aggiornaRiassuntiAltroV4).observe(n, { childList: true, characterData: true, subtree: true }); };
  ['descrizioneTema', 'descrizioneAccento', 'statoBackup'].forEach(osserva);
  aggiornaRiassuntiAltroV4();
}
function inizializzaControlloPromemoria(){
  on('settingsControlloPromemoria', 'click', apriControlloPromemoria);
  on('btnChiudiControlloPromemoria', 'click', () => { el('overlayControlloPromemoria').hidden = true; controllaNotifichePromemoriaTurno(); });
  on('btnNotificaProva', 'click', mandaNotificaProva);
  on('listaControlloPromemoria', 'click', async e => {
    const b = e.target.closest('[data-controllo]'); if(!b) return;
    const quale = b.dataset.controllo;
    if(quale === 'notifiche' || quale === 'categorie') await attivaNotifichePromemoria();
    else if(quale === 'batteria') await apriImpostazioniBatteria();
    else if(quale === 'avvio') await apriAvvioAutomatico();
    setTimeout(renderControlloPromemoria, 800);
  });
  document.addEventListener('click', e => { if(e.target.closest('[data-sistema-batteria]')) apriImpostazioniBatteria(); });
  // Tornando dalle impostazioni di Android si ricontrolla tutto.
  document.addEventListener('visibilitychange', () => {
    if(document.hidden) return;
    if(!el('overlayControlloPromemoria').hidden) renderControlloPromemoria();
  });
}
async function attivaNotifichePromemoria(){
  const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
  if(!plugin) return;
  // 1) Se Android può ancora mostrare la richiesta, la mostriamo (con un limite di tempo: dopo un
  //    "no" definitivo alcuni telefoni non rispondono proprio).
  try{
    const stato = await plugin.checkPermissions();
    if(stato && String(stato.display).startsWith('prompt')){
      const r = await Promise.race([plugin.requestPermissions(), new Promise(ok => setTimeout(() => ok(null), 5000))]);
      if(r && r.display === 'granted' && await notificheAttive()){
        el('avvisoPermessiEvento').hidden = true;
        mostraToast('Notifiche attivate', 'successo');
        return;
      }
    }
  }catch(e){}
  if(await notificheAttive()){ el('avvisoPermessiEvento').hidden = true; mostraToast('Notifiche attivate', 'successo'); return; }
  // 2) Altrimenti si aprono le impostazioni: la categoria spenta, se è una sola; se no le notifiche dell'app.
  const avviso = pluginAvvisoEvento();
  if(avviso){
    try{
      const spenti = canaliNotificaSpenti;
      if(spenti.length === 1){
        mostraToast(`Accendi «Visualizza le notifiche» per «${spenti[0].nome}», poi torna nell'app.`, 'info', 6000);
        await avviso.apriImpostazioniNotifiche({ canale: spenti[0].id });
      } else if(spenti.length > 1){
        mostraToast('In «Categorie di notifica» accendi tutte le categorie, poi torna nell\'app.', 'info', 6000);
        await avviso.apriImpostazioniNotifiche();
      } else {
        mostraToast('Attiva «Mostra notifiche» e poi torna nell\'app.', 'info', 5000);
        await avviso.apriImpostazioniNotifiche();
      }
      return;
    }catch(e){ console.warn('Impostazioni notifiche non aperte:', e); }
  }
  mostraAvviso('Apri Impostazioni di Android → App → Turni → Notifiche e attivale.', 'Notifiche disattivate');
}

// Le notifiche Android vogliono un numero intero (32 bit) come identificativo, non la stringa
// "evento_1234567890123" che usiamo noi internamente — ne ricaviamo uno stabile dalle ultime
// cifre, così lo stesso evento ottiene sempre lo stesso numero (utile per sostituire/annullare
// il promemoria quando l'evento viene modificato o cancellato).
function idNotificaDaEvento(idEvento, indice){
  const cifre = String(idEvento).replace(/\D/g, '').slice(-9);
  const n = parseInt(cifre, 10) || 1;
  if(indice == null) return n; // id "vecchio" (un solo promemoria): serve ancora per annullare quelli già programmati
  return (n % 100000000) * 10 + indice; // un id diverso per ogni promemoria, sempre sotto il limite di Android
}

// ── Promemoria multipli (come Google Calendar) ──
const MAX_PROMEMORIA_EVENTO = 5;
const OPZIONI_PROMEMORIA_ORARIO = [
  [0, "All'orario dell'evento"], [5, '5 minuti prima'], [10, '10 minuti prima'], [15, '15 minuti prima'],
  [30, '30 minuti prima'], [60, '1 ora prima'], [120, '2 ore prima'], [1440, '1 giorno prima']
];
const OPZIONI_PROMEMORIA_TUTTO = [
  [0, 'Il giorno stesso'], [-1, 'La sera prima (20:00)'], [1440, '1 giorno prima'],
  [2880, '2 giorni prima'], [10080, '1 settimana prima']
];

// Elenco dei promemoria di un evento, anche per gli eventi salvati con le versioni precedenti.
function promemoriaDiEvento(ev){
  if(!ev) return [];
  if(Array.isArray(ev.promemoria)) return ev.promemoria.filter(p => p && Number.isFinite(p.min));
  if(ev.ricordami && !ev.tuttoIlGiorno) return [{ min: ev.anticipoMinuti || 0 }];
  return [];
}
function quandoPromemoria(iso, ev, p){
  if(ev.tuttoIlGiorno){
    if(p.min < 0){ const d = new Date(`${iso}T20:00:00`); d.setDate(d.getDate() - 1); return d; }
    const d = new Date(`${iso}T${ev.oraPromemoria || '08:00'}:00`);
    d.setDate(d.getDate() - Math.round(p.min / 1440));
    return d;
  }
  if(!ev.oraInizio) return null;
  const d = new Date(`${iso}T${ev.oraInizio}:00`);
  d.setMinutes(d.getMinutes() - p.min);
  return d;
}
const due = n => String(n).padStart(2, '0');
// Nuovo evento: inizio all'ora tonda successiva (oggi) o alle 9:00 (altri giorni), durata 1 ora.
function orariPredefinitiEvento(iso){
  let h = 9;
  const ora = new Date();
  const oggi = `${ora.getFullYear()}-${due(ora.getMonth() + 1)}-${due(ora.getDate())}`;
  if(iso === oggi) h = Math.min(ora.getHours() + 1, 23);
  return { inizio: `${due(h)}:00`, fine: h >= 23 ? '23:59' : `${due(h + 1)}:00` };
}
function aggiornaVistaOrariEvento(){
  const tutt = el('campoEventoTuttoIlGiorno').checked;
  el('campiEventoOrario').hidden = tutt;
  el('etichettaTuttoGiornoEvento').hidden = !tutt;
  el('campoEventoOraPromemoriaWrap').hidden = !tutt;
  if(!el('overlayEvento').hidden) aggiornaGiornataEvento();
}
function aggiungiRigaPromemoria(p){
  const tutt = el('campoEventoTuttoIlGiorno').checked;
  const opzioni = tutt ? OPZIONI_PROMEMORIA_TUTTO : OPZIONI_PROMEMORIA_ORARIO;
  const riga = document.createElement('div');
  riga.className = 'riga-promemoria';
  const sel = document.createElement('select');
  sel.className = 'pr-sel';
  opzioni.forEach(([v, t]) => sel.add(new Option(t, String(v))));
  if(!tutt) sel.add(new Option('Personalizzata…', 'x'));
  const num = document.createElement('input');
  num.type = 'number'; num.min = '1'; num.max = '999'; num.className = 'pr-num'; num.hidden = true; num.inputMode = 'numeric';
  const uni = document.createElement('select');
  uni.className = 'pr-unita'; uni.hidden = true;
  [['1', 'minuti'], ['60', 'ore'], ['1440', 'giorni']].forEach(([v, t]) => uni.add(new Option(t, v)));
  const x = document.createElement('button');
  x.type = 'button'; x.className = 'pr-x'; x.textContent = '✕'; x.setAttribute('aria-label', 'Togli promemoria');
  const min = p && Number.isFinite(p.min) ? p.min : (tutt ? 0 : 10);
  if(opzioni.some(([v]) => v === min)){
    sel.value = String(min);
  } else if(!tutt){
    sel.value = 'x';
    const f = min % 1440 === 0 ? 1440 : (min % 60 === 0 ? 60 : 1);
    uni.value = String(f); num.value = String(Math.max(1, Math.round(min / f)));
  } else {
    sel.add(new Option(`${Math.round(min / 1440)} giorni prima`, String(min))); sel.value = String(min);
  }
  const mostra = () => { const c = sel.value === 'x'; num.hidden = !c; uni.hidden = !c; };
  sel.addEventListener('change', mostra);
  x.addEventListener('click', () => { riga.remove(); aggiornaTestoPromemoriaEvento(); });
  mostra();
  riga.append(sel, num, uni, x);
  el('listaPromemoriaEvento').appendChild(riga);
}
function ridisegnaPromemoriaEvento(lista){
  el('listaPromemoriaEvento').innerHTML = '';
  const tutt = el('campoEventoTuttoIlGiorno').checked;
  const elenco = lista === null || lista === undefined ? [{ min: tutt ? 0 : 10 }] : lista;
  elenco.slice(0, MAX_PROMEMORIA_EVENTO).forEach(aggiungiRigaPromemoria);
  aggiornaTestoPromemoriaEvento();
}
function leggiPromemoriaDalForm(){
  const out = [];
  el('listaPromemoriaEvento').querySelectorAll('.riga-promemoria').forEach(riga => {
    const sel = riga.querySelector('.pr-sel');
    let min;
    if(sel.value === 'x'){
      const n = parseInt(riga.querySelector('.pr-num').value, 10);
      if(!(n > 0)) return;
      min = n * parseInt(riga.querySelector('.pr-unita').value, 10);
    } else {
      min = parseInt(sel.value, 10);
    }
    if(Number.isFinite(min) && !out.some(p => p.min === min)) out.push({ min });
  });
  return out;
}
function aggiornaTestoPromemoriaEvento(){
  const tutt = el('campoEventoTuttoIlGiorno').checked;
  const n = el('listaPromemoriaEvento').children.length;
  el('hintPromemoriaEvento').textContent = !n
    ? 'Nessun promemoria: tocca «Aggiungi promemoria» se ne vuoi uno.'
    : (tutt ? "Evento senza orario: i promemoria arrivano all'ora scelta qui sopra (tranne «La sera prima», alle 20:00)." : 'Puoi aggiungerne più di uno (massimo ' + MAX_PROMEMORIA_EVENTO + ').');
  el('btnAggiungiPromemoria').hidden = n >= MAX_PROMEMORIA_EVENTO;
  aggiornaCampiAvvisoEvento();
  controllaPermessiPromemoria();
}

// ── Avviso evento (suono/vibrazione di pochi secondi, anche in silenzioso) ──
// Funziona solo nell'app Android: è un piccolo modulo nativo (AvvisoEventoPlugin).
function pluginAvvisoEvento(){
  const C = window.Capacitor;
  if(!C || !(C.isNativePlatform && C.isNativePlatform())) return null;
  if(C.Plugins && C.Plugins.AvvisoEvento) return C.Plugins.AvvisoEvento;
  try{ return C.registerPlugin ? C.registerPlugin('AvvisoEvento') : null; }catch(e){ return null; }
}
function aggiornaCampiAvvisoEvento(){
  const wrap = el('campoEventoAvvisoWrap'); if(!wrap) return;
  const visibile = !!pluginAvvisoEvento() && el('listaPromemoriaEvento').children.length > 0;
  wrap.hidden = !visibile;
  el('campoEventoAvvisoModoWrap').hidden = el('campoEventoAvvisoDurata').value === '0';
  el('campoEventoAvvisoForte').checked = el('campoEventoAvvisoDurata').value !== '0';
}

// Slot di notifica per evento: 0..9 (fino a 5 promemoria × le prossime 2 ripetizioni).
const SLOT_NOTIFICA_EVENTO = 10;
const RIPETIZIONI_PROGRAMMATE = 2;
async function annullaNotificheEvento(idEvento, plugin, avviso, tranne){
  const ids = [idNotificaDaEvento(idEvento)];
  for(let i = 0; i < SLOT_NOTIFICA_EVENTO; i++) ids.push(idNotificaDaEvento(idEvento, i));
  const daAnnullare = tranne ? ids.filter(id => !tranne.has(id)) : ids;
  if(!daAnnullare.length) return;
  try{ await plugin.cancel({ notifications: daAnnullare.map(id => ({ id })) }); }catch(e){}
  if(avviso){ for(const id of daAnnullare){ try{ await avviso.annulla({ id }); }catch(e){} } }
}

// iso = giorno in cui l'evento è salvato (per un evento che si ripete: il primo).
// opzioni.silenzioso: nessun messaggio e nessuna richiesta di permessi (apertura app, ripristino backup).
// opzioni.soloAggiungi: riprogramma senza annullare nulla (all'apertura dell'app: le notifiche già
//   comparse restano dove sono).
async function schedulaPromemoriaEvento(iso, evento, opzioni = {}){
  const avvisa = (testo) => { if(!opzioni.silenzioso) mostraToast(testo, 'avviso'); };
  const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
  if(!plugin) return; // sul sito normale (o fuori dall'app) i promemoria non sono disponibili
  const avviso = pluginAvvisoEvento();
  const lista = promemoriaDiEvento(evento).slice(0, MAX_PROMEMORIA_EVENTO);
  const adesso = Date.now();
  const futuri = [];
  let passati = 0;
  // Evento che si ripete: si programmano le prossime 2 volte; le successive le aggiunge
  // l'apertura dell'app (riprogrammaPromemoriaEventi).
  const giorni = evento.ripeti ? prossimeOccorrenzeEvento(iso, evento, dataISO(new Date()), 60) : [iso];
  let ripetizione = 0;
  for(const giorno of giorni){
    if(ripetizione >= RIPETIZIONI_PROGRAMMATE) break;
    let usata = false;
    lista.forEach((p, indice) => {
      const quando = quandoPromemoria(giorno, evento, p);
      if(!quando) return;
      if(quando.getTime() <= adesso){ passati++; return; }
      futuri.push({ slot: ripetizione * MAX_PROMEMORIA_EVENTO + indice, quando, p, giorno });
      usata = true;
    });
    if(usata) ripetizione++;
  }
  const idsNuovi = new Set(futuri.map(f => idNotificaDaEvento(evento.id, f.slot)));
  // Con il modulo nativo un id riprogrammato sostituisce da solo quello vecchio: si annullano
  // solo gli altri, così una notifica dello stesso evento già comparsa non sparisce.
  if(!opzioni.soloAggiungi) await annullaNotificheEvento(evento.id, plugin, avviso, avviso ? idsNuovi : null);
  // Evento già passato (es. annotato dopo): niente avviso, non c'è nulla da ricordare.
  const inizioEvento = new Date(`${iso}T${evento.tuttoIlGiorno || !evento.oraInizio ? '23:59' : evento.oraInizio}:00`);
  if(passati && !evento.ripeti && inizioEvento.getTime() > adesso){
    avvisa(futuri.length ? 'Qualche promemoria è già passato: non verrà inviato.' : "L'orario del promemoria è già passato: non verrà inviato.");
  }
  if(!futuri.length) return;
  const corpo = (f) => {
    const giornoTesto = `${f.giorno.slice(8, 10)}/${f.giorno.slice(5, 7)}`;
    if(evento.tuttoIlGiorno){
      const base = evento.luogo ? `Tutto il giorno — ${evento.luogo}` : 'Tutto il giorno';
      return f.p.min !== 0 ? `Il ${giornoTesto}: ${base}` : base;
    }
    const base = evento.luogo ? `${evento.oraInizio} — ${evento.luogo}` : `Alle ${evento.oraInizio}`;
    return f.p.min >= 1440 ? `Il ${giornoTesto}: ${base}` : base;
  };
  try{
    // 1) Permesso notifiche (Android 13+): lo chiediamo esplicitamente, così se è negato lo diciamo.
    try{
      let perm = await plugin.checkPermissions();
      if(perm.display !== 'granted' && !opzioni.silenzioso) perm = await plugin.requestPermissions();
      if(perm.display !== 'granted'){
        avvisa('Notifiche disattivate per l\'app: attivale dalle impostazioni di Android.');
        return;
      }
    }catch(e){ console.warn('Permesso notifiche non verificabile:', e); }
    // 2) Modulo nativo: sia l'avviso forte (suono/vibrazione per pochi secondi) sia la notifica
    //    normale (durata 0), entrambi con i tasti Posticipa e Spegni.
    if(avviso){
      if(evento.avvisoSecondi > 0 && !opzioni.silenzioso){
        try{
          // Android 12+: per l'orario preciso serve il permesso "Allarmi e promemoria" (chiesto una volta sola).
          const chiave = 'turni_allarmi_esatti_chiesto';
          const ex = await plugin.checkExactNotificationSetting();
          if(ex && ex.exact_alarm === 'denied' && !localStorage.getItem(chiave)){
            localStorage.setItem(chiave, '1');
            await plugin.changeExactNotificationSetting();
          }
        }catch(e){}
      }
      for(const f of futuri){
        await avviso.programma({
          id: idNotificaDaEvento(evento.id, f.slot),
          titolo: evento.titolo,
          testo: corpo(f),
          quandoMs: f.quando.getTime(),
          durataSec: evento.avvisoSecondi > 0 ? evento.avvisoSecondi : 0,
          modo: evento.avvisoModo || 'suono_vibra'
        });
      }
      return;
    }
    // 3) Senza modulo nativo: notifiche di Capacitor. Canale v2: su Android le impostazioni di un
    //    canale già creato non si possono più cambiare. Importanza alta = suono + primo piano.
    try{ await plugin.deleteChannel({ id: 'promemoria_eventi' }); }catch(e){}
    try{
      await plugin.createChannel({
        id: 'promemoria_eventi_v2',
        name: 'Promemoria eventi',
        description: 'Avvisi per gli eventi del calendario',
        importance: 5,
        visibility: 1,
        vibration: true,
        lights: true
      });
    }catch(e){ console.warn('Canale notifiche non creato:', e); }
    // 4) allowWhileIdle: senza, Android usa un allarme che NON sveglia il telefono e con schermo
    //    spento / risparmio energetico la notifica compare in ritardo o mai.
    await plugin.schedule({ notifications: futuri.map(f => ({
      id: idNotificaDaEvento(evento.id, f.slot),
      title: evento.titolo,
      body: corpo(f),
      channelId: 'promemoria_eventi_v2',
      schedule: { at: f.quando, allowWhileIdle: true }
    })) });
  }catch(e){
    console.warn('Promemoria non programmato:', e);
    avvisa('Non è stato possibile programmare il promemoria.');
  }
}

// All'apertura dell'app (e dopo un ripristino): riprogramma i promemoria futuri di tutti gli eventi.
// Serve se Android li ha cancellati (app chiusa forzatamente, risparmio energetico aggressivo) e
// per far "scorrere" gli eventi che si ripetono, di cui si programmano solo le prossime volte.
async function riprogrammaPromemoriaEventi(opzioni = { soloAggiungi: true }){
  if(!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications)) return;
  const oggi = dataISO(new Date());
  for(const iso of Object.keys(AppState.eventiGiorno || {})){
    for(const ev of (AppState.eventiGiorno[iso] || [])){
      if(!ev || !ev.id || !promemoriaDiEvento(ev).length) continue;
      if(ev.ripeti ? (ev.ripetiFino && ev.ripetiFino < oggi) : iso < oggi) continue;
      try{ await schedulaPromemoriaEvento(iso, ev, { silenzioso: true, soloAggiungi: !!opzioni.soloAggiungi }); }catch(e){}
    }
  }
}

async function annullaPromemoriaEvento(idEvento){
  const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
  if(!plugin) return;
  await annullaNotificheEvento(idEvento, plugin, pluginAvvisoEvento());
}

// Colore dell'evento: pallini nel modulo, uno solo scelto.
let coloreEventoScelto = COLORI_EVENTO[0];
const NOMI_COLORI_EVENTO = ['Blu', 'Verde', 'Arancione', 'Rosso', 'Viola', 'Ottanio', 'Marrone', 'Grigio'];
function nomeColoreEvento(c){ const i = COLORI_EVENTO.indexOf(c); return i >= 0 ? NOMI_COLORI_EVENTO[i] : 'Colore'; }
function impostaColoreEventoForm(colore){
  coloreEventoScelto = colore;
  const host = el('sceltaColoreEvento');
  if(!host) return;
  if(!host.children.length){
    host.innerHTML = COLORI_EVENTO.map(c => `<button type="button" role="radio" data-colore-evento="${c}" style="background:${c}" aria-label="${nomeColoreEvento(c)}"></button>`).join('');
    host.addEventListener('click', e => { const b = e.target.closest('[data-colore-evento]'); if(b) impostaColoreEventoForm(b.dataset.coloreEvento); });
  }
  host.querySelectorAll('[data-colore-evento]').forEach(b => {
    const scelto = b.dataset.coloreEvento === colore;
    b.classList.toggle('attivo', scelto);
    b.setAttribute('aria-checked', scelto ? 'true' : 'false');
  });
}

function salvaEventoV2(){
  if(!giornoSelezionato) return;
  const titolo = el('campoEventoTitolo').value.trim();
  if(!titolo){ mostraToast('Dai un titolo all\'evento prima di salvare.', 'avviso'); return; }
  const tuttoIlGiorno = el('campoEventoTuttoIlGiorno').checked;
  const promemoria = leggiPromemoriaDalForm();
  const isoEvento = eventoInModificaV2 ? eventoInModificaV2.iso : giornoSelezionato;
  const ripeti = el('campoEventoRipeti').value;
  const ripetiFino = ripeti ? el('campoEventoRipetiFino').value : '';
  if(ripetiFino && ripetiFino < isoEvento){
    mostraToast('La data «Fino al» viene prima dell\'evento.', 'avviso');
    return;
  }
  if(!tuttoIlGiorno && promemoria.length && !el('campoEventoOraInizio').value){
    mostraToast("Imposta l'orario di Inizio: serve per il promemoria.", 'avviso');
    return;
  }
  const dati = {
    titolo,
    tuttoIlGiorno,
    oraInizio: tuttoIlGiorno ? '' : el('campoEventoOraInizio').value,
    oraFine: tuttoIlGiorno ? '' : el('campoEventoOraFine').value,
    colore: coloreEventoScelto,
    luogo: el('campoEventoLuogo').value.trim(),
    note: el('campoEventoNote').value.trim(),
    promemoria,
    oraPromemoria: el('campoEventoOraPromemoria').value || '08:00',
    ricordami: promemoria.length > 0,
    anticipoMinuti: promemoria.length ? Math.max(0, promemoria[0].min) : 0,
    avvisoSecondi: parseInt(el('campoEventoAvvisoDurata').value, 10) || 0,
    avvisoModo: el('campoEventoAvvisoModo').value || 'suono_vibra',
    ripeti,
    ripetiFino
  };
  if(!ripeti) dati.eccezioni = []; // senza ripetizioni i giorni "saltati" non hanno più senso
  if(!AppState.eventiGiorno[isoEvento]) AppState.eventiGiorno[isoEvento] = [];
  const lista = AppState.eventiGiorno[isoEvento];
  let eventoSalvato;
  if(eventoInModificaV2){
    const esistente = lista.find(e => e.id === eventoInModificaV2.id);
    if(esistente){ Object.assign(esistente, dati); eventoSalvato = esistente; }
  } else {
    eventoSalvato = { id: 'evento_' + Date.now(), ...dati };
    lista.push(eventoSalvato);
  }
  salvaEventiGiornoStorage();
  if(eventoSalvato) schedulaPromemoriaEvento(isoEvento, eventoSalvato);
  el('overlayEvento').hidden = true;
  renderListaEventiGiornoV2();
  renderCalendario();
  mostraToast('Evento salvato', 'successo');
}

// Evento che si ripete: toglie solo la ripetizione del giorno aperto, il resto della serie resta.
function eliminaEventoSoloGiornoV2(){
  if(!eventoInModificaV2) return;
  const { iso, id, giorno } = eventoInModificaV2;
  const ev = (AppState.eventiGiorno[iso] || []).find(e => e.id === id);
  if(!ev) return;
  ev.eccezioni = [...new Set([...(ev.eccezioni || []), giorno])];
  salvaEventiGiornoStorage();
  schedulaPromemoriaEvento(iso, ev, { silenzioso: true });
  el('overlayEvento').hidden = true;
  renderListaEventiGiornoV2();
  renderCalendario();
  mostraToast('Evento tolto da questo giorno', 'successo');
}

function eliminaEventoV2(){
  if(!eventoInModificaV2) return;
  annullaPromemoriaEvento(eventoInModificaV2.id);
  const lista = AppState.eventiGiorno[eventoInModificaV2.iso];
  if(lista){
    AppState.eventiGiorno[eventoInModificaV2.iso] = lista.filter(e => e.id !== eventoInModificaV2.id);
    if(!AppState.eventiGiorno[eventoInModificaV2.iso].length) delete AppState.eventiGiorno[eventoInModificaV2.iso];
  }
  salvaEventiGiornoStorage();
  el('overlayEvento').hidden = true;
  renderListaEventiGiornoV2();
  renderCalendario();
  mostraToast('Evento eliminato', 'successo');
}

// ===================== Straordinario rapido dalla scheda Indennità =====================
function apriStraordinarioRapidoV2(){
  if(!giornoPerPopupV2) return;
  const t = AppState.turni[giornoPerPopupV2];
  if(!t || !t.oraInizio || !t.oraFine){
    mostraToast('Assegna prima un turno di lavoro a questo giorno: lo straordinario si calcola a partire dal suo orario.', 'avviso');
    return;
  }
  el('campoStrRapidoOre').value = '';
  el('campoStrRapidoPosizione').value = 'prima';
  el('campoStrRapidoOrarioInizio').value = '';
  el('campoStrRapidoOrarioFine').value = '';
  el('campoStrRapidoPosizione').value = 'dopo';
  aggiornaStrRapidoV2();
  el('overlayStraordinarioRapido').hidden = false;
}
// Mostra subito l'orario che verrà salvato (es. "19:00 → 21:00 · 2 h").
function aggiornaStrRapidoV2(){
  const t = AppState.turni[giornoPerPopupV2] || {};
  const box = el('anteprimaStrRapido');
  document.querySelectorAll('#overlayStraordinarioRapido .scelta-prima-dopo [data-valore]').forEach(b => b.classList.toggle('attivo', b.dataset.valore === el('campoStrRapidoPosizione').value));
  if(!box) return;
  const mi = el('campoStrRapidoOrarioInizio').value, mf = el('campoStrRapidoOrarioFine').value;
  const ore = Number(el('campoStrRapidoOre').value) || 0;
  let r = null;
  if(mi && mf) r = { inizio: mi, fine: mf };
  else if(ore > 0 && t.oraInizio && t.oraFine) r = calcolaOrarioStraordinarioDaOre(t.oraInizio, t.oraFine, ore, el('campoStrRapidoPosizione').value);
  box.textContent = r && r.inizio ? `${r.inizio} → ${r.fine}` + (ore > 0 && !(mi && mf) ? ` · ${oreEMinuti(ore)}` : '') : '';
}
function salvaStraordinarioRapidoV2(){
  if(!giornoPerPopupV2) return;
  const iso = giornoPerPopupV2;
  const t = AppState.turni[iso];
  if(!t || !t.oraInizio || !t.oraFine) return;
  const orarioManualeInizio = el('campoStrRapidoOrarioInizio').value;
  const orarioManualeFine = el('campoStrRapidoOrarioFine').value;
  let r;
  if(orarioManualeInizio && orarioManualeFine){
    r = { inizio: orarioManualeInizio, fine: orarioManualeFine };
  } else {
    const ore = el('campoStrRapidoOre').value;
    const posizione = el('campoStrRapidoPosizione').value;
    if(!ore || Number(ore) <= 0){ mostraToast('Inserisci quante ore di straordinario (oppure l\'orario esatto qui sotto).', 'avviso'); return; }
    r = calcolaOrarioStraordinarioDaOre(t.oraInizio, t.oraFine, ore, posizione);
  }
  // Il primo blocco straordinario libero va nella coppia "Prima"; se è già occupata (raro, da
  // un'aggiunta precedente) usiamo la coppia "Dopo" — le stesse due coppie usate dal pannello
  // completo, quindi tutto resta coerente comunque poi si riapra il turno.
  if(!t.straordinarioPrimaInizio){ t.straordinarioPrimaInizio = r.inizio; t.straordinarioPrimaFine = r.fine; }
  else { t.straordinarioDopoInizio = r.inizio; t.straordinarioDopoFine = r.fine; }
  salvaTurniStorage();
  el('overlayStraordinarioRapido').hidden = true;
  renderCalendario();
  mostraToastAnnulla('Straordinario aggiunto');
}

function apriRientroRapidoV2(){
  if(!giornoPerPopupV2) return;
  const t = AppState.turni[giornoPerPopupV2];
  if(!t || !t.oraInizio || !t.oraFine){
    mostraToast('Assegna prima un turno di lavoro a questo giorno: il rientro si aggiunge a un turno già presente.', 'avviso');
    return;
  }
  el('campoRientroRapidoInizio').value = t.secondoOraInizio || '';
  el('campoRientroRapidoFine').value = t.secondoOraFine || '';
  el('btnRimuoviRientroRapido').hidden = !t.secondoAttivo;
  el('overlayRientroRapido').hidden = false;
}
function salvaRientroRapidoV2(){
  if(!giornoPerPopupV2) return;
  const iso = giornoPerPopupV2;
  const t = AppState.turni[iso];
  if(!t || !t.oraInizio || !t.oraFine) return;
  const inizio = el('campoRientroRapidoInizio').value;
  const fine = el('campoRientroRapidoFine').value;
  if(!inizio || !fine){ mostraToast('Inserisci sia l\'ora di inizio sia quella di fine del rientro.', 'avviso'); return; }
  t.secondoAttivo = true;
  t.secondoOraInizio = inizio;
  t.secondoOraFine = fine;
  salvaTurniStorage();
  el('overlayRientroRapido').hidden = true;
  renderCalendario();
  renderListaModelliTurniV2();
  mostraToastAnnulla('Rientro aggiunto');
}
function rimuoviRientroRapidoV2(){
  if(!giornoPerPopupV2) return;
  const t = AppState.turni[giornoPerPopupV2];
  if(!t) return;
  t.secondoAttivo = false;
  t.secondoOraInizio = '';
  t.secondoOraFine = '';
  salvaTurniStorage();
  el('overlayRientroRapido').hidden = true;
  renderCalendario();
  renderListaModelliTurniV2();
  mostraToast('Rientro rimosso', 'successo');
}

// ===================== Personalizza Report: mostra/nascondi blocchi a scelta =====================
// Applica lo stato attuale di AppState.reportBlocchi ai contenitori reali della pagina.
// "Prossimo turno" e "Riepilogo mese" restano dentro sezioneReportTop indipendentemente dal fatto
// che siano nascosti: nascondiamo solo i LORO elementi, non l'intera sezione (che ospita anche il
// titolo "Report" e il pulsante ⚙️, sempre visibili).
// Riepilogo di sola lettura del giorno selezionato, mostrato dentro "Il giorno e altri strumenti"
// sotto il calendario — così si vede cosa c'è quel giorno senza doverlo aprire, e da lì un
// pulsante porta dritto alla modifica se serve.
function aggiornaRiepilogoGiornoSelezionatoV2(){
  const box = el('riepilogoGiornoSelezionatoV2');
  const boxIndennita = el('indennitaGiornoSelezionatoV2');
  if(!box || !giornoSelezionato) return;
  const d = new Date(giornoSelezionato + 'T00:00:00');
  const GIORNI = ['Domenica','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato'];
  const dataLunga = `${GIORNI[d.getDay()]} ${d.getDate()} ${NOMI_MESI[d.getMonth()].toLowerCase()}`;
  const t = AppState.turni[giornoSelezionato];
  let nome = 'Nessun turno', orario = '', colore = 'var(--bordo)', ore = '';
  if(t && t.riposo){ nome = 'Riposo'; colore = coloreRiposo(); }
  else if(t && t.assenzaTipo){
    const voce = (AppState.assenze || []).find(a => a.id === t.assenzaTipo);
    nome = voce ? voce.nome : 'Assenza';
    colore = coloreCategoria('assenza');
  } else if(t && t.oraInizio && t.oraFine){
    const modelli = AppState.modelliTurno || [];
    const m = modelli.find(x => !x.riposo && turnoUsaModello(t, x));
    const cat = categoriaTurno(t.oraInizio, t.oraFine, giornoSelezionato);
    // v3.8.36: orari cambiati a mano → nome e colore del tuo turno della stessa fascia, come nel calendario.
    nome = m ? m.nome : (typeof nomeGiornoVista === 'function' && nomeGiornoVista(t) !== 'Turno' ? nomeGiornoVista(t) : (cat.charAt(0).toUpperCase() + cat.slice(1)));
    colore = m ? coloreModelloV2(m) : (typeof coloreGiornoVista === 'function' ? coloreGiornoVista(t) : coloreCategoria(cat));
    orario = `${t.oraInizio} – ${t.oraFine}`;
    if(t.secondoAttivo && t.secondoOraInizio && t.secondoOraFine) orario += ` · rientro ${t.secondoOraInizio} – ${t.secondoOraFine}`;
    if(typeof classificaTurno === 'function'){
      const tot = classificaTurno(t).oreTotali;
      if(tot > 0) ore = formatOreMinuti(tot);
    }
  } else if(t) nome = 'Turno incompleto';
  // v3.8.10: la data sta sopra; il turno è una riga da toccare (apre "Modifica il giorno"), come un evento in Google Calendar.
  el('dataGiornoSelezionatoV2').textContent = dataLunga;
  el('oggiGiornoSelezionatoV2').hidden = giornoSelezionato !== dataISO(new Date());
  const festa = nomeFestivita(giornoSelezionato);
  el('festaGiornoSelezionatoV2').hidden = !festa;
  el('festaGiornoSelezionatoV2').textContent = festa ? ` · ${festa}` : '';
  // v3.8.48: un turno bianco avrebbe la striscia invisibile: si usa la versione scurita del suo colore.
  const coloreBarra = coloreQuasiBianco(colore) ? coloreLeggibileSuChiaro(colore) : colore;
  box.innerHTML = `<span class="giorno-v3-barra" style="background:${escapeHtml(coloreBarra)}"></span>
    <span class="giorno-v3-testi"><span class="giorno-v3-nome">${escapeHtml(nome)}</span>${orario ? `<span class="giorno-v3-orario">${escapeHtml(orario)}</span>` : ''}</span>
    ${ore ? `<span class="giorno-v3-ore">${escapeHtml(ore)}</span>` : ''}`;
  const linkCancella = el('btnCancellaTurniMese');
  if(linkCancella) linkCancella.textContent = `Cancella i turni di ${NOMI_MESI[meseCorrente].toLowerCase()}…`;
  const meseCanc = el('meseCancellaTurni'); if(meseCanc) meseCanc.textContent = `${NOMI_MESI[meseCorrente]} ${annoCorrente} (il mese aperto nel calendario)`;
  renderListaEventiGiornoV2();
  if(!boxIndennita) return;
  if(!t || !t.oraInizio || !t.oraFine){ boxIndennita.hidden = true; boxIndennita.innerHTML = ''; return; }
  const pezzi = [];
  INDENNITA_RAPIDE_V2.forEach(x => { if(t[x.chiave]) pezzi.push(`<span class="indennita-giorno-badge">${iconaIndennita(x.chiave)}${escapeHtml(x.chiave === 'buonoPasto' && numeroBuoniPasto(t) === 2 ? '2 buoni pasto' : x.nome)}</span>`); });
  if(typeof classificaTurno === 'function' && typeof totaleStraordinario === 'function'){
    const c = classificaTurno(t);
    const oreStr = totaleStraordinario(c);
    if(oreStr > 0) pezzi.push(`<span class="indennita-giorno-badge indennita-giorno-badge-str">${iconaIndennita('straordinario')}Straordinario ${formatOreMinuti(oreStr)}</span>`);
  }
  if(!pezzi.length){ boxIndennita.hidden = true; boxIndennita.innerHTML = ''; return; }
  boxIndennita.hidden = false;
  boxIndennita.innerHTML = pezzi.join('');
}

// v2.94: Cedolino e Statistiche dell'anno restano chiusi finché non si tocca la loro riga in fondo al Report.
const reportAperto = { cedolino: false, statistiche: false };
function apriChiudiReport(quale){
  reportAperto[quale] = !reportAperto[quale];
  applicaVisibilitaReportBlocchi();
  if(reportAperto[quale]){
    const dove = el(quale === 'cedolino' ? 'sezioneCedolino' : 'sezioneStatisticheGrafici');
    if(dove) setTimeout(() => dove.scrollIntoView({ block: 'start', behavior: 'smooth' }), 30);
  }
}
function applicaVisibilitaReportBlocchi(){
  const b = AppState.reportBlocchi || {};
  ['cedolino', 'statistiche'].forEach(k => {
    const riga = document.querySelector(`[data-apri-report="${k}"]`);
    if(riga){ riga.hidden = b[k] === false; riga.classList.toggle('aperto', !!reportAperto[k]); }
  });
  const mappa = {
    prossimoTurno: 'prossimoTurnoWidget',
    riepilogoMese: 'riepilogoTurniV45',
    riepilogoOre: 'sezioneRiepilogo',
    statistiche: 'sezioneStatisticheGrafici',
    cedolino: 'sezioneCedolino'
  };
  Object.keys(mappa).forEach(chiave => {
    const el1 = el(mappa[chiave]);
    const chiuso = (chiave === 'cedolino' || chiave === 'statistiche') && !reportAperto[chiave];
    if(el1) el1.hidden = (b[chiave] === false) || chiuso;
  });
  // Il Cedolino comprende più sezioni oltre a quella principale: le nascondiamo tutte insieme.
  ['sezioneAccreditoConto','sezioneRiepilogoAnnuale'].forEach(id => {
    const n = el(id);
    if(n) n.hidden = (b.cedolino === false) || !reportAperto.cedolino;
  });
  document.querySelectorAll('#vistaCedolino > details.cedolino-sezione-secondaria').forEach(d => { d.hidden = (b.cedolino === false) || !reportAperto.cedolino; });
}

function apriPersonalizzaReport(){
  const overlay = el('overlayPersonalizzaReport');
  if(!overlay) return;
  const b = AppState.reportBlocchi || {};
  const setChecked = (id, val) => { const c = el(id); if(c) c.checked = val !== false; };
  setChecked('toggleReportProssimoTurno', b.prossimoTurno);
  setChecked('toggleReportRiepilogoMese', b.riepilogoMese);
  setChecked('toggleReportRiepilogoOre', b.riepilogoOre);
  setChecked('toggleReportStatistiche', b.statistiche);
  setChecked('toggleReportCedolino', b.cedolino);
  overlay.hidden = false;
}

document.addEventListener('DOMContentLoaded', inizializza);

/* ---------------------------------------------------------
   PWA — registrazione service worker (offline + installabile)
   --------------------------------------------------------- */
// v2.99: nell'app Android il service worker non serve (i file sono dentro l'app) e faceva
// comparire "Nuova versione disponibile" a ogni installazione: lo togliamo se c'era.
const APP_ANDROID_SW = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())
  || (location.hostname === 'localhost' && !location.port);
if(APP_ANDROID_SW && 'serviceWorker' in navigator){
  navigator.serviceWorker.getRegistrations().then(regs => regs.forEach(r => r.unregister())).catch(() => {});
  if(window.caches) caches.keys().then(k => k.forEach(c => caches.delete(c))).catch(() => {});
} else if('serviceWorker' in navigator){
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then(registrazione => {
      // Controlla subito se c'è un aggiornamento in attesa (senza aspettare il controllo
      // periodico del browser, che può metterci ore su un'app aperta raramente).
      registrazione.update().catch(() => {});

      // Se un nuovo service worker è già pronto ma non ancora attivo (successo prima che
      // questa pagina si caricasse), avvisa subito.
      if(registrazione.waiting) mostraAvvisoNuovaVersione(registrazione.waiting);

      // Se un nuovo service worker inizia l'installazione ORA (mentre l'app è aperta),
      // aspettiamo che finisca di installarsi e poi avvisiamo.
      registrazione.addEventListener('updatefound', () => {
        const installing = registrazione.installing;
        if(!installing) return;
        installing.addEventListener('statechange', () => {
          if(installing.state === 'installed' && navigator.serviceWorker.controller){
            mostraAvvisoNuovaVersione(installing);
          }
        });
      });
    }).catch((e) => console.warn('Service worker non registrato:', e));
    // NOTA: qui prima c'era anche una ricarica automatica quando il nuovo service worker
    // prendeva il controllo ("controllerchange"). Rimossa: con aggiornamenti ravvicinati come
    // in questa fase di lavoro, poteva scattare ad ogni apertura dell'app invece che una sola
    // volta, causando un ciclo di ricariche continue che impediva di usare l'app. Ora la
    // ricarica avviene solo al tocco esplicito di "Aggiorna ora" qui sotto, mai da sola.
  });
}

// Avviso "nuova versione disponibile": invece di ricaricare subito da soli (interromperebbe
// l'utente a metà di qualcosa, es. mentre sta scrivendo un turno), mostriamo un invito esplicito;
// al tocco, diciamo al nuovo service worker di attivarsi e ricarichiamo noi stessi la pagina
// dopo una breve pausa — non dipendiamo più dall'evento "controllerchange" del browser, che si
// è dimostrato inaffidabile con aggiornamenti così ravvicinati.
function mostraAvvisoNuovaVersione(worker){
  if(document.getElementById('avvisoNuovaVersioneV65')) return; // non duplicare l'avviso
  const banner = document.createElement('div');
  banner.id = 'avvisoNuovaVersioneV65';
  banner.className = 'avviso-nuova-versione-v65';
  banner.innerHTML = '<span>🔄 Nuova versione disponibile.</span><button type="button">Aggiorna ora</button>';
  banner.querySelector('button').addEventListener('click', () => {
    worker.postMessage({ tipo: 'skipWaiting' });
    banner.remove();
    setTimeout(() => window.location.reload(), 300);
  });
  document.body.appendChild(banner);
}

// ===================== Primo avvio guidato =====================
// Solo per chi installa l'app adesso: nessuna anagrafica, nessun turno, guida non ancora vista.
const benvenuto = { passo: 1, pattern: null, fase: 0 };
function deveMostrareBenvenuto(){
  return !TurniPSStorage.getItem(CHIAVE_BENVENUTO) && !AppState.anagrafica && !Object.keys(AppState.turni || {}).length;
}
function sequenzeDisponibiliBenvenuto(){
  const presenti = AppState.pattern || [];
  return presenti.concat(PATTERN_BASE_V2.filter(b => !presenti.some(p => p.id === b.id)));
}
function aggiornaGradoBenvenuto(){
  const box = el('benvenutoGrado');
  if(box) box.innerHTML = svgBadgeGrado(el('benvenutoQualifica').value);
}
function apriBenvenuto(){
  el('benvenutoQualifica').innerHTML = el('campoQualifica').innerHTML;
  el('benvenutoQualifica').value = 'Agente';
  aggiornaGradoBenvenuto();
  el('benvenutoRegione').innerHTML = el('campoRegione').innerHTML;
  el('benvenutoRegione').value = 'Lazio';
  benvenuto.passo = 1; benvenuto.pattern = null; benvenuto.fase = 0; benvenuto.scritti = 0; benvenuto.fine = null;
  el('benvenutoSaldi').innerHTML = '';
  const modelli = AppState.modelliTurno || [];
  el('benvenutoStriscia').innerHTML = ['sera', 'pomeriggio', 'mattina', 'notte', 'riposo', 'sera', 'pomeriggio'].map(id => {
    const m = modelli.find(x => x.id === id);
    return m ? `<span style="background:${coloreModelloV2(m)};${contornoSeChiaro(coloreModelloV2(m))};color:${testoSuColore(coloreModelloV2(m))}">${escapeHtml(SIGLA_SINGOLA_CATEGORIA[id] || m.sigla || '')}</span>` : '';
  }).join('');
  renderSequenzeBenvenuto();
  mostraPassoBenvenuto(1);
  el('overlayBenvenuto').hidden = false;
}
// Sotto il nome della sequenza: i turni per esteso (se sono pochi) o quanti giorni dura.
function descrizioneSequenzaBenvenuto(p){
  const modelli = AppState.modelliTurno || [];
  if(p.giorni.length <= 5) return p.giorni.map(g => { const m = modelli.find(x => x.id === g.modelloId); return m ? nomeBreveModelloSeq(m) : '?'; }).join(' · ');
  return `${p.giorni.length} giorni a rotazione`;
}
function renderSequenzeBenvenuto(){
  const modelli = AppState.modelliTurno || [];
  el('benvenutoSequenze').innerHTML = sequenzeDisponibiliBenvenuto().map(p => {
    const striscia = p.giorni.map(g => { const m = modelli.find(x => x.id === g.modelloId); return `<i style="background:${m ? coloreModelloV2(m) : '#E8ECF0'};${contornoSeChiaro(m ? coloreModelloV2(m) : '#E8ECF0')}"></i>`; }).join('');
    return `<button type="button" class="card-sequenza${benvenuto.pattern === p.id ? ' in-uso' : ''}" data-benvenuto-pattern="${escapeHtml(p.id)}"><strong>${escapeHtml(p.nome)}</strong><span class="striscia-sequenza">${striscia}</span><span class="stato-sequenza"><small>${escapeHtml(descrizioneSequenzaBenvenuto(p))}</small></span></button>`;
  }).join('') + `<button type="button" class="card-sequenza${benvenuto.pattern === '' ? ' in-uso' : ''}" data-benvenuto-pattern=""><strong>Li inserisco a mano</strong><span class="stato-sequenza"><small>Tocchi i giorni sul calendario</small></span></button>`;
  const p = sequenzeDisponibiliBenvenuto().find(x => x.id === benvenuto.pattern);
  el('benvenutoFaseBox').hidden = !p;
  if(p){
    const oggi = new Date().toLocaleDateString('it-IT', { weekday:'long', day:'numeric', month:'long' });
    el('benvenutoFaseTitolo').textContent = `Oggi, ${oggi}, fai:`;
    el('benvenutoFase').innerHTML = p.giorni.map((g, i) => {
      const m = modelli.find(x => x.id === g.modelloId);
      const scelto = i === benvenuto.fase;
      const colore = m ? coloreModelloV2(m) : '#888';
      return `<button type="button" data-benvenuto-fase="${i}" class="${scelto ? 'attivo' : ''}" ${scelto ? `style="background:${colore};${contornoSeChiaro(colore)};border-color:${colore};color:${testoSuColore(colore)}"` : ''}>${p.giorni.length > 5 ? (i + 1) + '° ' : ''}${escapeHtml(nomeBreveModelloSeq(m))}</button>`;
    }).join('');
    // Anteprima: i prossimi 7 giorni come verranno.
    const giorniSett = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
    const oggiD = new Date();
    el('benvenutoSettimana').innerHTML = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(oggiD.getFullYear(), oggiD.getMonth(), oggiD.getDate() + i, 12);
      const g = p.giorni[(benvenuto.fase + i) % p.giorni.length];
      const m = modelli.find(x => x.id === g.modelloId);
      const col = m ? coloreModelloV2(m) : '#E8ECF0';
      const sigla = m ? (SIGLA_SINGOLA_CATEGORIA[m.id] || m.sigla || m.nome.slice(0, 2)) : '?';
      return `<div>${giorniSett[d.getDay()]}<b>${d.getDate()}</b><span style="background:${col};${contornoSeChiaro(col)};color:${testoSuColore(col)}">${escapeHtml(sigla)}</span></div>`;
    }).join('');
  }
  if(benvenuto.passo === 2) el('btnBenvenutoAvanti').textContent = benvenuto.pattern ? 'Crea i turni' : 'Avanti';
}
function mostraPassoBenvenuto(n){
  benvenuto.passo = n;
  document.querySelectorAll('[data-passo-benvenuto]').forEach(x => { x.hidden = Number(x.dataset.passoBenvenuto) !== n; });
  el('benvenutoPunti').querySelectorAll('i').forEach((x, i) => x.classList.toggle('attivo', i < n));
  el('btnBenvenutoIndietro').hidden = n === 1;
  el('btnBenvenutoAvanti').textContent = n === 5 ? 'Vai al calendario' : n === 2 && benvenuto.pattern ? 'Crea i turni' : 'Avanti';
  if(n === 3 && !el('benvenutoSaldi').innerHTML){
    el('benvenutoSaldi').innerHTML = formSaldiPartenzaHtml('benvenutoSaldo', valoriSaldiPartenza());
    el('benvenutoNotaSaldi').innerHTML = notaSpettantiCongedo();
  }
  if(n === 4){ aggiornaTemiBenvenuto(); aggiornaStatoNotificheBenvenuto(); aggiornaRigheBenvenutoPro(); }
  if(n === 5) renderRiepilogoBenvenuto();
  el('overlayBenvenuto').scrollTop = 0;
}
function aggiornaTemiBenvenuto(){
  const t = temaScelto();
  const scelto = t === 'nero' ? 'grigio' : t === 'luce' ? 'auto' : t;
  el('benvenutoTemi').querySelectorAll('[data-benvenuto-tema]').forEach(b => b.classList.toggle('attivo', b.dataset.benvenutoTema === scelto));
}
function renderRiepilogoBenvenuto(){
  const a = AppState.anagrafica || {};
  const anni = Number(a.anni) || 0;
  const p = sequenzeDisponibiliBenvenuto().find(x => x.id === benvenuto.pattern);
  const righe = [
    [`${a.qualifica || '—'} · ${anni} ${anni === 1 ? 'anno' : 'anni'} · ${a.regione || '—'}`, 'Profilo per stimare lo stipendio'],
    p ? [p.nome, benvenuto.scritti ? `${benvenuto.scritti} giorni nel calendario${benvenuto.fine ? ', fino al ' + new Date(benvenuto.fine + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long' }) : ''}` : 'Sequenza scelta']
      : ['Turni a mano', 'Tocca i giorni del calendario per inserirli'],
    [benvenuto.notificheAttive ? 'Notifiche attive' : 'Notifiche da attivare', `Promemoria del turno: ${el('benvenutoPromemoria').checked ? 'acceso' : 'spento'} · Widget: ${el('benvenutoWidget').checked ? 'acceso' : 'spento'}`]
  ];
  el('benvenutoRiepilogo').innerHTML = righe.map(([t, s], i) => {
    const fatto = i < 2 || benvenuto.notificheAttive;
    return `<div class="benvenuto-ok${fatto ? '' : ' da-fare'}"><b>${fatto ? '✓' : '○'}</b><span>${escapeHtml(t)}<small>${escapeHtml(s)}</small></span></div>`;
  }).join('');
}
function chiudiBenvenuto(){
  TurniPSStorage.setItem(CHIAVE_BENVENUTO, '1');
  TurniPSStorage.setItem(CHIAVE_NOVITA, VERSIONE_NOVITA); // chi ha appena fatto il primo avvio non ha bisogno delle novità
  el('overlayBenvenuto').hidden = true;
  mostraScheda('calendario');
  renderCalendario();
  renderAvvisiApp();
}
function avantiBenvenuto(){
  if(benvenuto.passo === 1){
    const segScelto = k => (document.querySelector(`[data-seg-benvenuto="${k}"] .attivo`) || {}).dataset?.valore || 'no';
    const quota = el('benvenutoQuotaSindacale').value;
    AppState.anagrafica = Object.assign({ addComunale: 0.8, coniugeACarico: 'no', figliOver21: 0, sindacato: 'no' }, AppState.anagrafica || {}, {
      qualifica: el('benvenutoQualifica').value, anni: el('benvenutoAnni').value, regione: el('benvenutoRegione').value,
      addComunale: Math.max(0, leggiNumeroItaliano(el('benvenutoAddComunale').value)),
      coniugeACarico: segScelto('coniuge'), figliOver21: Math.max(0, Number(el('benvenutoFigli').value) || 0), sindacato: segScelto('sindacato')
    });
    if(quota !== '') AppState.anagrafica.quotaSindacale = Math.max(0, leggiNumeroItaliano(quota));
    const reddito = leggiNumeroItaliano(el('benvenutoReddito').value);
    if(reddito > 0){ AppState.anagrafica.redditoAnnoPrecedente = reddito; AppState.anagrafica.redditoAnnoPrecedenteAnno = new Date().getFullYear() - 1; }
    salvaAnagraficaStorage();
    aggiornaRiassuntoAnagrafica();
    aggiornaRiassuntoAnagraficaAltro();
    mostraPassoBenvenuto(2);
    return;
  }
  if(benvenuto.passo === 2){
    if(benvenuto.pattern === null){ mostraToast('Scegli come lavori (o "Li inserisco a mano").', 'avviso'); return; }
    if(benvenuto.pattern){
      // Le sequenze di base, se mancano, si ricreano come nell'editor.
      if(!(AppState.pattern || []).some(p => p.id === benvenuto.pattern)){
        const seme = PATTERN_BASE_V2.find(x => x.id === benvenuto.pattern);
        if(seme){ AppState.pattern.push({ id: seme.id, nome: seme.nome, giorni: seme.giorni.map(g => ({ modelloId: g.modelloId, indennita: g.indennita || [], secondoTurno: g.secondoTurno || null })) }); salvaPatternStorage(); }
      }
      const sequenza = sequenzaDaPatternV2(benvenuto.pattern);
      const oggi = new Date();
      const fine = new Date(oggi.getFullYear(), oggi.getMonth() + 3, oggi.getDate() - 1, 12);
      const giorni = Math.round((fine - new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate(), 12)) / 86400000) + 1;
      if(sequenza && sequenza.length){
        benvenuto.scritti = generaTurniDaCiclo({ sequenza, dataInizioIso: dataISO(oggi), numeroGiorni: giorni, fase: benvenuto.fase, proteggiAssenze: true, sovrascrivi: true, patternId: benvenuto.pattern });
        benvenuto.fine = dataISO(fine);
      }
    }
    mostraPassoBenvenuto(3);
    return;
  }
  if(benvenuto.passo === 3){
    // Saldi di partenza: da qui in poi l'app conta congedo, recuperi e riposo compensativo.
    salvaSaldiPartenza(leggiFormSaldiPartenza('benvenutoSaldo'));
    mostraPassoBenvenuto(4);
    return;
  }
  if(benvenuto.passo === 4){
    // Promemoria e widget: si accendono solo se li hai accesi qui (all'inizio sono spenti).
    [['benvenutoPromemoria', 'campoPromemoriaTurno'], ['benvenutoWidget', 'campoWidget']].forEach(([da, a]) => {
      const voluto = el(da).checked, campo = el(a);
      if(campo && campo.checked !== voluto){ campo.checked = voluto; campo.dispatchEvent(new Event('change', { bubbles: true })); }
    });
    mostraPassoBenvenuto(5);
    return;
  }
  chiudiBenvenuto();
}
async function aggiornaStatoNotificheBenvenuto(){
  const nativo = !!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications);
  const box = el('benvenutoStatoNotifiche');
  if(!nativo){ box.textContent = 'Si attivano nell\'app per Android'; el('btnBenvenutoNotifiche').hidden = true; benvenuto.notificheAttive = false; return; }
  const attive = await notificheAttive();
  benvenuto.notificheAttive = attive;
  el('btnBenvenutoNotifiche').hidden = attive;
  box.textContent = attive ? '✓ Attive' : 'Per i promemoria di visite, corsi…';
}
function inizializzaBenvenuto(){
  on('btnSaltaBenvenuto', 'click', chiudiBenvenuto);
  on('benvenutoQualifica', 'change', aggiornaGradoBenvenuto);
  on('btnBenvenutoAvanti', 'click', avantiBenvenuto);
  on('btnBenvenutoIndietro', 'click', () => mostraPassoBenvenuto(Math.max(1, benvenuto.passo - 1)));
  on('btnBenvenutoNotifiche', 'click', async () => { await attivaNotifichePromemoria(); setTimeout(aggiornaStatoNotificheBenvenuto, 600); });
  on('overlayBenvenuto', 'click', e => {
    const anni = e.target.closest('[data-passo-benvenuto-anni]');
    if(anni){ const c = el('benvenutoAnni'); c.value = Math.max(0, (Number(c.value) || 0) + Number(anni.dataset.passoBenvenutoAnni)); return; }
    const figli = e.target.closest('[data-passo-benvenuto-figli]');
    if(figli){ const c = el('benvenutoFigli'); c.value = Math.max(0, (Number(c.value) || 0) + Number(figli.dataset.passoBenvenutoFigli)); return; }
    const seg = e.target.closest('[data-seg-benvenuto] [data-valore]');
    if(seg){
      seg.parentElement.querySelectorAll('[data-valore]').forEach(b => b.classList.toggle('attivo', b === seg));
      if(seg.parentElement.dataset.segBenvenuto === 'sindacato'){
        el('benvenutoRigaQuota').hidden = seg.dataset.valore !== 'si';
        if(seg.dataset.valore === 'si' && el('benvenutoQuotaSindacale').value === '') el('benvenutoQuotaSindacale').value = numeroIt2(quotaSindacaleMensile(null));
      }
      return;
    }
    const seq = e.target.closest('[data-benvenuto-pattern]');
    if(seq){ benvenuto.pattern = seq.dataset.benvenutoPattern; benvenuto.fase = 0; renderSequenzeBenvenuto(); return; }
    const fase = e.target.closest('[data-benvenuto-fase]');
    if(fase){ benvenuto.fase = Number(fase.dataset.benvenutoFase); renderSequenzeBenvenuto(); return; }
    const tema = e.target.closest('[data-benvenuto-tema]');
    if(tema){ scegliTema(tema.dataset.benvenutoTema); aggiornaTemiBenvenuto(); }
  });
  if(deveMostrareBenvenuto()) apriBenvenuto();
}

// ===================== Promemoria del turno =====================
// Spento all'inizio. Acceso: una notifica la sera prima (a un'ora scelta) oppure prima dell'inizio,
// per i turni di lavoro dei prossimi 14 giorni. Si riprogramma all'apertura e quando cambiano i turni.
const ID_BASE_PROMEMORIA_TURNO = 2100000000;
function impostazioniPromemoriaTurno(){
  const base = { attivo: false, modo: 'sera', ora: '20:00', minuti: 60 };
  try{ return Object.assign(base, JSON.parse(TurniPSStorage.getItem(CHIAVE_PROMEMORIA_TURNO) || '{}')); }catch(e){ return base; }
}
function salvaImpostazioniPromemoriaTurno(imp){ TurniPSStorage.setItem(CHIAVE_PROMEMORIA_TURNO, JSON.stringify(imp)); }
function nomeTurnoPerAvviso(t){
  const m = (AppState.modelliTurno || []).find(x => x.id === t.modelloId);
  return m ? m.nome : 'Turno';
}
// Le notifiche da programmare (anche senza Android: servono ai controlli automatici).
// v3.8.54: quando inizia il turno, visto dal momento dell'avviso: Oggi, Stasera, Stanotte, Domani o il giorno (es. «Giovedì 15»).
function testoQuandoTurno(avviso, inizio){
  const g0 = new Date(avviso.getFullYear(), avviso.getMonth(), avviso.getDate());
  const g1 = new Date(inizio.getFullYear(), inizio.getMonth(), inizio.getDate());
  const diff = Math.round((g1 - g0) / 86400000), h = inizio.getHours();
  if(diff === 0) return h >= 18 ? 'Stasera' : h < 6 ? 'Stanotte' : 'Oggi';
  if(diff === 1) return h < 6 && avviso.getHours() >= 12 ? 'Stanotte' : 'Domani';
  const g = inizio.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric' });
  return g.charAt(0).toUpperCase() + g.slice(1);
}
// Il primo turno di lavoro da adesso in poi (per la notifica di prova): { nome, testo } oppure null.
function prossimoTurnoDiLavoro(adesso = new Date()){
  for(let i = 0; i <= 31; i++){
    const g = new Date(adesso.getFullYear(), adesso.getMonth(), adesso.getDate() + i, 12);
    const iso = dataISO(g), t = AppState.turni[iso];
    if(!t || t.riposo || t.assenzaTipo || !t.oraInizio || !t.oraFine) continue;
    const seraPrima = typeof iniziaSeraPrima === 'function' && iniziaSeraPrima({ ...t, data: t.data || iso });
    const [h, m] = t.oraInizio.split(':').map(Number);
    const inizio = new Date(g.getFullYear(), g.getMonth(), g.getDate() - (seraPrima ? 1 : 0), h, m);
    if(inizio <= adesso) continue;
    return { nome: nomeTurnoPerAvviso(t), testo: `${testoQuandoTurno(adesso, inizio)} alle ${t.oraInizio} · fino alle ${t.oraFine}` };
  }
  return null;
}
function promemoriaTurnoDaProgrammare(adesso = new Date()){
  const imp = impostazioniPromemoriaTurno();
  if(!imp.attivo) return [];
  const out = [];
  const epoca = new Date(2020, 0, 1, 12);
  for(let i = 0; i <= 14; i++){
    const g = new Date(adesso.getFullYear(), adesso.getMonth(), adesso.getDate() + i, 12);
    const iso = dataISO(g);
    const t = AppState.turni[iso];
    if(!t || t.riposo || t.assenzaTipo || !t.oraInizio || !t.oraFine) continue;
    const nome = nomeTurnoPerAvviso(t);
    // v3.8.53: la Notte che inizia la sera prima parte il giorno precedente (es. martedì 23:30 per la Notte di mercoledì).
    const seraPrima = typeof iniziaSeraPrima === 'function' && iniziaSeraPrima({ ...t, data: t.data || iso });
    const gi = seraPrima ? new Date(g.getFullYear(), g.getMonth(), g.getDate() - 1, 12) : g;
    const [hi, mi] = t.oraInizio.split(':').map(Number);
    const inizio = new Date(gi.getFullYear(), gi.getMonth(), gi.getDate(), hi, mi);
    let quando;
    if(imp.modo === 'prima'){
      quando = new Date(inizio.getTime() - Number(imp.minuti || 60) * 60000);
    } else {
      // «Il giorno prima» all'ora scelta. Per la Notte che inizia la sera prima, se l'ora dell'avviso viene
      // prima dell'inizio l'avviso arriva lo stesso giorno in cui si parte (es. 20:00 per le 23:30).
      const [h, m] = (imp.ora || '20:00').split(':').map(Number);
      const stessoGiorno = seraPrima && (imp.ora || '20:00') < t.oraInizio;
      quando = new Date(gi.getFullYear(), gi.getMonth(), gi.getDate() - (stessoGiorno ? 0 : 1), h, m);
    }
    if(quando <= adesso) continue;
    // v3.8.54: «Prossimo turno: Notte» e sotto quando inizia (Stanotte/Stasera/Domani/Oggi alle …) e fino a quando.
    const min = Number(imp.minuti || 60);
    const tra = imp.modo === 'prima' ? `Tra ${min >= 60 ? (min / 60) + (min === 60 ? ' ora' : ' ore') : min + ' minuti'}, alle ${t.oraInizio}` : `${testoQuandoTurno(quando, inizio)} alle ${t.oraInizio}`;
    out.push({ id: ID_BASE_PROMEMORIA_TURNO + Math.round((g - epoca) / 86400000), title: `Prossimo turno: ${nome}`, body: `${tra} · fino alle ${t.oraFine}`, quando });
  }
  return out;
}
// v3.8.53: i promemoria del turno passano dal modulo nativo degli avvisi degli eventi (sveglia di sistema se manca
// il permesso «Allarmi e promemoria»). Con le notifiche di Capacitor, di notte col telefono fermo Android rimandava
// l'avviso anche di ore: per la Notte (es. avviso a mezzanotte per le 01:00) arrivava tardi o sembrava non arrivare.
// v3.8.55: una riprogrammazione alla volta, e dopo un salvataggio si toccano solo gli avvisi cambiati
// (prima ogni salvataggio rifaceva tutti gli avvisi dei 14 giorni, uno per uno, sul telefono).
// All'apertura dell'app (tutti = true) si rifanno tutti, per sicurezza.
let _codaPromemoriaTurni = Promise.resolve();
function riprogrammaPromemoriaTurni(tutti){
  _codaPromemoriaTurni = _codaPromemoriaTurni.then(() => riprogrammaPromemoriaTurniOra(tutti === true)).catch(() => {});
  return _codaPromemoriaTurni;
}
async function riprogrammaPromemoriaTurniOra(tutti){
  const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
  const avviso = typeof pluginAvvisoEvento === 'function' ? pluginAvvisoEvento() : null;
  if(!plugin && !avviso) return;
  let prima = [], firme = {};
  try{ prima = JSON.parse(localStorage.getItem('turni_promemoria_turno_ids') || '[]'); }catch(e){}
  try{ firme = JSON.parse(localStorage.getItem('turni_promemoria_turno_firme') || '{}') || {}; }catch(e){}
  const lista = promemoriaTurnoDaProgrammare();
  const nuovi = new Set(lista.map(x => x.id));
  const firma = x => `${x.quando.getTime()}|${x.title}|${x.body}`;
  // Quelli programmati con Capacitor (fino alla 3.8.52) si tolgono una volta sola; senza modulo nativo, sempre.
  const capacitorTolti = localStorage.getItem('turni_promemoria_turno_capacitor_tolti') === '1';
  if(plugin && prima.length && (!avviso || !capacitorTolti)){ try{ await plugin.cancel({ notifications: prima.map(id => ({ id })) }); }catch(e){} }
  if(avviso) localStorage.setItem('turni_promemoria_turno_capacitor_tolti', '1');
  if(avviso){ for(const id of prima){ if(!nuovi.has(id)){ try{ await avviso.annulla({ id }); }catch(e){} delete firme[id]; } } }
  localStorage.setItem('turni_promemoria_turno_ids', JSON.stringify(lista.map(x => x.id)));
  if(!lista.length){ localStorage.setItem('turni_promemoria_turno_firme', '{}'); return; }
  try{
    if(plugin){ const perm = await plugin.checkPermissions(); if(perm.display !== 'granted') return; }
    if(avviso){
      const nuoveFirme = {};
      for(const x of lista){
        nuoveFirme[x.id] = firma(x);
        if(!tutti && firme[x.id] === nuoveFirme[x.id]) continue; // uguale a prima: già programmato
        await avviso.programma({ id: x.id, titolo: x.title, testo: x.body, quandoMs: x.quando.getTime(), durataSec: 0, modo: 'suono_vibra' });
      }
      localStorage.setItem('turni_promemoria_turno_firme', JSON.stringify(nuoveFirme));
      return;
    }
    try{ await plugin.createChannel({ id: 'promemoria_turno', name: 'Promemoria del turno', description: 'Il turno di domani o tra poco', importance: 4, visibility: 1, vibration: true }); }catch(e){}
    await plugin.schedule({ notifications: lista.map(x => ({ id: x.id, title: x.title, body: x.body, channelId: 'promemoria_turno', schedule: { at: x.quando, allowWhileIdle: true } })) });
  }catch(e){ console.warn('Promemoria del turno non programmati:', e); }
}
function aggiornaVistaPromemoriaTurno(){
  const imp = impostazioniPromemoriaTurno();
  el('campoPromemoriaTurno').checked = imp.attivo;
  el('opzioniPromemoriaTurno').hidden = !imp.attivo;
  el('sceltaModoPromemoriaTurno').querySelectorAll('[data-modo-promemoria]').forEach(b => b.classList.toggle('attivo', b.dataset.modoPromemoria === imp.modo));
  el('rigaOraPromemoriaTurno').hidden = imp.modo !== 'sera';
  el('rigaMinutiPromemoriaTurno').hidden = imp.modo !== 'prima';
  el('campoOraPromemoriaTurno').value = imp.ora;
  el('campoMinutiPromemoriaTurno').value = String(imp.minuti);
  const nativo = !!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications);
  const d = el('descrizionePromemoriaTurno');
  d.textContent = !imp.attivo ? 'Spento' : !nativo ? 'Funziona nell\'app per Android'
    : imp.modo === 'sera' ? `La sera prima alle ${imp.ora}` : `${el('campoMinutiPromemoriaTurno').selectedOptions[0].textContent} prima dell'inizio`;
  d.classList.toggle('stato-attivo', imp.attivo);
}
function cambiaPromemoriaTurno(modifica){
  const imp = Object.assign(impostazioniPromemoriaTurno(), modifica);
  salvaImpostazioniPromemoriaTurno(imp);
  aggiornaVistaPromemoriaTurno();
  riprogrammaPromemoriaTurni(true);
}
function inizializzaPromemoriaTurno(){
  aggiornaVistaPromemoriaTurno();
  on('campoPromemoriaTurno', 'change', async e => {
    const acceso = e.target.checked;
    if(acceso){
      const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
      if(plugin){ try{ const p = await plugin.checkPermissions(); if(p.display !== 'granted') await plugin.requestPermissions(); }catch(err){} }
    }
    cambiaPromemoriaTurno({ attivo: acceso });
    if(acceso) mostraToast('Promemoria del turno acceso', 'successo');
    controllaNotifichePromemoriaTurno();
  });
  inizializzaControlloPromemoria();
  inizializzaAltroV4();
  on('btnAttivaNotificheTurno', 'click', async () => { await attivaNotifichePromemoria(); setTimeout(controllaNotifichePromemoriaTurno, 800); });
  // v3.8.55: tornando nell'app si ricontrollano le notifiche solo se è aperta la scheda Altro (dove si vedono gli avvisi).
  document.addEventListener('visibilitychange', () => { const a = el('sezioneAltro'); if(!document.hidden && a && a.offsetParent !== null) controllaNotifichePromemoriaTurno(); });
  on('sceltaModoPromemoriaTurno', 'click', e => { const b = e.target.closest('[data-modo-promemoria]'); if(b) cambiaPromemoriaTurno({ modo: b.dataset.modoPromemoria }); });
  on('campoOraPromemoriaTurno', 'change', e => cambiaPromemoriaTurno({ ora: e.target.value || '20:00' }));
  on('campoMinutiPromemoriaTurno', 'change', e => cambiaPromemoriaTurno({ minuti: Number(e.target.value) || 60 }));
  setTimeout(() => riprogrammaPromemoriaTurni(true), 5000);
}

// Dopo ogni salvataggio dei turni: promemoria del turno e widget si aggiornano (con calma).
let timerDopoTurni = null;
const _salvaTurniStorageOriginale = salvaTurniStorage;
salvaTurniStorage = function(){
  const r = _salvaTurniStorageOriginale.apply(this, arguments);
  clearTimeout(timerDopoTurni);
  timerDopoTurni = setTimeout(() => {
    riprogrammaPromemoriaTurni();
    if(typeof aggiornaWidget === 'function') aggiornaWidget();
  }, 1500);
  return r;
};

// ===================== Widget nella schermata Home =====================
// Spento all'inizio: finché è spento al widget non arriva nessun dato (mostra come accenderlo).
function widgetAttivo(){ return TurniPSStorage.getItem(CHIAVE_WIDGET) === '1'; }
// I prossimi 14 giorni già pronti da mostrare: nome, orario e colore.
function datiWidget(adesso = new Date()){
  if(!widgetAttivo()) return { attivo: false };
  const giorni = {};
  for(let i = -1; i <= 14; i++){
    const g = new Date(adesso.getFullYear(), adesso.getMonth(), adesso.getDate() + i, 12);
    const iso = dataISO(g);
    const t = AppState.turni[iso];
    if(!t) continue;
    if(t.assenzaTipo){
      const v = (AppState.assenze || []).find(a => a.id === t.assenzaTipo);
      giorni[iso] = { nome: v ? v.nome : 'Assenza', orario: '', colore: coloreCategoria('assenza') };
    } else if(t.riposo){
      giorni[iso] = { nome: 'Riposo', orario: '', colore: coloreRiposo() };
    } else if(t.oraInizio && t.oraFine){
      const m = (AppState.modelliTurno || []).find(x => x.id === t.modelloId);
      giorni[iso] = { nome: m ? m.nome : 'Turno', orario: `${t.oraInizio} – ${t.oraFine}`, colore: m ? coloreModelloV2(m) : coloreCategoria(categoriaTurno(t.oraInizio, t.oraFine, iso)) };
    }
  }
  return { attivo: true, giorni };
}
async function aggiornaWidget(){
  const avviso = pluginAvvisoEvento();
  if(!avviso || !avviso.aggiornaWidget) return;
  try{ await avviso.aggiornaWidget({ dati: JSON.stringify(datiWidget()) }); }catch(e){ console.warn('Widget non aggiornato:', e); }
}
function aggiornaVistaWidget(){
  const attivo = widgetAttivo();
  el('campoWidget').checked = attivo;
  el('opzioniWidget').hidden = !attivo;
  const nativo = !!pluginAvvisoEvento();
  const d = el('descrizioneWidget');
  d.textContent = !attivo ? 'Spento' : nativo ? 'Acceso: turno di oggi e domani' : 'Funziona nell\'app per Android';
  d.classList.toggle('stato-attivo', attivo);
}
function inizializzaWidget(){
  aggiornaVistaWidget();
  on('campoWidget', 'change', e => {
    TurniPSStorage.setItem(CHIAVE_WIDGET, e.target.checked ? '1' : '0');
    aggiornaVistaWidget();
    aggiornaWidget();
  });
  on('btnAggiungiWidget', 'click', async () => {
    const avviso = pluginAvvisoEvento();
    let ok = false;
    if(avviso && avviso.aggiungiWidget){ try{ ok = !!(await avviso.aggiungiWidget()).ok; }catch(e){} }
    el('aiutoWidget').hidden = ok;
    if(!ok && !avviso) mostraToast('Il widget c\'è solo nell\'app per Android.', 'info');
  });
  setTimeout(aggiornaWidget, 3000);
  // Riaprendo l'app (anche il giorno dopo) il widget si rinfresca.
  document.addEventListener('visibilitychange', () => { if(!document.hidden) aggiornaWidget(); });
}

// ===================== Esporta i turni (file .ics per Google Calendar) =====================
const esportaCal = { periodo: 'mesi3' };
function intervalloEsporta(){
  const oggi = new Date();
  if(esportaCal.periodo === 'mese') return [new Date(annoCorrente, meseCorrente, 1, 12), new Date(annoCorrente, meseCorrente + 1, 0, 12)];
  if(esportaCal.periodo === 'anno') return [new Date(annoCorrente, 0, 1, 12), new Date(annoCorrente, 11, 31, 12)];
  return [new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate(), 12), new Date(oggi.getFullYear(), oggi.getMonth() + 3, oggi.getDate() - 1, 12)];
}
function testoIcs(v){ return String(v).replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\n/g, '\\n'); }
// Il file: un evento per turno (orari con il fuso di Roma), riposi e assenze come giornate intere.
function creaIcsTurni(conRiposi, adesso = new Date()){
  const [da, a] = intervalloEsporta();
  const compatto = iso => iso.replace(/-/g, '');
  const stamp = adesso.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const righe = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Turni e Accessorio PS//IT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Turni', 'X-WR-TIMEZONE:Europe/Rome',
    'BEGIN:VTIMEZONE', 'TZID:Europe/Rome',
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
    'END:VTIMEZONE'];
  let quanti = 0;
  for(const g = new Date(da); g <= a; g.setDate(g.getDate() + 1)){
    const iso = dataISO(g);
    const t = AppState.turni[iso];
    if(!t) continue;
    const domani = dataISO(new Date(g.getFullYear(), g.getMonth(), g.getDate() + 1, 12));
    const evento = ['BEGIN:VEVENT', `UID:turno-${iso}@turni-accessorio-ps`, `DTSTAMP:${stamp}`];
    if(t.oraInizio && t.oraFine && !t.riposo && !t.assenzaTipo){
      const m = (AppState.modelliTurno || []).find(x => x.id === t.modelloId);
      // v3.8.53: la Notte che inizia la sera prima parte dal giorno precedente e finisce in questo giorno.
      const daSeraPrima = typeof iniziaSeraPrima === 'function' && iniziaSeraPrima({ ...t, data: t.data || iso });
      const inizioGiorno = daSeraPrima ? giornoPiu(iso, -1) : iso;
      const fineGiorno = daSeraPrima ? iso : (t.oraFine <= t.oraInizio ? domani : iso);
      const extra = [];
      ELENCO_INDENNITA.forEach(x => { if(x.chiave !== 'straordinario' && x.chiave !== 'servizioSvolto' && t[x.chiave]) extra.push(x.nome); });
      if(t.straordinarioPrimaInizio && t.straordinarioPrimaFine) extra.push(`Straordinario ${t.straordinarioPrimaInizio}–${t.straordinarioPrimaFine}`);
      if(t.straordinarioDopoInizio && t.straordinarioDopoFine) extra.push(`Straordinario ${t.straordinarioDopoInizio}–${t.straordinarioDopoFine}`);
      evento.push(`DTSTART;TZID=Europe/Rome:${compatto(inizioGiorno)}T${t.oraInizio.replace(':', '')}00`, `DTEND;TZID=Europe/Rome:${compatto(fineGiorno)}T${t.oraFine.replace(':', '')}00`, `SUMMARY:${testoIcs(m ? m.nome : 'Turno')}`);
      if(extra.length) evento.push(`DESCRIPTION:${testoIcs(extra.join(', '))}`);
    } else if(conRiposi && (t.riposo || t.assenzaTipo)){
      const v = t.assenzaTipo ? (AppState.assenze || []).find(x => x.id === t.assenzaTipo) : null;
      evento.push(`DTSTART;VALUE=DATE:${compatto(iso)}`, `DTEND;VALUE=DATE:${compatto(domani)}`, `SUMMARY:${testoIcs(t.riposo ? 'Riposo' : (v ? v.nome : 'Assenza'))}`, 'TRANSP:TRANSPARENT');
    } else continue;
    evento.push('END:VEVENT');
    righe.push(...evento);
    quanti++;
  }
  righe.push('END:VCALENDAR');
  return { testo: righe.join('\r\n') + '\r\n', quanti };
}
function aggiornaVistaEsporta(){
  el('sceltaPeriodoEsporta').querySelectorAll('[data-periodo-esporta]').forEach(b => b.classList.toggle('attivo', b.dataset.periodoEsporta === esportaCal.periodo));
  const { quanti } = creaIcsTurni(el('campoEsportaRiposi').checked);
  const [da, a] = intervalloEsporta();
  el('anteprimaEsporta').textContent = `${quanti} ${quanti === 1 ? 'giorno' : 'giorni'} dal ${dataBreve(dataISO(da))} al ${dataBreve(dataISO(a))}`;
  el('btnCreaFileCalendario').disabled = !quanti;
}
function inizializzaEsportaCalendario(){
  on('btnApriEsportaCalendario', 'click', () => { aggiornaVistaEsporta(); el('overlayEsportaCalendario').hidden = false; });
  on('btnChiudiEsportaCalendario', 'click', () => { el('overlayEsportaCalendario').hidden = true; });
  on('sceltaPeriodoEsporta', 'click', e => { const b = e.target.closest('[data-periodo-esporta]'); if(b){ esportaCal.periodo = b.dataset.periodoEsporta; aggiornaVistaEsporta(); } });
  on('campoEsportaRiposi', 'change', aggiornaVistaEsporta);
  on('btnCreaFileCalendario', 'click', async () => {
    const { testo, quanti } = creaIcsTurni(el('campoEsportaRiposi').checked);
    if(!quanti) return;
    const [da] = intervalloEsporta();
    await salvaOCondividiFile(`turni-${dataISO(da).slice(0, 7)}.ics`, testo, 'text/calendar');
    mostraToast(`File con ${quanti} giorni pronto`, 'successo');
  });
}


// ===================== Tabelle aggiornate dal sito =====================
// Una volta a settimana (se c'è rete) l'app legge il file pubblico turni/tabelle.json sul sito e, se
// ha una versione più nuova, aggiorna i valori ufficiali. Non invia nulla. Le modifiche fatte a mano
// dall'utente restano (sono salvate a parte). Senza rete o con un file non valido non cambia niente.
const URL_TABELLE_SITO = 'https://progetti.creationstudio.workers.dev/turni/tabelle.json';
const URL_PAGINA_TABELLE = 'https://progetti.creationstudio.workers.dev/tabelle-turni.html';
const CHIAVE_TABELLE_SITO_CONTROLLO = 'simCedolino_tabelleSitoControllo_v1';
function tabelleSitoValide(j){
  if(!j || j.formato !== 1 || typeof j.versione !== 'string' || !j.tabelle || typeof j.tabelle !== 'object') return false;
  const t = j.tabelle, base = TABELLE_PREDEFINITE;
  if(!t.stipendiAnnuiAttuale || !(Number(t.stipendiAnnuiAttuale['Agente']) > 0)) return false;
  // Ogni voce deve avere lo stesso tipo di quella dell'app, e i numeri devono essere sensati.
  const ok = (v, b) => {
    if(b === undefined) return true;
    if(typeof b === 'number') return v === null ? false : (typeof v === 'number' && isFinite(v) && v >= 0);
    if(Array.isArray(b)) return Array.isArray(v);
    if(b && typeof b === 'object') return v && typeof v === 'object' && Object.keys(v).every(k => ok(v[k], b[k]) || (k === 'fino' && v[k] === null));
    return true;
  };
  return Object.keys(t).every(k => ok(t[k], base[k]));
}
async function aggiornaTabelleDalSito({ forza = false, avvisaSeUguali = false } = {}){
  const adesso = Date.now();
  const ultimo = Number(TurniPSStorage.getItem(CHIAVE_TABELLE_SITO_CONTROLLO) || 0);
  if(!forza && adesso - ultimo < 7 * 86400000) return false;
  let j = null;
  try{
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctrl && ctrl.abort(), 8000);
    const r = await fetch(URL_TABELLE_SITO, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
    clearTimeout(timer);
    if(!r.ok) throw new Error('HTTP ' + r.status);
    j = await r.json();
  }catch(e){
    if(avvisaSeUguali) mostraToast('Non riesco a controllare: serve la connessione a internet.', 'avviso');
    return false;
  }
  TurniPSStorage.setItem(CHIAVE_TABELLE_SITO_CONTROLLO, String(adesso));
  if(!tabelleSitoValide(j)){ if(avvisaSeUguali) mostraToast('Il file delle tabelle sul sito non è valido: restano quelle attuali.', 'avviso'); return false; }
  const info = applicaTabelleSito();
  if(!versioneTabelleMaggiore(j.versione, info.versione)){
    if(avvisaSeUguali) mostraToast(`Le tabelle sono già aggiornate (versione ${info.versione}).`, 'successo');
    return false;
  }
  // Le modifiche fatte a mano si tengono da parte, si aggiornano i valori ufficiali e si riapplicano.
  const modifiche = differenzeTabelle(AppState.tabelle, clonaTabelleConSoglie(TABELLE_PREDEFINITE));
  TurniPSStorage.setItem(CHIAVE_TABELLE_SITO, JSON.stringify({ versione: j.versione, aggiornato: j.aggiornato || '', nota: j.nota || '', tabelle: j.tabelle }));
  unisciTabelleProfondo(TABELLE_PREDEFINITE, ripristinaSoglieInfinite(JSON.parse(JSON.stringify(j.tabelle))));
  infoTabelleUfficiali = { versione: j.versione, aggiornato: j.aggiornato || '', fonte: 'sito', nota: j.nota || '' };
  AppState.tabelle = ripristinaSoglieInfinite(unisciTabelleProfondo(clonaTabelleConSoglie(TABELLE_PREDEFINITE), modifiche));
  salvaTabelleStorage();
  try{ renderCalendario(); if(el('vistaTabelle') && !el('vistaTabelle').hidden) renderTabelle(); }catch(e){}
  mostraToast(`Tabelle aggiornate (versione ${j.versione})${j.nota ? ': ' + j.nota : ''}`, 'successo');
  return true;
}

// ===================== Colore dell'app =====================
// Si somma al tema (chiaro/scuro): cambia pulsanti, titoli, scheda attiva, oggi nel calendario e il
// riquadro di Assenze. I colori dei turni restano quelli scelti. All'inizio è Blu (nessuna classe).
const CHIAVE_ACCENTO = 'simCedolino_accento_v1';
const ACCENTI = { blu: 'Blu', verde: 'Verde', bordeaux: 'Bordeaux', viola: 'Viola', petrolio: 'Petrolio', arancio: 'Arancio' };
function accentoScelto(){
  let a = 'blu';
  try{ a = TurniPSStorage.getItem(CHIAVE_ACCENTO) || 'blu'; }catch(e){}
  return ACCENTI[a] ? a : 'blu';
}
function applicaAccento(){
  const a = accentoScelto();
  const radice = document.documentElement;
  Object.keys(ACCENTI).forEach(k => radice.classList.toggle('accento-' + k, k === a && k !== 'blu'));
  const descrizione = el('descrizioneAccento');
  if(descrizione) descrizione.textContent = ACCENTI[a];
  document.querySelectorAll('[data-accento]').forEach(b => {
    b.classList.toggle('attivo', b.dataset.accento === a);
    b.setAttribute('aria-pressed', b.dataset.accento === a ? 'true' : 'false');
  });
}
function scegliAccento(a){
  try{ TurniPSStorage.setItem(CHIAVE_ACCENTO, ACCENTI[a] ? a : 'blu'); }catch(e){}
  applicaAccento();
}

// ===================== Segnala un problema o un'idea =====================
// Apre l'app email con oggetto e testo già scritti. Nessun dato dei turni viene inviato.
const EMAIL_ASSISTENZA = 'creationstudioapp@gmail.com';
let tipoSegnalazione = 'Problema';
let versioneAppSegnala = '';
function infoAppSegnalazione(){
  const ua = navigator.userAgent || '';
  const android = (ua.match(/Android\s([\d.]+)/) || [])[1];
  const modello = (ua.match(/Android[^;]*;\s*([^;)]+?)(?:\sBuild|\))/) || [])[1];
  const temi = { auto: 'Automatico', luce: 'Luce', chiaro: 'Chiaro', grigio: 'Grigio', nero: 'Nero' };
  const tema = typeof temaScelto === 'function' ? (temi[temaScelto()] || temaScelto()) : '';
  const righe = [
    [etichettaVersioneSegnala(), android ? `Android ${android}` : '', modello ? modello.trim() : ''].filter(Boolean).join(' · '),
    [tema ? `Tema ${tema}` : '', `Colore ${ACCENTI[accentoScelto()]}`, AppState.anagrafica && AppState.anagrafica.qualifica ? `Qualifica ${AppState.anagrafica.qualifica}` : ''].filter(Boolean).join(' · '),
    `Saldi di partenza: ${typeof saldiPartenza === 'function' && saldiPartenza() ? 'sì' : 'no'}`
  ];
  return righe.filter(Boolean).join('\n');
}
function etichettaVersioneSegnala(){ return versioneAppSegnala ? `Versione ${versioneAppSegnala}` : 'Turni & Accessorio PS'; }
function aggiornaTipoSegnala(){
  document.querySelectorAll('[data-tipo-segnala]').forEach(b => b.classList.toggle('attivo', b.dataset.tipoSegnala === tipoSegnalazione));
}
function apriSegnala(){
  tipoSegnalazione = 'Problema';
  aggiornaTipoSegnala();
  el('testoSegnala').value = '';
  el('campoInfoSegnala').checked = true;
  el('infoSegnala').textContent = infoAppSegnalazione();
  el('infoSegnala').hidden = false;
  el('overlaySegnala').hidden = false;
  fetch('manifest.json').then(r => r.json()).then(m => {
    if(m && m.version){ versioneAppSegnala = m.version; el('infoSegnala').textContent = infoAppSegnalazione(); }
  }).catch(() => {});
}
function linkEmailSegnalazione(){
  const testo = el('testoSegnala').value.trim();
  const oggetto = `[Turni & Accessorio PS] ${tipoSegnalazione}${versioneAppSegnala ? ' · v' + versioneAppSegnala : ''}`;
  let corpo = testo || '';
  if(el('campoInfoSegnala').checked) corpo += `\n\n— Informazioni dell'app —\n${infoAppSegnalazione()}`;
  return `mailto:${EMAIL_ASSISTENZA}?subject=${encodeURIComponent(oggetto)}&body=${encodeURIComponent(corpo.trim())}`;
}
function inizializzaSegnalaEAccento(){
  applicaAccento();
  document.querySelectorAll('[data-accento]').forEach(b => b.addEventListener('click', () => scegliAccento(b.dataset.accento)));
  on('settingsSegnala', 'click', apriSegnala);
  on('btnChiudiSegnala', 'click', () => { el('overlaySegnala').hidden = true; });
  document.querySelectorAll('[data-tipo-segnala]').forEach(b => b.addEventListener('click', () => { tipoSegnalazione = b.dataset.tipoSegnala; aggiornaTipoSegnala(); }));
  on('campoInfoSegnala', 'change', e => { el('infoSegnala').hidden = !e.target.checked; });
  on('btnInviaSegnala', 'click', () => {
    if(!el('testoSegnala').value.trim()){ mostraToast('Scrivi prima cosa vuoi segnalare.', 'avviso'); return; }
    // Nell'app Android il link mailto apre l'app email del telefono.
    window.location.href = linkEmailSegnalazione();
    el('overlaySegnala').hidden = true;
  });
}

function chiudiFabGiorno(){
  const m = el('menuFabGiorno'); if(!m) return;
  m.hidden = true; el('veloFabGiorno').hidden = true;
  el('btnFabGiorno').classList.remove('aperto'); el('btnFabGiorno').setAttribute('aria-expanded', 'false');
}

// ── v3.8.12: "Annulla" dopo una modifica ai turni ──
function mostraToastAnnulla(messaggio){
  const prima = turniPrimaUltimoSalvataggio;
  mostraToast(messaggio, 'successo', 5000, prima === null ? null : { testo: 'Annulla', fn: () => ripristinaTurni(prima) });
}
function ripristinaTurni(json){
  try{ AppState.turni = JSON.parse(json) || {}; }catch(e){ return; }
  salvaTurniStorage();
  renderCalendario();
  if(giornoSelezionato) selezionaGiorno(giornoSelezionato);
  mostraToast('Modifica annullata', 'info');
}

// ── v3.8.12: "Riempi più giorni" (pennello): scegli un turno e tocca i giorni ──
let modoPennello = null, pennelloInizio = null, pennelloConta = 0;
function avviaPennello(){
  chiudiFabGiorno();
  if(vistaCalendario() !== 'mese') impostaVistaCalendario('mese');
  pennelloInizio = JSON.stringify(AppState.turni); pennelloConta = 0;
  const modelli = (AppState.modelliTurno || []);
  // v3.8.16: tutti i turni in vista su più righe (niente fila da scorrere); "Cancella" sempre per primo
  const chip = `<button type="button" class="pennello-chip pennello-gomma" data-pennello="__gomma"><i></i>Cancella</button>`
    + modelli.map(m => `<button type="button" class="pennello-chip" data-pennello="${escapeHtml(m.id)}" style="--c:${escapeHtml(coloreModelloV2(m))}"><i></i>${escapeHtml(m.nome)}</button>`).join('');
  el('chipPennello').innerHTML = chip;
  modoPennello = (modelli.find(m => !m.riposo) || modelli[0] || {}).id || '__gomma';
  aggiornaChipPennello();
  el('barraPennello').hidden = false;
  document.body.classList.add('modo-pennello');
}
function aggiornaChipPennello(){
  document.querySelectorAll('[data-pennello]').forEach(b => b.classList.toggle('attivo', b.dataset.pennello === modoPennello));
  const att = document.querySelector('.pennello-chip.attivo'); if(att && att.scrollIntoView) att.scrollIntoView({ block: 'nearest', inline: 'center' });
  el('contaPennello').textContent = pennelloConta ? `${pennelloConta} ${pennelloConta === 1 ? 'giorno cambiato' : 'giorni cambiati'}` : 'Tocca i giorni da riempire';
}
function dipingiGiorno(iso){
  if(modoPennello === '__gomma') delete AppState.turni[iso];
  else {
    const m = (AppState.modelliTurno || []).find(x => x.id === modoPennello);
    if(!m) return;
    AppState.turni[iso] = m.riposo ? { data: iso, riposo: true } : { data: iso, oraInizio: m.oraInizio, oraFine: m.oraFine, modelloId: m.id };
  }
  salvaTurniStorage();
  pennelloConta++;
  renderCalendario();
  aggiornaChipPennello();
}
function chiudiPennello(){
  const prima = pennelloInizio, n = pennelloConta;
  modoPennello = null; pennelloInizio = null;
  el('barraPennello').hidden = true;
  document.body.classList.remove('modo-pennello');
  if(n) mostraToast(`${n} ${n === 1 ? 'giorno cambiato' : 'giorni cambiati'}`, 'successo', 5000, { testo: 'Annulla', fn: () => ripristinaTurni(prima) });
}

// ── v3.8.12: pulsante "Oggi" e scorrimento col dito (mese, settimana, giorno) ──
function vaiAOggi(){
  const oggiIso = dataISO(new Date()), d = new Date();
  if(typeof riportaAgendaAOggi === 'function' && vistaCalendario() === 'agenda') riportaAgendaAOggi();
  meseCorrente = d.getMonth(); annoCorrente = d.getFullYear();
  giornoSelezionato = oggiIso;
  renderCalendario();
  selezionaGiorno(oggiIso);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function inizializzaGestiCalendario(){
  on('btnVaiOggi', 'click', vaiAOggi);
  // v3.8.16: il ＋ si nasconde mentre scorri in giù e torna quando risali (come Google Calendar),
  // così non copre le ore e le scritte in fondo a destra.
  let yPrima = window.scrollY;
  window.addEventListener('scroll', () => {
    const fab = el('btnFabGiorno'); if(!fab) return;
    const y = window.scrollY, dy = y - yPrima;
    if(Math.abs(dy) < 6) return;
    const menuAperto = el('menuFabGiorno') && !el('menuFabGiorno').hidden;
    fab.classList.toggle('fab-nascosto', dy > 0 && y > 60 && !menuAperto);
    yPrima = y;
  }, { passive: true });
  const n = el('numeroOggiCalendario'); if(n) n.textContent = String(new Date().getDate());
  // Il pennello si apre dalla scheda Turni e lavora sul calendario.
  on('btnRiempiGiorniTurni', 'click', () => { mostraScheda('calendario'); avviaPennello(); window.scrollTo(0, 0); });
  on('btnFinePennello', 'click', chiudiPennello);
  on('chipPennello', 'click', e => { const b = e.target.closest('[data-pennello]'); if(b){ modoPennello = b.dataset.pennello; aggiornaChipPennello(); } });
  const zona = document.querySelector('.scheda-calendario-v2');
  if(!zona) return;
  let x0 = null, y0 = null, scroll0 = 0;
  // v3.8.16: niente cambio di mese quando il dito parte dalla barra del pennello, dal menu ＋ o da una fila che scorre
  zona.addEventListener('touchstart', e => {
    if(e.touches.length !== 1 || (e.target.closest && e.target.closest('#barraPennello, .fab-menu, .voce-scheda, .chip-pennello, .dpg-note'))){ x0 = null; return; }
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; scroll0 = window.scrollY;
  }, { passive: true });
  // Se il gesto è (anche un po') in verticale, o se intanto la pagina è scorsa, era uno scorrimento: il mese resta.
  zona.addEventListener('touchcancel', () => { x0 = null; }, { passive: true });
  zona.addEventListener('touchend', e => {
    if(x0 === null || vistaCalendario() === 'agenda') return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if(Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.5 || Math.abs(window.scrollY - scroll0) > 12) return;
    const griglia = document.querySelector('.scheda-calendario-v2');
    griglia.classList.remove('scorri-sx', 'scorri-dx'); void griglia.offsetWidth;
    griglia.classList.add(dx < 0 ? 'scorri-sx' : 'scorri-dx');
    el(dx < 0 ? 'btnMeseSucc' : 'btnMesePrec').click();
  }, { passive: true });
}

// ── v3.8.12: guida alle novità, una volta sola, per chi usava già l'app ──
const CHIAVE_NOVITA = 'simCedolino_novitaViste_v1';
// v3.8.34: il fumetto si cambia solo per le novità grandi; per le correzioni piccole resta quello di prima.
const VERSIONE_NOVITA = '3.8.33';
const PASSI_NOVITA = [
  { id: 'btnVistaCalendario', titolo: 'Classico rinnovato', testo: 'Chi usa lo stile Classico ha una griglia ordinata: il numero in alto (rosso nei festivi) e il turno sotto. In Turni → Stile calendario scegli se vedere Matt, M o la tua sigla.' }
];
let passoNovita = -1;
function avviaNovitaSeServe(){
  if(passoNovita >= 0) return; // già aperta
  let vista = null; try{ vista = TurniPSStorage.getItem(CHIAVE_NOVITA); }catch(e){}
  if(vista === VERSIONE_NOVITA) return;
  if(!Object.keys(AppState.turni || {}).length) return; // installazione nuova: c'è il primo avvio guidato
  if(!el('overlayBenvenuto').hidden) return;
  if(!giornoSelezionato) selezionaGiorno(dataISO(new Date()));
  passoNovita = 0; mostraPassoNovita();
}
function mostraPassoNovita(){
  const p = PASSI_NOVITA[passoNovita], bersaglio = p && el(p.id);
  if(!p){ chiudiNovita(); return; }
  if(!bersaglio || !bersaglio.getClientRects().length){ passoNovita++; mostraPassoNovita(); return; }
  bersaglio.scrollIntoView({ block: 'center' });
  setTimeout(() => {
    const r = bersaglio.getBoundingClientRect(), m = 6;
    const box = el('guidaNovita');
    box.hidden = false;
    const buco = el('guidaNovitaBuco');
    Object.assign(buco.style, { left: `${r.left - m}px`, top: `${r.top - m}px`, width: `${r.width + 2 * m}px`, height: `${r.height + 2 * m}px` });
    el('guidaNovitaTitolo').textContent = p.titolo;
    el('guidaNovitaTesto').textContent = p.testo;
    el('guidaNovitaPasso').textContent = `${passoNovita + 1} di ${PASSI_NOVITA.length}`;
    el('btnNovitaAvanti').textContent = passoNovita === PASSI_NOVITA.length - 1 ? 'Ho capito' : 'Avanti';
    const fumetto = el('guidaNovitaFumetto');
    const sotto = r.top < window.innerHeight / 2;
    fumetto.classList.toggle('sotto', sotto);
    fumetto.style.top = sotto ? `${r.bottom + 16}px` : '';
    fumetto.style.bottom = sotto ? '' : `${window.innerHeight - r.top + 16}px`;
    const freccia = Math.min(window.innerWidth - 40, Math.max(28, r.left + r.width / 2 - 16));
    fumetto.style.setProperty('--freccia', `${freccia}px`);
  }, 80);
}
function chiudiNovita(){
  passoNovita = -1;
  el('guidaNovita').hidden = true;
  try{ TurniPSStorage.setItem(CHIAVE_NOVITA, VERSIONE_NOVITA); }catch(e){}
}
function inizializzaNovita(){
  on('btnNovitaAvanti', 'click', () => { passoNovita++; mostraPassoNovita(); });
  on('btnNovitaSalta', 'click', chiudiNovita);
  setTimeout(avviaNovitaSeServe, 700);
}
