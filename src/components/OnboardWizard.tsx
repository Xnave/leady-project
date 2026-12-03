"use client";

import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { IntroFieldChips } from "@/components/IntroFieldChips";
import { RadioCard } from "@/components/RadioCard";
import { cleanDraft } from "@/components/persona/persona-draft";
import { normalizePersona } from "@/lib/persona/validate";
import {
  isBookingStance,
  isCapabilityId,
  type BookingStance,
  type CapabilityId,
  type CatalogId,
} from "@/lib/flow/catalog";
import {
  defaultBookingCollect,
  sanitizeBookingCollect,
  type BookingCollectId,
} from "@/lib/flow/booking-collect";
import {
  DEFAULT_RESERVATION_COLLECT,
  RESERVATION_COLLECT_PRESETS,
  RESERVATION_CORE_FIELDS,
  parseReservationConfig,
  type ReservationConfig,
  type ReservationSubmitMode,
} from "@/lib/flow/reservation-config";
import { isChatLanguage, looksHebrew, type ChatLanguage } from "@/lib/flow/locale";
import { MORTGAGE_RULES } from "@/lib/documents/mortgage-rules";
import { copyFor } from "@/lib/copy";
import { fillUi, uiCopy, type UiLang } from "@/lib/ui";

const STEP_ORDER = ["knowledge", "business", "flow", "digest", "done"] as const;
type StepId = (typeof STEP_ORDER)[number];

const PRODUCT_CAPABILITIES: CapabilityId[] = ["booking", "reservations", "documents"];
const READY_CAPABILITIES = new Set<CapabilityId>(["booking", "reservations", "documents"]);

type Props = {
  name: string;
  phone: string;
  intro: string;
  knowledgeText: string;
  catalogId: string;
  capabilities?: string[];
  bookingStance?: string;
  chatLanguage: string;
  idleResetDays: number;
  bookingCollect?: string[];
  venueAddress?: string;
  venueHours?: string;
  bookingRequestTemplate?: string;
  bookingApprovedTemplate?: string;
  bookingRejectedTemplate?: string;
  reservationConfig?: unknown;
  documentConfig?: {
    baseUrl?: string;
    rules?: unknown;
    maxRejectTries?: number;
    rejectCooldownMinutes?: number;
    unrecognizedIntro?: string;
  };
  /** Stored Agent.persona. Setup no longer edits it; saving keeps the current value. */
  persona?: unknown;
  /** Daily digest settings. Shown as its own tab when the viewer can open that screen. */
  digest?: ReactNode;
  uiLang?: UiLang;
};

function initialCapabilities(props: Props): CapabilityId[] {
  if (props.capabilities?.length) {
    return props.capabilities.filter(isCapabilityId);
  }
  const catalog = props.catalogId;
  if (catalog === "faq") return [];
  return ["booking"];
}

function initialStance(props: Props): BookingStance {
  if (props.bookingStance && isBookingStance(props.bookingStance)) {
    return props.bookingStance;
  }
  if (props.catalogId === "book") return "proactive";
  return "passive";
}

export function OnboardWizard(props: Props) {
  const ui = uiCopy(props.uiLang === "en" ? "en" : "he");
  const router = useRouter();
  const [step, setStep] = useState(0);
  const persona = normalizePersona(props.persona);
  const steps: StepId[] = props.digest
    ? ["knowledge", "business", "flow", "digest", "done"]
    : ["knowledge", "business", "flow", "done"];
  const stepId = steps[Math.min(step, steps.length - 1)] ?? "knowledge";
  const [name, setName] = useState(props.name);
  const [phone, setPhone] = useState(props.phone);
  const [intro, setIntro] = useState(props.intro);
  const [knowledgeText, setKnowledgeText] = useState(props.knowledgeText);
  const [capabilities, setCapabilities] = useState<CapabilityId[]>(() =>
    initialCapabilities(props),
  );
  const [bookingStance, setBookingStance] = useState<BookingStance>(() =>
    initialStance(props),
  );
  const [chatLanguage] = useState<ChatLanguage>(() => {
    if (isChatLanguage(props.chatLanguage)) return props.chatLanguage;
    return looksHebrew(props.intro) ? "he" : "multi";
  });
  const idleResetDays = Number.isFinite(props.idleResetDays) ? props.idleResetDays : 5;
  const [bookingCollect, setBookingCollect] = useState<BookingCollectId[]>(() =>
    sanitizeBookingCollect(props.bookingCollect?.length ? props.bookingCollect : defaultBookingCollect),
  );
  const initialReservation = parseReservationConfig(props.reservationConfig);
  const [reservationCollect, setReservationCollect] = useState<string[]>(
    () => initialReservation.collect,
  );
  const [reservationFieldLabels, setReservationFieldLabels] = useState<Record<string, string>>(
    () => initialReservation.fieldLabels ?? {},
  );
  const [reservationSubmitMode, setReservationSubmitMode] = useState<ReservationSubmitMode>(
    () => initialReservation.submitMode,
  );
  const [bookingLinkTemplate, setBookingLinkTemplate] = useState(
    () => initialReservation.bookingLinkTemplate ?? "",
  );
  const [sendLinkTemplate, setSendLinkTemplate] = useState(
    () => initialReservation.messageTemplates?.sendLink ?? "",
  );
  const [customFieldDraft, setCustomFieldDraft] = useState("");
  const bookingEnabled = capabilities.includes("booking");
  const reservationsEnabled = capabilities.includes("reservations");
  const documentsEnabled = capabilities.includes("documents");
  const catalogId: CatalogId =
    bookingEnabled || reservationsEnabled ? "inbox" : "faq";
  const [venueAddress, setVenueAddress] = useState(props.venueAddress ?? "");
  const [venueHours, setVenueHours] = useState(props.venueHours ?? "");
  const [bookingRequestTemplate, setBookingRequestTemplate] = useState(
    props.bookingRequestTemplate ?? "",
  );
  const [bookingApprovedTemplate, setBookingApprovedTemplate] = useState(
    props.bookingApprovedTemplate ?? "",
  );
  const [bookingRejectedTemplate, setBookingRejectedTemplate] = useState(
    props.bookingRejectedTemplate ?? "",
  );
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [filledCount, setFilledCount] = useState<number | null>(null);
  const extractedSourceRef = useRef("");

  const bookingLinkValid =
    reservationSubmitMode !== "send_link" ||
    (bookingLinkTemplate.includes("{{checkIn}}") &&
      bookingLinkTemplate.includes("{{checkOut}}") &&
      bookingLinkTemplate.trim().length > 0);

  const stepMeta: Record<StepId, { title: string; detail: string; icon: string }> = {
    knowledge: {
      title: ui.common.knowledge,
      detail: ui.onboard.tabs.knowledge,
      icon: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M8 13h8M8 17h5",
    },
    business: {
      title: ui.common.business,
      detail: ui.onboard.tabs.business,
      icon: "M4 21V8l8-5 8 5v13M9 21v-6h6v6",
    },
    flow: {
      title: ui.common.flow,
      detail: ui.onboard.tabs.flow,
      icon: "M5 6h14v9H8l-3 4z",
    },
    digest: {
      title: ui.nav.digest,
      detail: ui.onboard.tabs.digest,
      icon: "M4 4h16v16H4zM8 9h8M8 13h8M8 17h5",
    },
    done: {
      title: ui.common.done,
      detail: ui.onboard.tabs.done,
      icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M8.5 12.5l2.2 2.2 4.8-5",
    },
  };

  function applyExtracted(extracted: {
    name?: string;
    phone?: string;
    intro?: string;
    venueAddress?: string;
    venueHours?: string;
    chatLanguage?: string;
  }) {
    const t = (v?: string) => v?.trim() ?? "";
    if (t(extracted.name)) setName(t(extracted.name));
    if (t(extracted.phone)) setPhone(t(extracted.phone));
    if (t(extracted.intro)) setIntro(t(extracted.intro));
    if (t(extracted.venueAddress)) setVenueAddress(t(extracted.venueAddress));
    if (t(extracted.venueHours)) setVenueHours(t(extracted.venueHours));
  }

  async function extractFrom(text: string): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed) return true;
    if (extractedSourceRef.current === trimmed) return true;
    setExtracting(true);
    setError("");
    try {
      const res = await fetch("/api/onboard/extract", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        extracted?: Parameters<typeof applyExtracted>[0];
        error?: string;
        llmConfigured?: boolean;
      };
      if (!res.ok) {
        setError(data.error ?? ui.onboard.extractFailed);
        return false;
      }
      extractedSourceRef.current = trimmed;
      if (data.extracted) {
        applyExtracted(data.extracted);
        const e = data.extracted;
        const n = [e.name, e.phone, e.intro, e.venueAddress, e.venueHours].filter(
          (v) => (v ?? "").trim(),
        ).length;
        setFilledCount(n);
      }
      if (data.llmConfigured === false) setError(ui.onboard.noLlm);
      return true;
    } finally {
      setExtracting(false);
    }
  }

  async function onDrop(files: FileList | null) {
    if (!files?.length) return;
    const chunks: string[] = [];
    for (const file of Array.from(files)) {
      if (!/\.(txt|md)$/i.test(file.name)) continue;
      chunks.push(await file.text());
    }
    if (!chunks.length) {
      setError(ui.onboard.dropInvalid);
      return;
    }
    const next = chunks.join("\n\n");
    setKnowledgeText(next);
    await extractFrom(next);
  }

  async function save() {
    setSaving(true);
    setError("");
    const reservationConfig: ReservationConfig | undefined = reservationsEnabled
      ? {
          ...parseReservationConfig(props.reservationConfig),
          collect: reservationCollect.length
            ? reservationCollect
            : [...DEFAULT_RESERVATION_COLLECT],
          fieldLabels: Object.keys(reservationFieldLabels).length
            ? reservationFieldLabels
            : undefined,
          submitMode: reservationSubmitMode,
          bookingLinkTemplate: bookingLinkTemplate.trim() || undefined,
          messageTemplates: {
            ...parseReservationConfig(props.reservationConfig).messageTemplates,
            sendLink: sendLinkTemplate.trim() || undefined,
          },
        }
      : undefined;
    const res = await fetch("/api/onboard", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name,
        phone,
        intro,
        knowledgeText,
        catalogId,
        capabilities,
        bookingStance,
        chatLanguage,
        idleResetDays,
        bookingCollect,
        venueAddress,
        venueHours,
        bookingRequestTemplate,
        bookingApprovedTemplate,
        bookingRejectedTemplate,
        reservationConfig,
        documentConfig: documentsEnabled
          ? {
              unrecognizedIntro: props.documentConfig?.unrecognizedIntro ?? "",
              rules: props.documentConfig?.rules ?? MORTGAGE_RULES,
              maxRejectTries: props.documentConfig?.maxRejectTries ?? 5,
              rejectCooldownMinutes: props.documentConfig?.rejectCooldownMinutes ?? 5,
            }
          : undefined,
        persona: cleanDraft(persona),
      }),
    });
    setSaving(false);
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(data.error ?? ui.onboard.saveFailed);
      return;
    }
    setStep(steps.indexOf("done"));
  }

  function toggleReservationCollect(id: string) {
    setReservationCollect((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function addCustomReservationField() {
    const draft = customFieldDraft.trim();
    if (!draft) return;
    const key = draft
      .toLowerCase()
      .replace(/\s+/g, "_")
      .replace(/[^a-z0-9_]/g, "");
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key)) return;
    if (key === "check_in" || key === "check_out") return;
    const label = draft.includes(" ") || draft !== key ? draft : key.replaceAll("_", " ");
    setReservationCollect((prev) => (prev.includes(key) ? prev : [...prev, key]));
    setReservationFieldLabels((prev) =>
      prev[key] ? prev : { ...prev, [key]: label },
    );
    setCustomFieldDraft("");
  }

  const agentLang = chatLanguage === "he" ? "he" : "en";
  const tokens = [
    "{{date}}",
    "{{time}}",
    "{{weekday}}",
    "{{slot}}",
    "{{name}}",
    "{{phone}}",
    "{{email}}",
    "{{need}}",
    "{{details}}",
    "{{kind}}",
    "{{address}}",
    "{{hours}}",
  ];

  function appendToken(current: string, set: (v: string) => void, token: string) {
    set(`${current}${current ? " " : ""}${token}`);
  }

  return (
    <div className="settings-workspace">
      <div className="settings-shell">
      <nav className="settings-nav" aria-label={ui.page.setupTitle}>
        {steps.map((id, i) => (
          <button
            key={id}
            type="button"
            className={id === stepId ? "selected" : undefined}
            aria-current={id === stepId ? "step" : undefined}
            onClick={() => setStep(i)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d={stepMeta[id].icon} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>
              <strong>{stepMeta[id].title}</strong>
              <small>{stepMeta[id].detail}</small>
            </span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        ))}
      </nav>

      <div className="settings-content">
      {stepId === "digest" ? props.digest : (
      <div className="card stack">

        {stepId === "knowledge" ? (
          <>
            <h2>{ui.common.knowledge}</h2>
            <p className="muted">{ui.onboard.knowledgeHint}</p>
            <div className="knowledge-split">
              <textarea
                rows={10}
                value={knowledgeText}
                onChange={(e) => setKnowledgeText(e.target.value)}
                placeholder={ui.onboard.knowledgePlaceholder}
                disabled={extracting}
              />
              <label className="dropzone">
                {extracting ? ui.onboard.dropzoneBusy : ui.onboard.dropzoneIdle}
                <input
                  type="file"
                  accept=".txt,.md,text/plain,text/markdown"
                  multiple
                  disabled={extracting}
                  onChange={(e) => {
                    void onDrop(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            {filledCount != null ? (
              <p className="muted">{fillUi(ui.onboard.filledFields, { count: filledCount })}</p>
            ) : null}
            <div className="wizard-footer">
              <button
                type="button"
                className="btn-secondary"
                disabled={extracting || !knowledgeText.trim()}
                onClick={() => void extractFrom(knowledgeText)}
              >
                {extracting ? ui.common.extracting : ui.common.extract}
              </button>
              <button type="button" className="btn" onClick={() => setStep(1)} disabled={extracting}>
                {ui.common.next}
              </button>
            </div>
          </>
        ) : null}

        {stepId === "business" ? (
          <>
            <h2>{ui.common.business}</h2>
            <div className="row">
              <label>
                {ui.onboard.fieldName}
                <input value={name} onChange={(e) => setName(e.target.value)} required />
              </label>
              <label>
                {ui.onboard.fieldPhone}
                <input value={phone} onChange={(e) => setPhone(e.target.value)} />
              </label>
            </div>
            <label>
              {ui.onboard.fieldIntro}
              <textarea
                rows={3}
                value={intro}
                onChange={(e) => setIntro(e.target.value)}
                placeholder={ui.onboard.fieldIntroPlaceholder}
              />
            </label>
            <IntroFieldChips onInsert={(token) => appendToken(intro, setIntro, token)} />
            <p className="muted">{ui.onboard.fieldIntroHint}</p>
            <div className="row">
              <label>
                {ui.onboard.fieldAddress}
                <input
                  value={venueAddress}
                  onChange={(e) => setVenueAddress(e.target.value)}
                  placeholder={ui.onboard.fieldAddressPlaceholder}
                />
              </label>
              <label>
                {ui.onboard.fieldHours}
                <input
                  value={venueHours}
                  onChange={(e) => setVenueHours(e.target.value)}
                  placeholder={ui.onboard.fieldHoursPlaceholder}
                />
              </label>
            </div>
            {bookingEnabled ? (
            <details className="onboard-advanced">
              <summary>{ui.common.advanced}</summary>
              <div className="stack" style={{ marginTop: "0.75rem" }}>
                <label>
                  {ui.onboard.fieldBookingRequest}
                  <textarea
                    rows={3}
                    value={bookingRequestTemplate}
                    onChange={(e) => setBookingRequestTemplate(e.target.value)}
                    placeholder={copyFor(agentLang).chat.bookingRequestTemplate}
                  />
                </label>
                <div className="token-chips">
                  {tokens.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() =>
                        appendToken(bookingRequestTemplate, setBookingRequestTemplate, t)
                      }
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <label>
                  {ui.onboard.fieldBookingApproved}
                  <textarea
                    rows={3}
                    value={bookingApprovedTemplate}
                    onChange={(e) => setBookingApprovedTemplate(e.target.value)}
                    placeholder={copyFor(agentLang).chat.bookingApprovedTemplate}
                  />
                </label>
                <label>
                  {ui.onboard.fieldBookingRejected}
                  <textarea
                    rows={2}
                    value={bookingRejectedTemplate}
                    onChange={(e) => setBookingRejectedTemplate(e.target.value)}
                    placeholder={copyFor(agentLang).chat.bookingRejected}
                  />
                </label>
                <p className="muted">{ui.onboard.templatesHint}</p>
              </div>
            </details>
            ) : null}
            <div className="wizard-footer">
              <button type="button" className="btn-secondary" onClick={() => setStep(0)}>
                {ui.common.back}
              </button>
              <button type="button" className="btn" onClick={() => setStep(2)} disabled={!name.trim() || !intro.trim()}>
                {ui.common.next}
              </button>
            </div>
          </>
        ) : null}

        {stepId === "flow" ? (
          <>
            <h2>{ui.common.flow}</h2>
            <fieldset>
              <legend>{ui.onboard.capabilitiesLegend}</legend>
              <p className="muted">{ui.onboard.capabilitiesHint}</p>
              <div className="chip-row">
                {PRODUCT_CAPABILITIES.map((id) => {
                  const meta = ui.capabilities[id];
                  const ready = READY_CAPABILITIES.has(id);
                  const checked = capabilities.includes(id);
                  return (
                    <label
                      key={id}
                      className={`chip-toggle${checked ? " selected" : ""}${ready ? "" : " muted"}`}
                      title={meta.blurb}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!ready}
                        onChange={() => {
                          if (!ready) return;
                          setCapabilities((prev) =>
                            prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
                          );
                        }}
                      />
                      {meta.title}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            {bookingEnabled ? (
              <>
              <fieldset>
                <legend>{ui.onboard.bookingStanceLegend}</legend>
                <div className="radio-card-grid compact">
                  {(["passive", "proactive"] as const).map((id) => (
                    <RadioCard
                      key={id}
                      name="bookingStance"
                      value={id}
                      checked={bookingStance === id}
                      onChange={() => setBookingStance(id)}
                      title={ui.bookingStance[id].title}
                      blurb={ui.bookingStance[id].blurb}
                    />
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend>{ui.onboard.collectLegend}</legend>
                <p className="muted">{ui.onboard.collectHint}</p>
                <div className="chip-row">
                  {(["need", "phone", "email", "visit_kind"] as BookingCollectId[]).map((id) => {
                    const meta = ui.bookingCollect[id];
                    if (!meta) return null;
                    const checked = bookingCollect.includes(id);
                    return (
                      <label key={id} className={`chip-toggle${checked ? " selected" : ""}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setBookingCollect((prev) =>
                              sanitizeBookingCollect(
                                prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
                              ),
                            );
                          }}
                        />
                        {meta.title}
                      </label>
                    );
                  })}
                </div>
                <p className="muted">
                  {ui.bookingCollect.time_preference?.title} · {ui.bookingCollect.name?.title}:{" "}
                  {ui.onboard.timeAlwaysCollected}
                </p>
              </fieldset>
              </>
            ) : null}
            {reservationsEnabled ? (
              <>
              <fieldset>
                <legend>{ui.onboard.reservationCollectLegend}</legend>
                <p className="muted">{ui.onboard.reservationCollectHint}</p>
                <div className="chip-row">
                  {RESERVATION_CORE_FIELDS.map((id) => {
                    const meta = ui.reservationCollect[id];
                    return (
                      <label
                        key={id}
                        className="chip-toggle selected muted"
                        title={ui.onboard.reservationDatesAlways}
                      >
                        <input type="checkbox" checked disabled readOnly />
                        {meta?.title ?? id}
                      </label>
                    );
                  })}
                  {RESERVATION_COLLECT_PRESETS.map((id) => {
                    const meta = ui.reservationCollect[id];
                    const checked = reservationCollect.includes(id);
                    return (
                      <label
                        key={id}
                        className={`chip-toggle${checked ? " selected" : ""}`}
                        title={meta?.blurb}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleReservationCollect(id)}
                        />
                        {meta?.title ?? id}
                      </label>
                    );
                  })}
                  {reservationCollect
                    .filter((id) => !(RESERVATION_COLLECT_PRESETS as readonly string[]).includes(id))
                    .map((id) => (
                      <label key={id} className="chip-toggle selected">
                        <input
                          type="checkbox"
                          checked
                          onChange={() => toggleReservationCollect(id)}
                        />
                        {reservationFieldLabels[id] ?? id}
                      </label>
                    ))}
                </div>
                <p className="muted">{ui.onboard.reservationDatesAlways}</p>
                <div className="row-actions" style={{ marginTop: "0.75rem", gap: "0.5rem" }}>
                  <input
                    type="text"
                    value={customFieldDraft}
                    placeholder={ui.onboard.reservationCustomFieldHint}
                    aria-label={ui.onboard.reservationCustomField}
                    onChange={(e) => setCustomFieldDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addCustomReservationField();
                      }
                    }}
                  />
                  <button type="button" className="btn-secondary" onClick={addCustomReservationField}>
                    {ui.onboard.reservationAddField}
                  </button>
                </div>
              </fieldset>
              <fieldset>
                <legend>{ui.onboard.reservationSubmitModeLegend}</legend>
                <div className="radio-card-grid compact">
                  <RadioCard
                    name="reservationSubmitMode"
                    value="hitl"
                    checked={reservationSubmitMode === "hitl"}
                    onChange={() => setReservationSubmitMode("hitl")}
                    title={ui.onboard.reservationSubmitModeHitl}
                    blurb={ui.onboard.reservationSubmitModeHitlBlurb}
                  />
                  <RadioCard
                    name="reservationSubmitMode"
                    value="send_link"
                    checked={reservationSubmitMode === "send_link"}
                    onChange={() => setReservationSubmitMode("send_link")}
                    title={ui.onboard.reservationSubmitModeLink}
                    blurb={ui.onboard.reservationSubmitModeLinkBlurb}
                  />
                </div>
                {reservationSubmitMode === "send_link" ? (
                  <>
                    <label style={{ display: "block", marginTop: "0.75rem" }}>
                      {ui.onboard.reservationBookingLinkLegend}
                      <textarea
                        value={bookingLinkTemplate}
                        onChange={(e) => setBookingLinkTemplate(e.target.value)}
                        rows={3}
                        placeholder="https://app.b-on.co.il/online/order-v2/{{propertySlug}}?dateFrom={{checkIn}}&dateTo={{checkOut}}"
                        style={{ width: "100%", marginTop: "0.35rem" }}
                      />
                    </label>
                    <p className="muted">{ui.onboard.reservationBookingLinkHint}</p>
                    {!bookingLinkValid ? (
                      <p className="muted" role="alert">
                        {ui.onboard.reservationBookingLinkInvalid}
                      </p>
                    ) : null}
                    <label style={{ display: "block", marginTop: "0.75rem" }}>
                      {ui.onboard.reservationSendLinkTemplateLegend}
                      <textarea
                        value={sendLinkTemplate}
                        onChange={(e) => setSendLinkTemplate(e.target.value)}
                        rows={2}
                        placeholder="{{bookingUrl}}"
                        style={{ width: "100%", marginTop: "0.35rem" }}
                      />
                    </label>
                    <p className="muted">{ui.onboard.reservationSendLinkTemplateHint}</p>
                  </>
                ) : null}
              </fieldset>
              </>
            ) : null}
            <div className="wizard-footer">
              <button type="button" className="btn-secondary" onClick={() => setStep(1)}>
                {ui.common.back}
              </button>
              <button
                type="button"
                className="btn"
                onClick={save}
                disabled={saving || (reservationsEnabled && !bookingLinkValid)}
                aria-busy={saving}
              >
                {saving ? ui.common.saving : ui.common.save}
              </button>
            </div>
          </>
        ) : null}

        {stepId === "done" ? (
          <>
            <h2>{ui.common.done}</h2>
            <p className="muted">{ui.onboard.doneHint}</p>
            <dl className="detail-list">
              <dt>{ui.onboard.fieldName}</dt>
              <dd>{name}</dd>
              <dt>{ui.onboard.capabilitiesLegend}</dt>
              <dd>
                {capabilities.length
                  ? capabilities.map((id) => ui.capabilities[id].title).join(" · ")
                  : ui.catalog.faq.title}
              </dd>
            </dl>
            <div className="wizard-footer">
              <button type="button" className="btn-secondary" onClick={() => router.push("/leads?tab=needs")}>
                {ui.crm.tabs.needs}
              </button>
              <button type="button" className="btn" onClick={() => router.push("/demo")}>
                {ui.page.homeChat}
              </button>
            </div>
          </>
        ) : null}

        {error ? <p className="muted">{error}</p> : null}
      </div>
      )}
      </div>
      </div>
    </div>
  );
}
