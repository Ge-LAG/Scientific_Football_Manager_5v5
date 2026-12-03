// Créateur de scientifique personnalisé : identité, apparence 3D, caractéristiques équilibrées et 2 power-ups au choix.
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { useSession } from "../store/session.jsx";
import { useGame } from "../game/GameProvider.jsx";
import { Card, Kicker, Avatar, Seg, useToast } from "../ui/components.jsx";
import { ArchetypeBadge, RoleFit } from "../ui/profile.jsx";
import { ALL_POWER_UPS, attrName, puText, typeName } from "../../shared/data/content.js";
import { APPEARANCE_OPTIONS, APPEARANCE_LABELS, sanitizeAppearance } from "../../shared/data/appearance.js";
import { STAT_KEYS, STAT_BUDGET, STAT_MIN, STAT_MAX, fitToBudget, statsTotal } from "../../shared/data/stats.js";
import { composeBio } from "../../shared/data/profileText.js";
import {
  CUSTOM_DOMAINS, CUSTOM_POSTES, MAX_CUSTOM_CHARS,
  createBlankCustomChar, sanitizeCustomChar, buildCustomPlayer, makeCustomId,
} from "../../shared/data/customChars.js";
import { reloadOnChunkError } from "../net/reload.js";

const LOOK_GROUPS = {
  body: ["build", "skin"],
  face: ["faceShape", "eyeShape", "eyes", "eyeColor", "brows", "nose"],
  hair: ["hairStyle", "hairColor", "facialHair", "facialHairColor"],
  style: ["outfit", "outfitColor", "shoeColor"],
  gear: ["glasses", "headwear", "accessory"],
};
const PALETTE = { hairColor: "hair", facialHairColor: "hair", eyeColor: "eye", outfitColor: "outfit", shoeColor: "shoe" };
const ACTIONS = ["idle", "run", "sprint", "elastico", "rainbow", "roulette", "fakeshot", "celebrate"];
const TEAM_COLORS = ["#00F0FF", "#FF00E5", "#B8FF00", "#FFD700"];
const STAT_PRESETS = {
  att: [88, 42, 86, 72, 68, 86, 68, 72, 30],
  mid: [68, 66, 80, 78, 64, 74, 86, 76, 20],
  def: [45, 88, 58, 78, 86, 70, 68, 79, 40],
  gk:  [35, 58, 48, 68, 76, 62, 68, 84, 95],
  bal: [68, 68, 68, 68, 68, 68, 68, 68, 68],
};
const pick = a => a[Math.floor(Math.random() * a.length)];

export default function CharacterCreator({ id, navigate }) {
  const { t, lang } = useI18n();
  const { customChars, saveCustomChar, deleteCustomChar, settings } = useSession();
  const game = useGame();
  const toast = useToast();

  const existing = useMemo(() => (customChars || []).find(c => c.id === id) || null, [customChars, id]);
  const [draft, setDraft] = useState(() => existing ? structuredClone(existing) : createBlankCustomChar((customChars?.length || 0) + 1));
  const [section, setSection] = useState("identity");
  const [lookTab, setLookTab] = useState("hair");
  const [action, setAction] = useState("idle");
  const [frame, setFrame] = useState("body");
  const [team, setTeam] = useState(TEAM_COLORS[0]);
  const [puSearch, setPuSearch] = useState("");
  const [dirty, setDirty] = useState(false);

  const stageRef = useRef(null);
  const prevRef = useRef(null);

  useEffect(() => {
    if (existing) { setDraft(structuredClone(existing)); setDirty(false); }
  }, [existing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const previewPlayer = useMemo(() => buildCustomPlayer({ ...draft, nom: draft.nom?.trim().length >= 2 ? draft.nom : "Dr. Nova" }, lang), [draft, lang]);
  const L = (group, v) => APPEARANCE_LABELS[group]?.[v]?.[lang] || v;

  useEffect(() => {
    let dead = false;
    import("../three/avatarPreview.js").catch(reloadOnChunkError).then(m => {
      if (dead || !stageRef.current || !m) return;
      prevRef.current = m.createAvatarPreview(stageRef.current, {
        player: previewPlayer,
        appearance: draft.look,
        teamColor: team,
        quality: settings.quality === "low" ? "medium" : "high",
        action,
      });
    });
    return () => { dead = true; prevRef.current?.dispose(); prevRef.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { prevRef.current?.setPlayer?.(previewPlayer, draft.look); }, [previewPlayer?.nom, previewPlayer?.numero, previewPlayer?.taille, previewPlayer?.color]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { prevRef.current?.setAppearance?.(draft.look); }, [JSON.stringify(draft.look)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { prevRef.current?.setAction?.(action); }, [action]);
  useEffect(() => { prevRef.current?.setZoom?.(frame === "face" ? 1 : 0); }, [frame]);
  useEffect(() => { prevRef.current?.setTeamColor?.(team); }, [team]);

  const patch = p => { setDraft(d => ({ ...d, ...p })); setDirty(true); };
  const patchLook = (k, v) => {
    setDraft(d => ({ ...d, look: sanitizeAppearance({ ...d.look, [k]: v }, "roland") }));
    setDirty(true);
  };
  const randomizeLook = () => {
    const O = APPEARANCE_OPTIONS, P = O.palettes;
    patch({
      look: sanitizeAppearance({
        build: pick(O.build), skin: Math.round(Math.random() * 20) / 20,
        faceShape: pick(O.faceShape || [draft.look.faceShape]), eyeShape: pick(O.eyeShape || [draft.look.eyeShape]),
        brows: pick(O.brows || [draft.look.brows]), nose: pick(O.nose || [draft.look.nose]),
        hairStyle: pick(O.hairStyle), hairColor: pick(P.hair), facialHair: pick(O.facialHair), facialHairColor: pick(P.hair),
        eyes: pick(O.eyes), eyeColor: pick(P.eye),
        glasses: Math.random() < 0.5 ? "none" : pick(O.glasses), headwear: Math.random() < 0.45 ? "none" : pick(O.headwear),
        outfit: pick(O.outfit), outfitColor: pick(P.outfit),
        accessory: Math.random() < 0.4 ? "none" : pick(O.accessory), shoeColor: pick(P.shoe),
      }, "roland"),
    });
  };

  // Répartition des stats à budget constant (612 pts)
  const setStat = (key, rawVal) => {
    const val = Math.max(STAT_MIN, Math.min(STAT_MAX, Math.round(rawVal)));
    const cur = { ...draft.stats };
    const others = STAT_KEYS.filter(k => k !== key);
    const otherVals = others.map(k => cur[k]);
    const fitted = fitToBudget(otherVals, STAT_BUDGET - val);
    const next = { [key]: val };
    others.forEach((k, i) => { next[k] = fitted[i]; });
    patch({ stats: next });
  };
  const applyPreset = presetKey => {
    const fitted = fitToBudget(STAT_PRESETS[presetKey], STAT_BUDGET);
    patch({ stats: Object.fromEntries(STAT_KEYS.map((k, i) => [k, fitted[i]])) });
  };

  const togglePowerUp = puId => {
    const cur = draft.powerUps || [];
    if (cur.includes(puId)) {
      if (cur.length <= 1) return;
      patch({ powerUps: cur.filter(x => x !== puId) });
    } else {
      const next = cur.length >= 2 ? [cur[1], puId] : [...cur, puId];
      patch({ powerUps: next });
    }
  };

  const isSaved = (customChars || []).some(c => c.id === draft.id);
  const canCreateMore = (customChars?.length || 0) < MAX_CUSTOM_CHARS;

  const handleSave = () => {
    const clean = sanitizeCustomChar(draft);
    if (!clean) { toast(t("creator.invalidName"), "var(--coral)"); return; }
    if (!isSaved && !canCreateMore) { toast(t("creator.maxReached", { max: MAX_CUSTOM_CHARS }), "var(--coral)"); return; }
    saveCustomChar(clean);
    setDraft(clean);
    setDirty(false);
    toast(t("creator.saved", { name: clean.nom }), "var(--lime)");
    navigate(`/create/${clean.id}`);
  };

  const handleNew = () => {
    if (!canCreateMore) { toast(t("creator.maxReached", { max: MAX_CUSTOM_CHARS }), "var(--coral)"); return; }
    const fresh = createBlankCustomChar((customChars?.length || 0) + 1);
    setDraft(fresh);
    setDirty(true);
    navigate("/create");
  };

  const handleDuplicate = () => {
    if (!canCreateMore) { toast(t("creator.maxReached", { max: MAX_CUSTOM_CHARS }), "var(--coral)"); return; }
    const copy = { ...structuredClone(draft), id: makeCustomId(), nom: (draft.nom.slice(0, 16) + " II").trim() };
    setDraft(copy);
    setDirty(true);
    navigate("/create");
  };

  const handleDelete = () => {
    if (!isSaved) return;
    deleteCustomChar(draft.id);
    toast(t("creator.deleted", { name: draft.nom }));
    const rest = (customChars || []).filter(c => c.id !== draft.id);
    if (rest.length) { setDraft(structuredClone(rest[0])); navigate(`/create/${rest[0].id}`); }
    else { setDraft(createBlankCustomChar(1)); navigate("/create"); }
    setDirty(false);
  };

  const handleTestArena = () => {
    const clean = sanitizeCustomChar(draft);
    if (!clean) { toast(t("creator.invalidName"), "var(--coral)"); return; }
    if (dirty || !isSaved) {
      if (!isSaved && !canCreateMore) { toast(t("creator.maxReached", { max: MAX_CUSTOM_CHARS }), "var(--coral)"); return; }
      saveCustomChar(clean);
      setDirty(false);
    }
    game.create("local", "arena", { botLevel: "training", training: true, halfSeconds: 180 });
    setTimeout(() => game.send({ t: "a.char", charId: clean.id, customChar: clean }), 250);
  };

  const filteredPUs = useMemo(() => {
    const q = puSearch.trim().toLowerCase();
    return ALL_POWER_UPS.filter(u => {
      if (!q) return true;
      const tx = puText(u, lang);
      return tx.nom.toLowerCase().includes(q) || (tx.arena || "").toLowerCase().includes(q) || typeName(u.type, lang).toLowerCase().includes(q);
    });
  }, [puSearch, lang]);

  const lookField = f => {
    if (f === "skin") return (
      <div key={f} className="look-field">
        <label className="label" htmlFor="c-skin">{L("fields", f)}</label>
        <input id="c-skin" className="range skin-range" type="range" min="0" max="1" step="0.05" value={draft.look.skin} onChange={e => patchLook("skin", +e.target.value)} />
      </div>
    );
    if (PALETTE[f]) {
      const pal = APPEARANCE_OPTIONS.palettes[PALETTE[f]];
      return (
        <div key={f} className="look-field">
          <div className="label">{L("fields", f)}</div>
          <div className="swatches" role="radiogroup" aria-label={L("fields", f)}>
            {pal.map(c => <button key={c} type="button" role="radio" aria-checked={draft.look[f] === c} className={"swatch" + (draft.look[f] === c ? " on" : "")} style={{ background: c }} title={c} onClick={() => patchLook(f, c)} />)}
            <label className="swatch custom" title={t("look.customColor")} style={{ background: pal.includes(draft.look[f]) ? undefined : draft.look[f] }}>
              <input type="color" value={draft.look[f]} onChange={e => patchLook(f, e.target.value)} aria-label={t("look.customColor")} />🎨
            </label>
          </div>
        </div>
      );
    }
    const opts = APPEARANCE_OPTIONS[f];
    if (!Array.isArray(opts)) return null;
    return (
      <div key={f} className="look-field">
        <div className="label">{L("fields", f)}</div>
        <div className="opt-grid" role="radiogroup" aria-label={L("fields", f)}>
          {opts.map(o => <button key={o} type="button" role="radio" aria-checked={draft.look[f] === o} className={"opt" + (draft.look[f] === o ? " on" : "")} onClick={() => patchLook(f, o)}>{L(f, o)}</button>)}
        </div>
      </div>
    );
  };

  return (
    <div className="page wide">
      <div className="row between mb16" style={{ alignItems: "flex-end", flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 className="h1" style={{ marginBottom: 4 }}>✨ {t("creator.title")}</h1>
          <p className="muted small" style={{ margin: 0 }}>{t("creator.lead", { max: MAX_CUSTOM_CHARS })}</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn ghost small" onClick={handleNew} disabled={!canCreateMore}>+ {t("creator.new")}</button>
          <button type="button" className="btn primary small" onClick={handleSave}>💾 {t("common.save")}{dirty ? " *" : ""}</button>
          <button type="button" className="btn lime small" onClick={handleTestArena}>⚡ {t("creator.testArena")}</button>
        </div>
      </div>

      {/* Barre des scientifiques personnalisés enregistrés */}
      <div className="look-chars mb16" role="tablist" aria-label={t("creator.myChars")}>
        {(customChars || []).map(c => {
          const pl = buildCustomPlayer(c, lang);
          const cur = c.id === draft.id;
          return (
            <button key={c.id} role="tab" aria-selected={cur} className={"look-char" + (cur ? " on" : "")} style={{ "--pc": c.color }} onClick={() => { setDraft(structuredClone(c)); setDirty(false); navigate(`/create/${c.id}`); }}>
              <Avatar player={pl} size={36} showNum={false} /><span className="tiny">{c.nom}</span>
            </button>
          );
        })}
        {!isSaved && (
          <button role="tab" aria-selected className="look-char on" style={{ "--pc": draft.color }}>
            <Avatar player={previewPlayer} size={36} showNum={false} /><span className="tiny">{draft.nom || t("creator.new")} *</span>
          </button>
        )}
      </div>

      <div className="look-grid">
        {/* Colonne gauche : aperçu 3D en direct */}
        <Card elevated className="look-stage">
          <div className="row between">
            <Kicker color={draft.color}>{draft.nom || "Dr. Nova"} · {draft.poste}</Kicker>
            <span className="tiny muted">#{draft.numero} · {Number(draft.taille).toFixed(2)} m</span>
          </div>
          <div ref={stageRef} className="look-canvas" aria-label={t("look.preview", { name: draft.nom || "Custom" })} role="img" />
          <div className="row mt8" style={{ gap: 4, flexWrap: "wrap" }}>
            {ACTIONS.map(a => (
              <button key={a} type="button" className={"btn small " + (action === a ? "primary" : "ghost")} onClick={() => setAction(a)}>
                {t("creator.anim." + a)}
              </button>
            ))}
          </div>
          <div className="row between mt8">
            <Seg value={frame} onChange={setFrame} options={[{ value: "body", label: t("look.frame.body") }, { value: "face", label: t("look.frame.face") }]} />
            <div className="row" style={{ gap: 4 }}>
              <span className="tiny muted">{t("look.team")}</span>
              {TEAM_COLORS.map(c => <button key={c} type="button" className={"swatch small" + (team === c ? " on" : "")} style={{ background: c }} onClick={() => setTeam(c)} />)}
            </div>
          </div>
          <div className="row between mt16" style={{ gap: 8 }}>
            <button type="button" className="btn ghost small" onClick={handleDuplicate} disabled={!canCreateMore}>📋 {t("creator.duplicate")}</button>
            {isSaved && <button type="button" className="btn danger small" onClick={handleDelete}>🗑️ {t("creator.delete")}</button>}
          </div>
        </Card>

        {/* Colonne droite : onglets de création */}
        <div className="col" style={{ gap: 16 }}>
          <Seg
            value={section}
            onChange={setSection}
            options={[
              { value: "identity", label: "🧬 " + t("creator.tab.identity") },
              { value: "look", label: "🎨 " + t("creator.tab.look") },
              { value: "stats", label: "📊 " + t("creator.tab.stats") },
              { value: "powerups", label: "⚡ " + t("creator.tab.powerups") },
            ]}
          />

          {section === "identity" && (
            <Card>
              <Kicker color={draft.color}>🧬 {t("creator.tab.identity")}</Kicker>
              <div className="grid g2" style={{ gap: 14 }}>
                <div>
                  <label className="label" htmlFor="c-name">{t("creator.name")}</label>
                  <input id="c-name" className="input" maxLength={20} value={draft.nom} onChange={e => patch({ nom: e.target.value })} placeholder="Dr. Nova" />
                </div>
                <div>
                  <label className="label" htmlFor="c-num">{t("creator.number")} (#1–99)</label>
                  <input id="c-num" className="input" type="number" min={1} max={99} value={draft.numero} onChange={e => patch({ numero: Math.max(1, Math.min(99, +e.target.value || 1)) })} />
                </div>
                <div>
                  <label className="label" htmlFor="c-domain">{t("roster.domain")}</label>
                  <select id="c-domain" className="select" value={draft.domaine} onChange={e => {
                    const d = CUSTOM_DOMAINS.find(x => x.id === e.target.value);
                    patch({ domaine: e.target.value, color: d ? d.color : draft.color });
                  }}>
                    {CUSTOM_DOMAINS.map(d => <option key={d.id} value={d.id}>{lang === "en" ? d.en : d.id}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="c-poste">{t("creator.position")}</label>
                  <select id="c-poste" className="select" value={draft.poste} onChange={e => patch({ poste: e.target.value })}>
                    {CUSTOM_POSTES.map(p => <option key={p.fr} value={p.fr}>{lang === "en" ? p.en : p.fr}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="c-height">{t("creator.height")} — {Number(draft.taille).toFixed(2)} m</label>
                  <input id="c-height" className="range" type="range" min="1.60" max="2.05" step="0.01" value={draft.taille} onChange={e => patch({ taille: +e.target.value })} />
                </div>
                <div>
                  <label className="label" htmlFor="c-color">{t("creator.accentColor")}</label>
                  <div className="row" style={{ gap: 8 }}>
                    <input id="c-color" type="color" value={draft.color} onChange={e => patch({ color: e.target.value.toUpperCase() })} style={{ width: 44, height: 36, border: "none", background: "transparent", cursor: "pointer" }} />
                    <span className="num small" style={{ color: draft.color }}>{draft.color}</span>
                  </div>
                </div>
              </div>
              <div className="mt16">
                <label className="label" htmlFor="c-slogan">{t("creator.slogan")}</label>
                <input id="c-slogan" className="input" maxLength={80} value={draft.slogan} onChange={e => patch({ slogan: e.target.value })} placeholder={t("creator.sloganPlaceholder")} />
              </div>
              <div className="mt16">
                <label className="label" htmlFor="c-bio">{t("creator.bio")}</label>
                <textarea id="c-bio" className="input" rows={3} maxLength={240} value={draft.bio} onChange={e => patch({ bio: e.target.value })} placeholder={composeBio(previewPlayer, draft.stats, lang)} />
                <p className="tiny muted mt8">{t("creator.bioHint")}</p>
              </div>
            </Card>
          )}

          {section === "look" && (
            <Card>
              <div className="row between mb16">
                <Seg value={lookTab} onChange={setLookTab} options={Object.keys(LOOK_GROUPS).map(k => ({ value: k, label: t("look.tab." + k) }))} />
                <button type="button" className="btn ghost small" onClick={randomizeLook}>🎲 {t("look.random")}</button>
              </div>
              <div className="col" style={{ gap: 14 }}>{LOOK_GROUPS[lookTab].map(lookField)}</div>
            </Card>
          )}

          {section === "stats" && (
            <>
              <Card>
                <div className="row between mb16" style={{ flexWrap: "wrap", gap: 8 }}>
                  <Kicker color="var(--lime)">📊 {t("creator.tab.stats")} · {statsTotal(draft.stats)} / {STAT_BUDGET} pts</Kicker>
                  <div className="row" style={{ gap: 4, flexWrap: "wrap" }}>
                    {["att", "mid", "def", "gk", "bal"].map(pr => (
                      <button key={pr} type="button" className="btn ghost small" onClick={() => applyPreset(pr)}>{t("creator.preset." + pr)}</button>
                    ))}
                  </div>
                </div>
                <div className="col" style={{ gap: 10 }}>
                  {STAT_KEYS.map(k => (
                    <div key={k} className="row nowrap" style={{ gap: 12 }}>
                      <span className="small" style={{ width: 110 }}>{attrName(k, lang)}</span>
                      <input className="range grow" type="range" min={STAT_MIN} max={STAT_MAX} step={1} value={draft.stats[k]} onChange={e => setStat(k, +e.target.value)} aria-label={attrName(k, lang)} />
                      <span className="num" style={{ width: 32, textAlign: "right", color: draft.stats[k] >= 80 ? "var(--lime)" : draft.stats[k] >= 65 ? "var(--cyan)" : "var(--muted)" }}>{draft.stats[k]}</span>
                    </div>
                  ))}
                </div>
              </Card>
              <Card>
                <div className="row between mb8"><ArchetypeBadge player={previewPlayer} /><span className="tiny muted">{t("profile.roleFit")}</span></div>
                <RoleFit player={previewPlayer} all />
              </Card>
            </>
          )}

          {section === "powerups" && (
            <Card>
              <div className="row between mb16" style={{ flexWrap: "wrap", gap: 8 }}>
                <Kicker color="var(--gold)">⚡ {t("creator.pickPowerups")} ({draft.powerUps.length}/2)</Kicker>
                <input className="input" style={{ maxWidth: 240 }} value={puSearch} onChange={e => setPuSearch(e.target.value)} placeholder={"🔍 " + t("roster.search")} />
              </div>
              <div className="grid g2" style={{ gap: 10, maxHeight: 460, overflowY: "auto", paddingRight: 4 }}>
                {filteredPUs.map(u => {
                  const sel = draft.powerUps.includes(u.id);
                  const tx = puText(u, lang);
                  return (
                    <button key={u.id} type="button" className={"card small" + (sel ? " selected" : "")} style={{ textAlign: "left", padding: 12, cursor: "pointer", borderColor: sel ? "var(--lime)" : undefined, boxShadow: sel ? "0 0 14px rgba(184,255,0,.25)" : undefined }} onClick={() => togglePowerUp(u.id)}>
                      <div className="row between">
                        <b style={{ color: sel ? "var(--lime)" : "#fff" }}>{sel ? "✓ " : ""}{tx.nom}</b>
                        <span className="tiny muted">{typeName(u.type, lang)}</span>
                      </div>
                      <div className="tiny muted mt8" style={{ lineHeight: 1.4 }}>{tx.arena || tx.effets}</div>
                    </button>
                  );
                })}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
