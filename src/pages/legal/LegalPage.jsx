// Pages légales (W-064 A5) : « Mentions légales », « Confidentialité » et « Licences », en français et en anglais.
// Brouillons tant que le PO n'a pas fourni son identité (identity.js) : chaque élément manquant est signalé
// « À compléter » et un bandeau « Brouillon » s'affiche. Routes : #/legal/notice, #/legal/privacy, #/legal/licences.
// Module chargé à la demande (textes, registre des sons et LICENCES.md hors du chargement initial du jeu).
import { useEffect, useState } from "react";
import { useI18n } from "../../i18n/index.jsx";
import { BRAND } from "../../../shared/brand.js";
import { RETENTION, retentionFrom } from "../../../shared/retention.js";
import { LEGAL_TEXTS } from "./texts.js";
import { LEGAL_IDENTITY, fieldValue, isDraft } from "./identity.js";
import { inline, Table, Markdown } from "./markdown.jsx";
import { audioWorks, markdownSection, firstTable, SOFTWARE, MIT_TEXT } from "./licences.js";
import credits from "../../audio/assets/CREDITS.json";
import licencesMd from "../../../LICENCES.md?raw";
import "./legal.css";

export const LEGAL_DOCS = Object.freeze(["notice", "privacy", "licences"]);
const TITLE_KEYS = { notice: "legal.notice", privacy: "legal.privacy", licences: "legal.licences" };

/** Polices chargées depuis Google Fonts par la page en cours ? (la page « Confidentialité » le dit alors) */
export function usesThirdPartyFonts(doc = typeof document !== "undefined" ? document : null) {
  try { return !!doc?.querySelector?.('link[href*="fonts.googleapis.com"], link[href*="fonts.gstatic.com"]'); } catch { return false; }
}

// Variantes de texte choisies selon la situation réelle (texts.js : { choose, variants })
const CHOOSERS = {
  fonts: ctx => (ctx.googleFonts ? "google" : "local"),
  migration: ctx => (ctx.retention.migrationBackupDays > 0 ? "kept" : "manual"),
};

// {param} seulement (jamais {{champ}}, résolu au rendu par `field`)
const fill = (s, params) => String(s).replace(/(?<!\{)\{(\w+)\}(?!\})/g, (m, k) => (Object.hasOwn(params, k) ? String(params[k]) : m));
const fieldsOf = s => [...String(s).matchAll(/\{\{([\w.]+)\}\}/g)].map(m => m[1]);

function useLegalContext(lang, identity, retentionProp) {
  const [server, setServer] = useState(null);
  useEffect(() => {
    if (retentionProp) return undefined;
    let live = true;
    // durées réellement appliquées par le serveur (BACKUP_KEEP, MIGRATION_BACKUP_DAYS) ; hors ligne : valeurs par défaut
    fetch("/api/legal").then(r => (r.ok ? r.json() : null)).then(d => { if (live && d?.retention) setServer(d.retention); }).catch(() => {});
    return () => { live = false; };
  }, [retentionProp]);
  const retention = retentionFrom(retentionProp || server || RETENTION);
  const num = n => Number(n).toLocaleString(lang === "en" ? "en-GB" : "fr-FR"); // « 2 000 » / « 2,000 »
  const params = { brand: BRAND.name, legacy: BRAND.legacy, maxBackupDays: num(Math.max(retention.backupDays, retention.migrationBackupDays)) };
  for (const [k, v] of Object.entries(retention)) params[k] = num(v);
  const T = LEGAL_TEXTS[lang] || LEGAL_TEXTS.fr;
  const valueOf = name => { const v = fieldValue(identity, name); return v && typeof v === "object" ? (v[lang] ?? v.fr ?? null) : v; };
  // nœud d'un champ {{…}} : valeur fournie (liens rendus cliquables) ou marque « À compléter » bien visible
  const field = name => {
    const v = valueOf(name);
    if (v == null || v === "" || v === false) return <mark className="legal-todo" data-field={name}>[{fill(T.ui.todo, { field: T.ui.fields[name] || name })}]</mark>;
    if (v === true) return null;
    const s = String(v);
    return /^https?:\/\/\S+$/.test(s) ? <a href={s} target="_blank" rel="noopener noreferrer">{s}</a> : s;
  };
  // une ligne qui cite un champ volontairement non publié (false) disparaît
  const hidden = s => fieldsOf(s).some(n => valueOf(n) === false);
  return { T, params, field, hidden, valueOf, retention, googleFonts: usesThirdPartyFonts() };
}

function Block({ block, ctx }) {
  const { params, field, hidden, valueOf } = ctx;
  const text = s => inline(fill(s, params), field);
  if (typeof block === "string") return hidden(block) ? null : <p>{text(block)}</p>;
  if (block.list) {
    const items = block.list.filter(s => !hidden(s));
    return items.length ? <ul>{items.map((s, i) => <li key={i}>{text(s)}</li>)}</ul> : null;
  }
  if (block.table) {
    const rows = block.table.rows.filter(r => !r.some(hidden)).map(r => r.map(c => fill(c, params)));
    return <Table head={block.table.head.map(h => fill(h, params))} rows={rows} field={field} />;
  }
  if (block.when) {
    const v = valueOf(block.when);
    if (v === false) return null;
    if (v == null || v === "") return <p>{field(block.when)}</p>;
    return hidden(block.text) ? null : <p>{text(block.text)}</p>;
  }
  if (block.choose) {
    const pick = CHOOSERS[block.choose]?.(ctx);
    const s = block.variants?.[pick];
    return s ? <p data-variant={`${block.choose}:${pick}`}>{text(s)}</p> : null;
  }
  return null;
}

function Toc({ sections, doc, label }) {
  const go = id => { try { document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); } catch { /* sans DOM */ } };
  return (
    <nav className="legal-toc" aria-label={label}>
      <div className="kicker">{label}</div>
      <ul>{sections.map(s => <li key={s.id}><button type="button" className="legal-toclink" onClick={() => go(`legal-${doc}-${s.id}`)}>{s.title}</button></li>)}</ul>
    </nav>
  );
}

function TextDoc({ doc, ctx }) {
  const D = ctx.T[doc];
  return (
    <>
      <Toc sections={D.sections} doc={doc} label={ctx.T.ui.toc} />
      {D.sections.map(s => (
        <section key={s.id} id={`legal-${doc}-${s.id}`} className="legal-section">
          <h2>{s.title}</h2>
          {s.blocks.map((b, i) => <Block key={i} block={b} ctx={ctx} />)}
        </section>
      ))}
    </>
  );
}

function LicencesDoc({ ctx, lang }) {
  const L = ctx.T.licences;
  const works = audioWorks(credits);
  const fonts = firstTable(markdownSection(licencesMd, "Polices"));
  return (
    <>
      <section id="legal-licences-audio" className="legal-section">
        <h2>{L.audio.title}</h2>
        <p>{inline(L.audio.intro)}</p>
        <p className="small">{inline(L.audio.licence)}</p>
        <Table head={L.audio.head} rows={works.map(w => [w.source ? `[${w.title.replace(/[[\]]/g, "")}](${w.source})` : w.title, w.author, w.files.map(f => `\`${f}\``).join(", ")])} className="legal-audio" />
      </section>
      <section id="legal-licences-fonts" className="legal-section">
        <h2>{L.fonts.title}</h2>
        <p>{inline(L.fonts.intro)}</p>
        {fonts?.rows?.length ? <Table head={fonts.head} rows={fonts.rows} className="legal-fonts" /> : <p className="muted">{L.fonts.missing}</p>}
      </section>
      <section id="legal-licences-software" className="legal-section">
        <h2>{L.software.title}</h2>
        <p>{inline(L.software.intro)}</p>
        <Table head={L.software.head} rows={SOFTWARE.map(s => [`[${s.name}](${s.url})`, s.role[lang] || s.role.fr, s.holders.map(h => `Copyright (c) ${h}`).join(" · ")])} className="legal-software" />
        <details className="legal-mit">
          <summary>{L.software.mit}</summary>
          <pre lang="en">{mitNotice()}</pre>
        </details>
      </section>
      <section id="legal-licences-register" className="legal-section">
        <h2>{L.register.title}</h2>
        <p>{inline(L.register.intro)}</p>
        <details className="legal-register" lang="fr">
          <summary>{L.register.show}</summary>
          <Markdown source={licencesMd} />
        </details>
      </section>
    </>
  );
}

// Texte MIT avec les mentions de droit d'auteur (un titulaire, puis ses bibliothèques).
function mitNotice() {
  const byHolder = new Map();
  for (const s of SOFTWARE) for (const h of s.holders) byHolder.set(h, [...(byHolder.get(h) || []), s.name]);
  return "MIT License\n\n" + [...byHolder].map(([h, names]) => `Copyright (c) ${h} (${names.join(", ")})`).join("\n") + "\n\n" + MIT_TEXT;
}

// « AAAA-MM-JJ » lu comme une date locale (jamais décalée d'un jour par le fuseau horaire)
const localDate = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || "")); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s); };

export default function LegalPage({ doc, identity = LEGAL_IDENTITY, retention = null }) {
  const { t, lang, fmtDate } = useI18n();
  const id = LEGAL_DOCS.includes(doc) ? doc : "notice";
  const ctx = useLegalContext(lang, identity, retention);
  const D = ctx.T[id];
  const draft = id !== "licences" && isDraft(identity);
  return (
    <div className="page mid legal-page">
      <nav className="legal-tabs" aria-label={t("legal.nav")}>
        {LEGAL_DOCS.map(d => <a key={d} href={`#/legal/${d}`} aria-current={d === id ? "page" : undefined}>{t(TITLE_KEYS[d])}</a>)}
      </nav>
      <article className="legal-doc" lang={lang}>
        <h1 className="h1">{D.title}</h1>
        <p className="lead">{inline(fill(D.lead, ctx.params), ctx.field)}</p>
        {id !== "licences" && <p className="small muted legal-updated">{fill(ctx.T.ui.updated, { date: fmtDate(localDate(identity.updated || LEGAL_IDENTITY.updated)) })}</p>}
        {draft && <div className="legal-draft" role="note">{ctx.T.ui.draft}</div>}
        {id === "licences" ? <LicencesDoc ctx={ctx} lang={lang} /> : <TextDoc doc={id} ctx={ctx} />}
      </article>
    </div>
  );
}

