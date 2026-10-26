// Rendu minimal et sûr du texte des pages légales (W-064 A5) : éléments React uniquement (aucun HTML injecté),
// liens limités à https://, http:// et aux routes internes « #/… ». Sert aux textes de texts.js (avec les champs
// {{…}} de l'identité du site) et au registre LICENCES.md affiché dans la page « Licences ».
import { Fragment } from "react";

const SAFE_HREF = /^(https?:\/\/[^\s<>"']+|#\/[\w\-/]*)$/i;
// **gras** | `code` | *italique* | [texte](lien) | {{champ}} | adresse https:// nue
const INLINE = /\*\*([^*]+?)\*\*|`([^`]+)`|\*([^*\s][^*]*?)\*|\[([^\]]+)\]\(([^)\s]+)\)|\{\{([\w.]+)\}\}|(https?:\/\/[^\s<>()|]*[^\s<>()|.,;:!?])/g;

function Link({ href, children }) {
  if (!SAFE_HREF.test(href)) return <>{children}</>;
  return href.startsWith("#") ? <a href={href}>{children}</a> : <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}

/**
 * Texte en ligne → nœuds React. `field(name)` renvoie le nœud d'un champ {{name}} (valeur fournie ou marque
 * « À compléter ») ; sans `field`, le motif est laissé tel quel.
 */
export function inline(text, field) {
  const s = String(text ?? "");
  const out = [];
  let last = 0, k = 0;
  for (const m of s.matchAll(INLINE)) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const key = k++;
    if (m[1] != null) out.push(<strong key={key}>{inline(m[1], field)}</strong>);
    else if (m[2] != null) out.push(<code key={key}>{m[2]}</code>);
    else if (m[3] != null) out.push(<em key={key}>{inline(m[3], field)}</em>);
    else if (m[4] != null) out.push(<Link key={key} href={m[5]}>{inline(m[4], field)}</Link>);
    else if (m[6] != null) out.push(field ? <Fragment key={key}>{field(m[6])}</Fragment> : m[0]);
    else out.push(<Link key={key} href={m[7]}>{m[7]}</Link>);
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

/** Tableau dans un cadre qui défile seul sur petit écran (jamais la page entière). */
export function Table({ head, rows, field, className = "" }) {
  return (
    <div className="legal-tablewrap">
      <table className={`table legal-table${head?.length >= 4 ? " legal-wide" : ""} ${className}`.trim()}>
        {head?.length > 0 && <thead><tr>{head.map((h, i) => <th key={i} scope="col">{inline(h, field)}</th>)}</tr></thead>}
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{inline(c, field)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** Découpe un document Markdown simple en blocs : titres, paragraphes, listes, tableaux, citations. */
export function parseMarkdown(md) {
  const lines = String(md ?? "").split(/\r?\n/);
  const blocks = [];
  let para = null, list = null, quote = null;
  const flush = () => { para = null; list = null; quote = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flush(); continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { flush(); blocks.push({ type: "heading", level: h[1].length, text: h[2].trim() }); continue; }
    if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || "")) {
      flush();
      const cells = l => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());
      const head = cells(line), rows = [];
      i += 2;
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(cells(lines[i]));
      i--;
      blocks.push({ type: "table", head, rows });
      continue;
    }
    const li = /^\s*[-*]\s+(.*)$/.exec(line); // « *italique* » (sans espace après l'astérisque) reste un paragraphe
    if (li) {
      if (!list) { para = null; quote = null; list = { type: "list", items: [] }; blocks.push(list); }
      list.items.push(li[1]);
      continue;
    }
    const q = /^\s*>\s?(.*)$/.exec(line);
    if (q) {
      if (!quote) { para = null; list = null; quote = { type: "quote", text: "" }; blocks.push(quote); }
      quote.text += (quote.text ? " " : "") + q[1].trim();
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) { list.items[list.items.length - 1] += " " + line.trim(); continue; }
    if (quote) { quote.text += " " + line.trim(); continue; }
    if (!para) { list = null; para = { type: "para", text: "" }; blocks.push(para); }
    para.text += (para.text ? " " : "") + line.trim();
  }
  return blocks;
}

/** Document Markdown rendu en éléments React ; les titres commencent au niveau `baseLevel` (h3 par défaut). */
export function Markdown({ source, baseLevel = 3 }) {
  return (
    <div className="legal-md">
      {parseMarkdown(source).map((b, i) => {
        if (b.type === "heading") { const H = `h${Math.min(6, baseLevel + b.level - 1)}`; return <H key={i}>{inline(b.text)}</H>; }
        if (b.type === "table") return <Table key={i} head={b.head} rows={b.rows} />;
        if (b.type === "list") return <ul key={i}>{b.items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ul>;
        if (b.type === "quote") return <blockquote key={i}>{inline(b.text)}</blockquote>;
        return <p key={i}>{inline(b.text)}</p>;
      })}
    </div>
  );
}
